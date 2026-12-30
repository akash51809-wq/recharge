'use strict';

const crypto = require('node:crypto');
const { executeStockApiCall, extractValueByPath } = require('./stock-api-helper');
const { assertSafePublicUrl } = require('./ssrf-filter');
const { getClientIp, verifyIpWhitelisted } = require('./client-ip');
const { hashApiToken, maskApiToken } = require('./api-token-utils');

module.exports = function createBuyerApiService(options = {}) {
  const {
    db,
    formatMinorUnits,
    encryptMobile,
    decryptMobile,
    decryptSellerApiConfig,
    decryptServiceConfig,
    fetchOperatorLookup,
    sendJson,
    httpError,
    forwardRechargeToSeller: customForwardRechargeToSeller,
    sendNotificationEvent: customSendNotificationEvent,
  } = options;

  function parseThresholdList(rawValue) {
    if (Array.isArray(rawValue)) {
      return Array.from(new Set(
        rawValue.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0),
      )).sort((a, b) => b - a);
    }
    const text = String(rawValue === undefined || rawValue === null ? '' : rawValue).trim();
    if (!text) return [];
    return Array.from(new Set(
      text.split('/')
        .map((s) => Number(String(s).trim()))
        .filter((v) => Number.isFinite(v) && v > 0),
    )).sort((a, b) => b - a);
  }

  function resolveLowBalanceAlertPlan(buyer, genSettings) {
    const alerts = buyer && buyer.low_balance_alerts && typeof buyer.low_balance_alerts === 'object'
      ? buyer.low_balance_alerts
      : {};

    let userAmounts = parseThresholdList(alerts.userAmounts);
    if (userAmounts.length === 0 && alerts.userAmountText) {
      userAmounts = parseThresholdList(alerts.userAmountText);
    }
    if (userAmounts.length === 0 && Number(alerts.userAmount) > 0) {
      userAmounts = [Number(alerts.userAmount)];
    }

    const notifyWa = Boolean(alerts.notifyWhatsapp);
    const notifyEm = Boolean(alerts.notifyEmail);
    const userCustomActive = Boolean(alerts.userEnabled) && userAmounts.length > 0 && (notifyWa || notifyEm);

    let thresholds = [Number(genSettings?.lowBalanceAlertThreshold || 500)];
    let sendWhatsapp = true;
    let sendEmail = true;

    if (userCustomActive) {
      thresholds = userAmounts;
      sendWhatsapp = notifyWa;
      sendEmail = notifyEm;
    } else {
      const adminVals = Array.from(new Set(
        [alerts.firstAlert, alerts.secondAlert, alerts.thirdAlert]
          .flatMap((v) => parseThresholdList(v)),
      )).sort((a, b) => b - a);
      if (adminVals.length > 0) {
        thresholds = adminVals;
      }
    }

    let buyerMobile = String(buyer?.whatsapp_number || '').trim();
    if (!buyerMobile && buyer?.phone_ciphertext && typeof decryptMobile === 'function') {
      try {
        buyerMobile = String(decryptMobile(buyer.phone_ciphertext) || '').trim();
      } catch (_) {}
    }
    if (!buyerMobile && buyer?.username) {
      const uDigits = String(buyer.username).replace(/\D/g, '');
      if (uDigits.length >= 10) buyerMobile = uDigits.slice(-10);
    }

    return {
      threshold: thresholds[0],
      thresholds,
      sendWhatsapp,
      sendEmail,
      recipientMobile: sendWhatsapp && buyerMobile ? buyerMobile : undefined,
      recipientEmail: sendEmail && buyer?.email ? String(buyer.email).trim() : undefined,
    };
  }

  async function dispatchBuyerLowBalanceAlert({ buyer, previousBalanceMinor, finalBalanceMinor, genSettings, request }) {
    const plan = resolveLowBalanceAlertPlan(buyer, genSettings);
    const curBalNum = Number(finalBalanceMinor) / 100;
    const hasPrev = previousBalanceMinor !== undefined && previousBalanceMinor !== null;
    const prevBalNum = hasPrev ? Number(previousBalanceMinor) / 100 : null;

    const matchedThresholds = hasPrev
      ? plan.thresholds.filter((t) => curBalNum <= t && prevBalNum > t)
      : plan.thresholds.filter((t) => curBalNum <= t);

    if (matchedThresholds.length === 0) {
      return {
        triggered: false,
        reason: hasPrev ? 'No threshold crossed by this transaction' : 'Balance above threshold',
        thresholds: plan.thresholds,
      };
    }

    const matchedThreshold = Math.min(...matchedThresholds);
    if (!plan.recipientMobile && !plan.recipientEmail) {
      return { triggered: false, reason: 'No enabled notification recipient', threshold: matchedThreshold };
    }

    const reqProto = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
      ? 'https'
      : 'http';
    const reqHost = String(request?.headers?.['x-forwarded-host'] || request?.headers?.host || 'localhost:3000')
      .split(',')[0]
      .trim();
    const topupUrl = `${reqProto}://${reqHost}/accounts/list-payment-request`;

    const dispatchFn = typeof customSendNotificationEvent === 'function'
      ? customSendNotificationEvent
      : require('./notification-service').sendNotificationEvent;

    const result = await dispatchFn({
      db,
      decryptServiceConfig,
      eventKey: 'api_low_balance_user',
      userId: buyer.id,
      userName: buyer.name || buyer.username || 'User',
      params: {
        name: buyer.name || buyer.username || 'User',
        username: buyer.username,
        current_balance: curBalNum.toFixed(2),
        threshold_amount: matchedThreshold.toFixed(2),
        topup_url: topupUrl,
      },
      recipientMobile: plan.recipientMobile,
      recipientEmail: plan.recipientEmail,
    });

    return { triggered: true, threshold: matchedThreshold, plan, result };
  }
  const buyerRateLimitBuckets = new Map();

  function checkBuyerRateLimit(key, limit = 120, windowMs = 60_000) {
    const now = Date.now();
    let bucket = buyerRateLimitBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
    }
    bucket.count += 1;
    buyerRateLimitBuckets.set(key, bucket);

    if (buyerRateLimitBuckets.size > 10_000) {
      for (const [k, v] of buyerRateLimitBuckets.entries()) {
        if (v.resetAt <= now) buyerRateLimitBuckets.delete(k);
      }
    }
    return bucket.count <= limit;
  }

  /**
   * Helper to parse request params from GET query or POST JSON / x-www-form-urlencoded
   */
  async function parseRequestParams(request, url) {
    const params = {};

    // Read query params from URL
    for (const [key, val] of url.searchParams.entries()) {
      params[key] = val;
    }

    // If POST or PUT, read body
    if (request.method === 'POST' || request.method === 'PUT') {
      const contentType = request.headers['content-type'] || '';
      const bodyText = await new Promise((resolve, reject) => {
        let text = '';
        let destroyed = false;
        const onData = (chunk) => {
          if (destroyed) return;
          text += chunk;
          if (text.length > 500_000) {
            destroyed = true;
            request.removeListener('data', onData);
            request.removeListener('end', onEnd);
            request.removeListener('error', onError);
            request.destroy();
            const err = new Error('Request body too large. Maximum allowed size is 500 KB.');
            err.statusCode = 413;
            reject(err);
          }
        };
        const onEnd = () => {
          if (!destroyed) resolve(text);
        };
        const onError = (err) => {
          if (!destroyed) reject(err);
        };
        request.on('data', onData);
        request.on('end', onEnd);
        request.on('error', onError);
      });

      if (bodyText.trim()) {
        if (contentType.includes('application/json')) {
          try {
            const parsed = JSON.parse(bodyText);
            if (parsed && typeof parsed === 'object') {
              Object.assign(params, parsed);
            }
          } catch {}
        } else {
          // Form URL-encoded
          try {
            const bodyParams = new URLSearchParams(bodyText);
            for (const [key, val] of bodyParams.entries()) {
              params[key] = val;
            }
          } catch {}
        }
      }
    }

    return params;
  }

  /**
   * Authenticate buyer using username and api_token / token
   */
  async function authenticateBuyer(params, request) {
    let username = String(params.username || params.user_id || params.mobile || '').trim();
    let apiToken = String(params.api_token || params.token || params.apikey || params.key || '').trim();

    // Support Bearer token header if token not in body/query
    if (!apiToken && request?.headers?.authorization?.startsWith('Bearer ')) {
      apiToken = request.headers.authorization.slice(7).trim();
    }

    if (!username && !apiToken) {
      const err = new Error('FAILED- Invalid API token');
      err.statusCode = 401;
      err.errorcode = '145';
      throw err;
    }

    let query;
    let values;
    const tokenHash = hashApiToken(apiToken);

    if (username && apiToken) {
      query = `
        SELECT u.id, u.username, u.name, u.email, u.role, COALESCE(u.user_type, 'API') AS user_type, u.status, u.api_token, u.api_token_preview, u.callback_url,
               u.whatsapp_number, u.phone_ciphertext, u.low_balance_alerts,
               w.id AS wallet_id, w.balance_minor
        FROM users u
        LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
        WHERE (u.username = $1 OR lower(u.username) = lower($1) OR u.email = $1)
          AND (u.api_token_hash = $2 OR u.api_token = $3)
          AND u.deleted_at IS NULL
      `;
      values = [username, tokenHash, apiToken];
    } else if (apiToken) {
      query = `
        SELECT u.id, u.username, u.name, u.email, u.role, COALESCE(u.user_type, 'API') AS user_type, u.status, u.api_token, u.api_token_preview, u.callback_url,
               u.whatsapp_number, u.phone_ciphertext, u.low_balance_alerts,
               w.id AS wallet_id, w.balance_minor
        FROM users u
        LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
        WHERE (u.api_token_hash = $1 OR u.api_token = $2) AND u.deleted_at IS NULL
      `;
      values = [tokenHash, apiToken];
    } else {
      const err = new Error('FAILED- Invalid API token');
      err.statusCode = 401;
      err.errorcode = '145';
      throw err;
    }

    const result = await db.query(query, values);
    if (!result.rowCount) {
      const err = new Error('FAILED- Invalid API token');
      err.statusCode = 401;
      err.errorcode = '145';
      throw err;
    }

    const user = result.rows[0];
    if (String(user.user_type || 'API').trim().toUpperCase() === 'USER') {
      const err = new Error('FAILED- WebService API access is available only for API User accounts');
      err.statusCode = 403;
      err.errorcode = '145';
      throw err;
    }
    if (user.status === 'suspended') {
      const err = new Error('FAILED- Account Suspended -Contact To Admin');
      err.statusCode = 403;
      err.errorcode = '106';
      throw err;
    }

    if (user.status === 'service_suspended' || user.status === 'blocked' || user.status !== 'active') {
      const err = new Error('FAILED- Service has been temporarily suspended for Your account for more detail contact to customer care');
      err.statusCode = 403;
      err.errorcode = '270';
      throw err;
    }

    // Check IP Whitelist for Buyer Buy Requests
    const ipRes = await db.query(
      "SELECT ip_address FROM user_whitelisted_ips WHERE user_id = $1 AND status IN ('approved', 'active')",
      [user.id],
    );
    if (ipRes.rowCount > 0) {
      const allowedIps = ipRes.rows.map((r) => (r.ip_address || '').trim());
      const clientIp = getClientIp(request);

      const isWhitelisted = verifyIpWhitelisted(clientIp, allowedIps);
      if (!isWhitelisted) {
        const err = new Error(`FAILED- Invalid IP. Request IP: ${clientIp || 'Unknown'}`);
        err.statusCode = 403;
        err.errorcode = '107';
        throw err;
      }
    }

    return user;
  }

  /**
   * Substitute template placeholders with actual transaction values
   */
  function substitutePlaceholders(template, data) {
    if (!template || typeof template !== 'string') return template;
    let text = template;
    const map = {
      '{NUMBER}': data.number,
      '{MOBILE}': data.number,
      '{ACCOUNT}': data.number,
      '[NUMBER]': data.number,
      '[number]': data.number,
      '[mobile]': data.number,
      '{AMOUNT}': data.amount,
      '[AMOUNT]': data.amount,
      '[amount]': data.amount,
      '{OPCODE}': data.operatorCode,
      '{OPERATOR}': data.operatorCode,
      '[OPCODE]': data.operatorCode,
      '[opcode]': data.operatorCode,
      '[operator]': data.operatorCode,
      '{TXNID}': data.txnid,
      '{REFID}': data.refId,
      '[REFID]': data.refId,
      '[ref_id]': data.refId,
      '{RECHARGE_ID}': data.rechargeId,
      '[recharge_id]': data.rechargeId,
      '{CIRCLE}': data.circle,
      '[CIRCLE]': data.circle,
      '[circle]': data.circle,
      '{ORDERID}': data.supplierTxnId || data.orderId || data.txnid || '',
      '[ORDERID]': data.supplierTxnId || data.orderId || data.txnid || '',
      '{REASON}': data.reason || 'Transaction inquiry',
      '[REASON]': data.reason || 'Transaction inquiry',
      '{DATE}': data.date || new Date().toISOString().slice(0, 10),
      '[DATE]': data.date || new Date().toISOString().slice(0, 10),
      '{YYYY-MM-DD}': data.date || new Date().toISOString().slice(0, 10),
      '[YYYY-MM-DD]': data.date || new Date().toISOString().slice(0, 10),
      '{recharge_date}': data.date || new Date().toISOString().slice(0, 10),
      '[recharge_date]': data.date || new Date().toISOString().slice(0, 10),
    };
    for (const [key, val] of Object.entries(map)) {
      if (val !== undefined && val !== null) {
        text = text.replaceAll(key, String(val));
      }
    }
    if (data && typeof data === 'object') {
      for (const [dKey, dVal] of Object.entries(data)) {
        if (dVal !== undefined && dVal !== null && typeof dVal !== 'object') {
          text = text.replaceAll(`{${dKey}}`, String(dVal)).replaceAll(`[${dKey}]`, String(dVal));
        }
      }
    }
    return text;
  }

  async function getAdminMarginDifference() {
    try {
      const row = await db.query("SELECT is_enabled, config_ciphertext FROM admin_service_settings WHERE service_key = 'margin_difference'");
      if (row && row.rowCount > 0 && Array.isArray(row.rows) && row.rows[0]) {
        if (row.rows[0].is_enabled === false) {
          return 0;
        }
        if (decryptServiceConfig && row.rows[0].config_ciphertext) {
          const config = decryptServiceConfig(row.rows[0].config_ciphertext);
          const val = parseFloat(config.marginDifferencePercent ?? config.percent ?? '0.10');
          return isNaN(val) ? 0.10 : Math.max(0, val);
        }
      }
    } catch (err) {
      console.error('[Buyer API] Error fetching admin margin difference:', err);
    }
    return 0.10;
  }

  let cachedGeneralSettings = null;
  let cachedGeneralSettingsAt = 0;
  const GENERAL_SETTINGS_CACHE_TTL_MS = 10_000; // 10s fast in-memory cache

  function clearGeneralSettingsCache() {
    cachedGeneralSettings = null;
    cachedGeneralSettingsAt = 0;
  }

  function formatRupeesBySettings(minorUnits, genSettings) {
    const d = [2, 3, 4].includes(Number(genSettings?.decimalPoints)) ? Number(genSettings.decimalPoints) : 2;
    return (Number(minorUnits || 0) / 100).toFixed(d);
  }

  function normalizeOperatorFamily(raw) {
    const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return '';
    if (cleaned === 'AT' || cleaned === 'AIRTEL' || cleaned === 'BHARTIAIRTEL') return 'AIRTEL';
    if (cleaned === 'JO' || cleaned === 'JIO' || cleaned === 'RJ' || cleaned === 'RELIANCEJIO' || cleaned === 'RELIANCE') return 'JIO';
    if (cleaned === 'VI' || cleaned === 'IDEA' || cleaned === 'VODAFONE' || cleaned === 'VODAFONEIDEA') return 'VI';
    if (cleaned === 'BS' || cleaned === 'BSNL' || cleaned === 'CELLONE') return 'BSNL';
    if (cleaned === 'MT' || cleaned === 'MTNL') return 'MTNL';
    if (cleaned === 'AD' || cleaned === 'AIRTELDTH' || cleaned === 'AIRTELDIGITALTV') return 'AIRTELDTH';
    if (cleaned === 'TS' || cleaned === 'TATASKY' || cleaned === 'TATAPLAY') return 'TATAPLAY';
    if (cleaned === 'DT' || cleaned === 'DISHTV') return 'DISHTV';
    if (cleaned === 'VD' || cleaned === 'VIDEOCON' || cleaned === 'D2H' || cleaned === 'VIDEOCOND2H') return 'VIDEOCON';
    if (cleaned === 'SD' || cleaned === 'SUN' || cleaned === 'SUNTV' || cleaned === 'SUNDIRECT') return 'SUNDIRECT';
    return cleaned;
  }

  function areOperatorsCompatible(submittedCode, planOperator, planOperatorCode) {
    const subFam = normalizeOperatorFamily(submittedCode);
    if (!subFam) return true;
    const planFams = [
      normalizeOperatorFamily(planOperator),
      normalizeOperatorFamily(planOperatorCode),
    ].filter(Boolean);
    if (planFams.length === 0) return true;
    return planFams.some((pf) => pf === subFam || pf.includes(subFam) || subFam.includes(pf));
  }

  async function getGeneralSettings() {
    const now = Date.now();
    if (cachedGeneralSettings && (now - cachedGeneralSettingsAt < GENERAL_SETTINGS_CACHE_TTL_MS)) {
      return cachedGeneralSettings;
    }
    try {
      const row = await db.query("SELECT is_enabled, config_ciphertext FROM admin_service_settings WHERE service_key = 'general'");
      if (row && row.rowCount > 0 && row.rows && row.rows[0] && row.rows[0].config_ciphertext && decryptServiceConfig) {
        const config = decryptServiceConfig(row.rows[0].config_ciphertext);
        const res = { isEnabled: row.rows[0].is_enabled, ...config };
        cachedGeneralSettings = res;
        cachedGeneralSettingsAt = now;
        return res;
      }
    } catch (err) {
      console.error('[Buyer API] Error fetching general settings:', err);
    }
    const fallback = {
      loginOtpEnabled: false,
      instantResponseEnabled: true,
      instantResponseSeconds: 15,
      complainAcceptAfterEnabled: false,
      complainAcceptMode: 'instant',
      complainAcceptValue: 60,
      complainAcceptUnit: 'seconds',
      complainMaxAgeEnabled: true,
      complainMaxAgeDays: 7,
      notifyPendingTxnEnabled: true,
      notifyPendingTxnMinutes: 15,
      stopRehitAfterEnabled: true,
      stopRehitAfterMinutes: 2,
      maxSellerRetryEnabled: true,
      maxSellerRetryCount: 3,
      stopSameNumberAmountEnabled: true,
      stopSameNumberAmountMinutes: 3,
      apiDisableFailTxnEnabled: true,
      apiDisableFailTxnCount: 5,
      apiDisablePendingTxnEnabled: true,
      apiDisablePendingTxnCount: 5,
      apiSuspendRefundPercentEnabled: true,
      apiSuspendRefundPercent: 25,
    };
    cachedGeneralSettings = fallback;
    cachedGeneralSettingsAt = now;
    return fallback;
  }

  async function dispatchBuyerCallback({ callbackUrl, payload, orderId = null, maxRetries = 2 }) {
    if (!callbackUrl) return { ok: false, message: 'No callback URL provided' };

    let urlObj;
    try {
      urlObj = await assertSafePublicUrl(callbackUrl);
    } catch (urlErr) {
      console.warn(`[Buyer Callback Error] Blocked unsafe callback URL ${callbackUrl}:`, urlErr.message);
      if (orderId && db) {
        await db.query(
          `UPDATE recharge_orders
           SET callback_status = 'failed',
               callback_attempts = callback_attempts + 1,
               callback_last_sent_at = now(),
               callback_response = $1
           WHERE id = $2`,
          [`SSRF Blocked: ${urlErr.message}`, orderId],
        ).catch(() => {});
      }
      return { ok: false, message: urlErr.message };
    }

    let attempt = 0;
    let lastError = null;
    let responseStatus = 0;
    let responseText = '';

    while (attempt <= maxRetries) {
      attempt++;
      try {
        // Send via POST with JSON body to prevent exposing sensitive transaction data in URL query strings and server access logs
        const res = await fetch(urlObj.toString(), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': 'Exchange-Recharge-Engine/1.0',
            'x-exchange-event': 'recharge.status_update',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000),
        });

        responseStatus = res.status;
        responseText = await res.text().catch(() => '');

        // If recipient server rejects POST with 405 Method Not Allowed, fallback to GET for legacy webhook endpoints
        if (res.status === 405) {
          const getUrlObj = new URL(urlObj.toString());
          for (const [k, v] of Object.entries(payload)) {
            if (v !== undefined && v !== null) {
              getUrlObj.searchParams.set(k, String(v));
            }
          }
          const getRes = await fetch(getUrlObj.toString(), {
            method: 'GET',
            headers: {
              'user-agent': 'Exchange-Recharge-Engine/1.0',
            },
            signal: AbortSignal.timeout(8000),
          });
          responseStatus = getRes.status;
          responseText = await getRes.text().catch(() => '');
        }

        if (responseStatus >= 200 && responseStatus < 300) {
          console.log(`[Buyer Callback] Dispatched successfully to ${urlObj.toString()} (Attempt ${attempt}, HTTP ${responseStatus})`);
          if (orderId && db) {
            await db.query(
              `UPDATE recharge_orders
               SET callback_status = 'delivered',
                   callback_attempts = callback_attempts + $1,
                   callback_last_sent_at = now(),
                   callback_response = $2
               WHERE id = $3`,
              [attempt, `HTTP ${responseStatus}: ${responseText.slice(0, 200)}`, orderId],
            ).catch(() => {});
          }
          return { ok: true, status: responseStatus, attempts: attempt };
        } else {
          lastError = new Error(`Recipient returned HTTP ${responseStatus}`);
        }
      } catch (err) {
        lastError = err;
        console.warn(`[Buyer Callback Attempt ${attempt}/${maxRetries + 1} Failed]:`, err.message);
      }

      // Delay before retry if attempts remain
      if (attempt <= maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }

    console.warn(`[Buyer Callback Failed] All ${attempt} attempts exhausted for ${urlObj.toString()}:`, lastError?.message);
    if (orderId && db) {
      await db.query(
        `UPDATE recharge_orders
         SET callback_status = 'failed',
             callback_attempts = callback_attempts + $1,
             callback_last_sent_at = now(),
             callback_response = $2
         WHERE id = $3`,
        [attempt, `Failed after ${attempt} attempts: ${lastError?.message || 'Unknown error'}`, orderId],
      ).catch(() => {});
    }

    return { ok: false, attempts: attempt, error: lastError?.message };
  }

  /**
   * Forward recharge request to Seller's configured stock API
   */
  const forwardRechargeToSeller = options.forwardRechargeToSeller || (async function defaultForwardRechargeToSeller({ sellerApiRow, rechargeData }) {
    if (!sellerApiRow || !sellerApiRow.config_ciphertext || !decryptSellerApiConfig) {
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'ERR_NO_API_CONFIG',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        message: 'Seller API configuration is missing or not configured',
      };
    }

    let config = {};
    try {
      config = decryptSellerApiConfig(sellerApiRow.config_ciphertext);
    } catch (err) {
      console.error('Failed to decrypt seller API config:', err);
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'ERR_DECRYPT_CONFIG',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        message: 'Failed to decrypt seller API configuration',
      };
    }

    const rechargeConfig = config.recharge;
    if (!rechargeConfig || !rechargeConfig.url) {
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'ERR_INVALID_API_URL',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        message: 'Seller recharge endpoint URL is missing or invalid',
      };
    }

    // Map operator and circle if custom mapping exists in seller API config
    const opCodes = config.operatorCodes || rechargeConfig.operatorCodes;
    const cirCodes = config.circleCodes || rechargeConfig.circleCodes;

    const rawOpCode = String(rechargeData.operatorCode || '').toUpperCase();
    const mappedOpCode = (opCodes && (opCodes[rawOpCode] || opCodes[rechargeData.operatorName?.toUpperCase()])) || rechargeData.operatorCode;

    const rawCircle = String(rechargeData.circle || '').toUpperCase();
    const mappedCircle = (cirCodes && (cirCodes[rawCircle] || cirCodes[rechargeData.circle])) || rechargeData.circle;

    const effectiveData = {
      ...rechargeData,
      operatorCode: mappedOpCode,
      circle: mappedCircle,
    };

    // Substitute placeholders in URL
    const targetUrl = substitutePlaceholders(rechargeConfig.url, effectiveData);

    // Substitute placeholders in parameters
    const params = (rechargeConfig.parameters || []).map((p) => ({
      key: substitutePlaceholders(p.key, effectiveData),
      value: substitutePlaceholders(p.value, effectiveData),
    }));

    // Substitute placeholders in headers
    const headers = (rechargeConfig.headers || []).map((h) => ({
      key: substitutePlaceholders(h.key, effectiveData),
      value: substitutePlaceholders(h.value, effectiveData),
    }));

    // Substitute placeholders in body
    const body = substitutePlaceholders(rechargeConfig.body || '', effectiveData);
    const requestDataText = body || (params && params.length ? params.map((p) => `${p.key}=${encodeURIComponent(p.value)}`).join('&') : '') || targetUrl;

    try {
      console.log(`[SELLER API HIT] Calling Seller ${sellerApiRow.name} (${sellerApiRow.id}) at ${targetUrl}`);
      const apiRes = await executeStockApiCall({
        url: targetUrl,
        requestType: rechargeConfig.requestType || 'GET',
        responseType: rechargeConfig.responseType || 'json',
        parameters: params,
        headers,
        body,
      });

      console.log(`[SELLER API RESPONSE] (${apiRes.status} in ${apiRes.latencyMs}ms):`, apiRes.rawText);

      const rawResponseText = String(apiRes.rawText || '').trim();

      // Check for empty or whitespace-only response
      if (!rawResponseText) {
        return {
          ok: false,
          status: 'FAILURE',
          rawStatus: 'EMPTY_RESPONSE',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: '',
          parsedData: null,
          latencyMs: apiRes.latencyMs,
          targetUrl: apiRes.finalUrl,
          message: 'Supplier API returned an empty response.',
        };
      }

      // Check for unexpected HTML error pages
      const isHtmlResponse = /^<!doctype|<html|<head|<body/i.test(rawResponseText);
      if (isHtmlResponse && rechargeConfig.responseType !== 'html') {
        return {
          ok: false,
          status: 'FAILURE',
          rawStatus: 'HTML_ERROR_PAGE',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: rawResponseText.slice(0, 1000),
          parsedData: null,
          latencyMs: apiRes.latencyMs,
          targetUrl: apiRes.finalUrl,
          message: 'Supplier API returned an HTML error page instead of API data.',
        };
      }

      const parsedData = apiRes.parsedData || apiRes.rawText;

      // Extract status key safely
      let extractedStatus = '';
      if (rechargeConfig.statusKey) {
        const val = extractValueByPath(parsedData, rechargeConfig.statusKey);
        if (val !== undefined && val !== null) extractedStatus = String(val).trim();
      } else {
        const candidate =
          extractValueByPath(parsedData, 'status') ??
          extractValueByPath(parsedData, 'response_code') ??
          extractValueByPath(parsedData, 'statuscode') ??
          extractValueByPath(parsedData, 'result') ??
          extractValueByPath(parsedData, 'code') ??
          extractValueByPath(parsedData, 'status_code');
        if (candidate !== undefined && candidate !== null) {
          extractedStatus = String(candidate).trim();
        }
      }

      // Determine success / failure / pending using explicit, positive matching
      const successCodes = (rechargeConfig.successCodes || 'SUCCESS,0,SUCCESSFUL,200,TRUE,OK,ACCEPTED')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      const pendingCodes = (rechargeConfig.pendingCodes || 'PENDING,2,PROCESSING,IN_PROGRESS,QUEUE,QUEUED,WAITING')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      const failedCodes = (rechargeConfig.failedCodes || 'FAILED,FAILURE,ERR,ERROR,1,REJECTED,400,500,DECLINED')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      const statusUpper = extractedStatus.toUpperCase();

      // Extract supplier / operator TXN ID
      let supplierTxnId = '';
      if (rechargeConfig.supplierIdKey) {
        supplierTxnId = String(extractValueByPath(parsedData, rechargeConfig.supplierIdKey) || '').trim();
      }
      if (!supplierTxnId) {
        supplierTxnId = String(
          extractValueByPath(parsedData, 'supplier_id') ||
          extractValueByPath(parsedData, 'txnid') ||
          extractValueByPath(parsedData, 'order_id') ||
          extractValueByPath(parsedData, 'rpid') ||
          '',
        ).trim();
      }

      let operatorTxnId = '';
      if (rechargeConfig.operatorIdKey) {
        operatorTxnId = String(extractValueByPath(parsedData, rechargeConfig.operatorIdKey) || '').trim();
      }
      if (!operatorTxnId) {
        operatorTxnId = String(
          extractValueByPath(parsedData, 'operator_id') ||
          extractValueByPath(parsedData, 'op_ref') ||
          extractValueByPath(parsedData, 'rrn') ||
          supplierTxnId ||
          '',
        ).trim();
      }

      // Strict status resolution: HTTP 200 alone NEVER implies SUCCESS
      let finalStatus = 'FAILURE';
      let isSuccess = false;

      if (!apiRes.ok || failedCodes.includes(statusUpper) || statusUpper.includes('FAIL') || statusUpper.includes('ERR') || statusUpper.includes('REJECT')) {
        finalStatus = 'FAILURE';
      } else if (pendingCodes.includes(statusUpper) || statusUpper.includes('PEND') || statusUpper === '2') {
        finalStatus = 'PENDING';
      } else if (extractedStatus && (successCodes.includes(statusUpper) || (statusUpper.includes('SUCC') && !failedCodes.includes(statusUpper)))) {
        finalStatus = 'SUCCESS';
        isSuccess = true;
      } else if (supplierTxnId && apiRes.ok) {
        // If HTTP 200 with valid supplier transaction ID but ambiguous status, treat as PENDING for verification
        finalStatus = 'PENDING';
      } else {
        // Unrecognized response structure with no clear status: treat as FAILURE, NEVER fake SUCCESS
        finalStatus = 'FAILURE';
      }

      const requestDataText = body || (params && params.length ? params.map((p) => `${p.key}=${encodeURIComponent(p.value)}`).join('&') : '') || targetUrl;
      return {
        ok: isSuccess || finalStatus === 'PENDING',
        status: finalStatus,
        rawStatus: extractedStatus || 'UNRECOGNIZED',
        supplierTxnId,
        operatorTxnId,
        rawResponse: apiRes.rawText,
        parsedData,
        latencyMs: apiRes.latencyMs,
        targetUrl: apiRes.finalUrl || targetUrl,
        requestData: requestDataText,
        message: finalStatus === 'FAILURE' ? (apiRes.rawText || 'Supplier API returned failure or unrecognized status') : 'Success',
      };
    } catch (apiErr) {
      console.error('Error calling supplier recharge API:', apiErr.message);

      // If timeout occurred and seller API has statusCheck configured, attempt immediate status check
      if ((apiErr.name === 'TimeoutError' || String(apiErr.message).toLowerCase().includes('timeout') || String(apiErr.message).toLowerCase().includes('aborted')) && config.statusCheck?.url) {
        try {
          console.log(`[SELLER API TIMEOUT FALLBACK] Checking status on ${sellerApiRow.name} for ${effectiveData.txnid || effectiveData.idempotency_key}`);
          const statusConfig = config.statusCheck;
          const statusTargetUrl = substitutePlaceholders(statusConfig.url, effectiveData);
          const statusParams = (statusConfig.parameters || []).map((p) => ({
            key: substitutePlaceholders(p.key, effectiveData),
            value: substitutePlaceholders(p.value, effectiveData),
          }));
          const statusRes = await executeStockApiCall({
            url: statusTargetUrl,
            requestType: statusConfig.requestType || 'GET',
            responseType: statusConfig.responseType || 'json',
            parameters: statusParams,
            headers: (statusConfig.headers || []).map((h) => ({
              key: substitutePlaceholders(h.key, effectiveData),
              value: substitutePlaceholders(h.value, effectiveData),
            })),
            timeoutMs: 15000,
          });
          const stRaw = statusRes.rawText;
          const stData = statusRes.parsedData || {};
          const statusKey = statusConfig.statusKey || 'status';
          const extStatus = String(extractValueByPath(stData, statusKey) || '').toUpperCase();
          const succCodes = (statusConfig.successCodes || 'SUCCESS,0,SUCCESSFUL,200,TRUE,OK').split(',').map((s) => s.trim().toUpperCase());
          const pendCodes = (statusConfig.pendingCodes || 'PENDING,2,PROCESSING,IN_PROGRESS,QUEUE,ACCEPTED').split(',').map((s) => s.trim().toUpperCase());

          if (succCodes.includes(extStatus) || extStatus.includes('SUCC')) {
            const suppId = String(extractValueByPath(stData, statusConfig.supplierIdKey || 'txn_id') || '').trim();
            const opId = String(extractValueByPath(stData, statusConfig.operatorIdKey || 'opt_id') || '').trim();
            return {
              ok: true,
              status: 'SUCCESS',
              rawStatus: extStatus,
              supplierTxnId: suppId,
              operatorTxnId: opId,
              targetUrl,
              requestData: requestDataText,
              rawResponse: stRaw,
              parsedData: stData,
              latencyMs: statusRes.latencyMs,
              message: 'Verified SUCCESS via supplier status check after timeout',
            };
          } else if (pendCodes.includes(extStatus) || extStatus.includes('PEND') || extStatus.includes('ACCEPT')) {
            const suppId = String(extractValueByPath(stData, statusConfig.supplierIdKey || 'txn_id') || '').trim();
            const opId = String(extractValueByPath(stData, statusConfig.operatorIdKey || 'opt_id') || '').trim();
            return {
              ok: true,
              status: 'PENDING',
              rawStatus: extStatus,
              supplierTxnId: suppId,
              operatorTxnId: opId,
              targetUrl,
              requestData: requestDataText,
              rawResponse: stRaw,
              parsedData: stData,
              latencyMs: statusRes.latencyMs,
              message: 'Verified PENDING via supplier status check after timeout',
            };
          }
        } catch (stErr) {
          console.warn('[SELLER API TIMEOUT FALLBACK FAILED]', stErr.message);
        }
      }

      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'ERR_CALL',
        supplierTxnId: '',
        operatorTxnId: '',
        targetUrl,
        requestData: requestDataText,
        rawResponse: apiErr.message,
        errorReason: apiErr.message,
        message: 'Failed to communicate with supplier API: ' + apiErr.message,
      };
    }
  });

  async function logRechargeStepLogs({ orderId, rechargeId, clientId, inboundReq, routingAttempts, status }) {
    if (!orderId) return;
    try {
      if (inboundReq) {
        await db.query(
          `INSERT INTO recharge_order_logs (
            order_id, recharge_id, client_id, log_type, url, request_data, response_data,
            request_time, response_time, status, attempt_num
          ) VALUES ($1, $2, $3, 'Request', $4, $5, $6, $7, now(), $8, 1)`,
          [
            orderId,
            rechargeId,
            clientId,
            inboundReq.url || '/webservices/api/recharge',
            JSON.stringify(inboundReq.params || {}),
            JSON.stringify({ status, ref_id: clientId, txn_id: rechargeId }),
            inboundReq.received_at ? new Date(inboundReq.received_at) : new Date(),
            status,
          ],
        ).catch(() => {});
      }

      if (Array.isArray(routingAttempts)) {
        for (let i = 0; i < routingAttempts.length; i++) {
          const att = routingAttempts[i];
          const logType = i === 0 ? 'SupplierRequest' : `SupplierRequest (Attempt ${i + 1} / Rehit)`;
          const reqTime = att.timestamp ? new Date(att.timestamp) : new Date();
          const respTime = new Date(reqTime.getTime() + (Number(att.latency_ms) || 1000));
          await db.query(
            `INSERT INTO recharge_order_logs (
              order_id, recharge_id, client_id, log_type, url, request_data, response_data,
              request_time, response_time, status, attempt_num
            ) VALUES ($1, $2, '', $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              orderId,
              rechargeId,
              logType,
              att.target_url || '',
              att.request_data || '',
              typeof att.raw_response === 'string' ? att.raw_response : JSON.stringify(att.raw_response || {}),
              reqTime,
              respTime,
              att.status || 'FAILURE',
              i + 1,
            ],
          ).catch(() => {});
        }
      }
    } catch (_) {}
  }

  /**
   * 1. Recharge API Handler (GET / POST /webservices/api/recharge)
   */
  async function handleBuyerRecharge(request, response, url) {
    const requestReceivedAt = new Date();
    const requestReceivedMs = Date.now();
    let isDebited = false;
    let winningSeller = null;
    let winningHitResult = null;
    let orderSaved = false;
    let refundDebitFn = null;

    try {
      const params = await parseRequestParams(request, url);
      const buyer = await authenticateBuyer(params, request);

      const clientIp = getClientIp(request);
      const refId = String(params.ref_id || params.refId || params.txnid || params.client_id || '').trim();

      // Rate limit buyer recharge requests (120 req/minute per IP/buyer)
      if (!checkBuyerRateLimit(`recharge:${buyer.id}:${clientIp}`, 120, 60_000)) {
        return sendJson(response, 429, {
          status: 'FAILURE',
          errorcode: 'ERR_RATE_LIMITED',
          message: 'Too many recharge requests; rate limit exceeded. Please wait a moment.',
          ref_id: refId,
        });
      }

      const number = String(params.number || params.mobile || params.account || '').trim();
      const amountStr = String(params.amount || '').trim();
      const operatorCode = String(params.operator || params.operator_code || params.op || '').trim();
      const circleName = String(params.circle || 'All').trim();

      // Basic validations
      if (!number || number.length < 8 || number.length > 18) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_INVALID_NUMBER',
          message: 'Invalid mobile or account number.',
          ref_id: refId,
        });
      }

      const amountNum = Number(amountStr);
      if (
        !amountStr ||
        !Number.isFinite(amountNum) ||
        amountNum <= 0 ||
        amountNum > 1000000 ||
        !/^\d+(\.\d{1,2})?$/.test(amountStr)
      ) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_INVALID_AMOUNT',
          message: 'Invalid recharge amount. Must be a valid positive amount up to 10,00,000 with at most 2 decimal places.',
          ref_id: refId,
        });
      }

      const genSettings = await getGeneralSettings();
      const shouldRunPlanLookup = Boolean(
        fetchOperatorLookup && (genSettings.fetchOperatorApiEnabled || genSettings.acceptWrongOperatorEnabled === false),
      );

      let finalOpCode = operatorCode;
      let finalCircle = circleName;
      let planApiLookupInfo = null;

      // Dynamically fetch live Operator & Circle from Plan API when Fetch Operator is ON or Wrong Operator protection is active
      if (shouldRunPlanLookup) {
        try {
          const autoLook = await fetchOperatorLookup({ db, decryptServiceConfig, mobile: number });
          if (autoLook && autoLook.ok) {
            const detectedCode = (autoLook.matchedOperator ? autoLook.matchedOperator.code : '') || autoLook.operatorCode;
            planApiLookupInfo = {
              brand: autoLook.brand || 'ezytm plan API',
              operator: autoLook.operator,
              circle: autoLook.circle,
              operatorCode: autoLook.operatorCode,
              circleCode: autoLook.circleCode,
              latencyMs: autoLook.latencyMs,
            };

            if (operatorCode && genSettings.acceptWrongOperatorEnabled === false) {
              const isMatch = areOperatorsCompatible(operatorCode, autoLook.operator, detectedCode);
              if (!isMatch) {
                return sendJson(response, 400, {
                  status: 'FAILURE',
                  errorcode: '162',
                  message: 'wrong operator',
                  ref_id: refId,
                });
              }
            }

            if (genSettings.fetchOperatorApiEnabled) {
              if (!operatorCode && detectedCode) {
                finalOpCode = detectedCode;
              }
              if (autoLook.circle && autoLook.circle !== 'All') {
                finalCircle = autoLook.circle;
              }
            }
          }
        } catch (autoErr) {
          console.log('[Plan API Operator Lookup Info]:', autoErr.message);
        }
      }

      if (!finalOpCode) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_INVALID_OPERATOR',
          message: 'Operator code is required or could not be auto-detected.',
          ref_id: refId,
        });
      }

      if (!refId) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_MISSING_REF_ID',
          message: 'Unique ref_id is required.',
        });
      }

      // Check duplicate / idempotency
      const existing = await db.query(
        'SELECT id, amount_minor, margin_minor, cost_minor, status, provider_reference, operator_code, created_at FROM recharge_orders WHERE user_id = $1 AND idempotency_key = $2',
        [buyer.id, refId],
      );

      if (existing.rowCount > 0) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '109',
          message: 'FAILED- Duplicate Reference Id',
          ref_id: refId,
        });
      }

      const amountMinor = BigInt(Math.round(amountNum * 100));

      let mobileCipher;
      try {
        mobileCipher = encryptMobile(number);
      } catch {
        mobileCipher = Buffer.from(number);
      }

      // Check general settings: Stop Same Number/Amount for X minutes (*For success/failed txn)
      if (genSettings.stopSameNumberAmountEnabled) {
        const waitMin = Number(genSettings.stopSameNumberAmountMinutes || 3);
        if (waitMin > 0) {
          const recentDup = await db.query(
            `SELECT id FROM recharge_orders
             WHERE (mobile_number = $1 OR mobile_ciphertext = $2)
               AND amount_minor = $3
               AND status IN ('successful', 'failed')
               AND created_at >= (now() - ($4 || ' minutes')::interval)
             LIMIT 1`,
            [number, mobileCipher, amountMinor, String(waitMin)],
          );
          if (recentDup.rowCount > 0) {
            return sendJson(response, 400, {
              status: 'FAILURE',
              errorcode: '110',
              message: `FAILED- Same number and amount was recently processed. Please wait ${waitMin} minute(s).`,
              ref_id: refId,
            });
          }
        }
      }

      // Match operator from operator_definitions
      const opResult = await db.query(
        `SELECT id, operator_name, service_type, operator_code,
                minimum_amount_minor, maximum_amount_minor, stop_amounts_minor, operator_number_length
         FROM operator_definitions
         WHERE (operator_code ILIKE $1 OR id::text = $1 OR operator_name ILIKE $1)
           AND status = 'active' AND deleted_at IS NULL
         LIMIT 1`,
        [finalOpCode],
      );

      if (!opResult.rowCount) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_OPERATOR_NOT_FOUND',
          message: `Operator code "${finalOpCode}" is not recognized or inactive.`,
          ref_id: refId,
        });
      }

      const operatorDef = opResult.rows[0];

      // Validate Mobile Number Length: 142 FAILED- Mobile length should be between {Min-Max}
      const rawNumberOnly = number.replace(/\D/g, '');
      const expectedLength = operatorDef.operator_number_length || 10;
      const minLength = expectedLength;
      const maxLength = expectedLength;
      if (rawNumberOnly.length < minLength || rawNumberOnly.length > maxLength) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '142',
          message: `FAILED- Mobile length should be between ${minLength}-${maxLength}`,
          ref_id: refId,
        });
      }

      // Validate Denomination / Amount: 242 FAILED- Bad Voucher or This Denomination Is Not Allowed
      const minAmountMinor = BigInt(operatorDef.minimum_amount_minor || 0);
      const maxAmountMinor = BigInt(operatorDef.maximum_amount_minor || 0);
      const stopAmountsMinor = Array.isArray(operatorDef.stop_amounts_minor)
        ? operatorDef.stop_amounts_minor.map((x) => BigInt(x))
        : [];

      const isBadVoucher =
        amountMinor < minAmountMinor ||
        (maxAmountMinor > 0n && amountMinor > maxAmountMinor) ||
        stopAmountsMinor.some((stopVal) => stopVal === amountMinor);

      if (isBadVoucher) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '242',
          message: 'FAILED- Bad Voucher or This Denomination Is Not Allowed',
          ref_id: refId,
        });
      }

      // 1. Atomic Wallet Lock & Pre-Debit (Row-level lock FOR UPDATE prevents race conditions)
      const debitClient = await db.connect();
      let walletId = null;
      let preDebitBalance = null;
      let postDebitBalance = 0n;
      try {
        await debitClient.query('BEGIN');
        const lockedWallet = await debitClient.query(
          "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
          [buyer.id],
        );
        if (!lockedWallet.rowCount) {
          await debitClient.query('ROLLBACK');
          return sendJson(response, 400, {
            status: 'FAILURE',
            errorcode: 'ERR_WALLET_NOT_FOUND',
            message: 'Wallet account not found.',
            ref_id: refId,
          });
        }
        walletId = lockedWallet.rows[0].id;
        const curBal = BigInt(lockedWallet.rows[0].balance_minor || 0);
        preDebitBalance = curBal;
        if (curBal < amountMinor) {
          await debitClient.query('ROLLBACK');
          return sendJson(response, 400, {
            status: 'FAILURE',
            errorcode: '128',
            message: 'FAILED- Insufficient Fund',
            ref_id: refId,
          });
        }

        postDebitBalance = curBal - amountMinor;
        await debitClient.query(
          "UPDATE wallets SET balance_minor = $1, updated_at = now() WHERE id = $2",
          [postDebitBalance, walletId],
        );

        await debitClient.query(
          `INSERT INTO wallet_entries (
             wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
           ) VALUES (
             $1, $2, $3, 'debit', 'recharge_order', $4, $5
           )`,
          [walletId, buyer.id, amountMinor, `rech_deb_${refId}`, `Recharge Debit: ${number}`],
        );

        await debitClient.query('COMMIT');
        isDebited = true;
      } catch (debitErr) {
        await debitClient.query('ROLLBACK').catch(() => {});
        if (debitErr.code === '23505' || String(debitErr.message).includes('unique constraint') || String(debitErr.message).includes('idempotency_key')) {
          return sendJson(response, 400, {
            status: 'FAILURE',
            errorcode: '109',
            message: 'FAILED- Duplicate Reference Id',
            ref_id: refId,
          });
        }
        throw debitErr;
      } finally {
        debitClient.release();
      }

      // Helper function to refund debit on failure
      async function refundDebit(reasonDescription) {
        const refClient = await db.connect();
        try {
          await refClient.query('BEGIN');
          const balRes = await refClient.query(
            "UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor",
            [amountMinor, walletId],
          );
          await refClient.query(
            `INSERT INTO wallet_entries (
               wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
             ) VALUES (
               $1, $2, $3, 'refund', 'fail_recharge', $4, $5
             ) ON CONFLICT (wallet_id, idempotency_key) DO NOTHING`,
            [walletId, buyer.id, amountMinor, `rech_ref_${refId}_${Date.now()}`, reasonDescription || 'fail recharge'],
          );
          await refClient.query('COMMIT');
          isDebited = false;
          return (balRes && balRes.rowCount > 0 && balRes.rows && balRes.rows[0])
            ? BigInt(balRes.rows[0].balance_minor || 0)
            : postDebitBalance + amountMinor;
        } catch (rfErr) {
          await refClient.query('ROLLBACK').catch(() => {});
          console.error('[Buyer API] Failed to refund debited amount:', rfErr);
          return postDebitBalance + amountMinor;
        } finally {
          refClient.release();
        }
      }
      refundDebitFn = refundDebit;

      // 3. Check Buyer's Purchase Margin for this operator & circle
      const buyerMarginRes = await db.query(
        `SELECT id, commission_percent, margin_type, with_gst, required_min_roffer_minor, limit_minor, limit_used_minor
         FROM buyer_margin_settings
         WHERE user_id = $1 AND operator_id = $2
           AND (LOWER(circle_name) = LOWER($3) OR LOWER(circle_name) = 'all')
           AND is_active = true AND deleted_at IS NULL
           AND (
             amount_type = 'all'
             OR (amount_type = 'fixed' AND amount_min_minor = $4)
             OR (amount_type = 'range' AND amount_min_minor <= $4 AND amount_max_minor >= $4)
           )
         ORDER BY (LOWER(circle_name) = LOWER($3)) DESC,
                  CASE amount_type WHEN 'fixed' THEN 0 WHEN 'range' THEN 1 ELSE 2 END,
                  created_at DESC
         LIMIT 1`,
        [buyer.id, operatorDef.id, finalCircle, amountMinor.toString()],
      );

      if (!buyerMarginRes.rowCount) {
        // Check if buyer has active margins for this operator with specific circles (circle mismatch)
        // "aur buyer bhi ab buyer margin me agar all circle add karta hai to uska recharge kisi bhi cicle ka ho receive hoga but agar usne koi specific circle add kya hoga to sirf usi circle ka recharge uske pass se accepct hoga other circle recharge ko ystsm by default use fail responce dega 'invalid circle'"
        let isInvalidCircle = false;
        try {
          const checkCircles = await db.query(
            `SELECT DISTINCT LOWER(circle_name) AS circle_name
             FROM buyer_margin_settings
             WHERE user_id = $1 AND operator_id = $2 AND is_active = true AND deleted_at IS NULL`,
            [buyer.id, operatorDef.id],
          );
          if (checkCircles.rowCount > 0) {
            const allowedCircles = checkCircles.rows
              .map((r) => (r && r.circle_name ? String(r.circle_name).trim().toLowerCase() : ''))
              .filter(Boolean);
            if (allowedCircles.length > 0) {
              const hasAll = allowedCircles.includes('all');
              const matchesCircle = allowedCircles.includes(String(finalCircle || '').trim().toLowerCase());
              if (!hasAll && !matchesCircle) {
                isInvalidCircle = true;
              }
            }
          }
        } catch (_) {}

        const restoredBal = await refundDebit('fail recharge');
        if (isInvalidCircle) {
          return sendJson(response, 400, {
            status: 'FAILURE',
            errorcode: '161',
            message: 'invalid circle',
            ref_id: refId,
            closing_balance: (Number(restoredBal) / 100).toFixed(2),
          });
        }
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '160',
          message: 'FAILED- No buyer margin configured for selected operator',
          ref_id: refId,
          closing_balance: (Number(restoredBal) / 100).toFixed(2),
        });
      }

      const buyerMarginSetting = buyerMarginRes.rows[0];
      const buyerCommissionPercent = parseFloat(buyerMarginSetting.commission_percent || '0');

      // 4. Route recharge through Admin Recharge API (User Seller routing removed)
      const internalTxnId = `TXN${Date.now()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      winningSeller = null;
      winningHitResult = null;
      let lastRoutingHit = null;
      const routingStartMs = Date.now();
      const routingAttempts = [];

      if (options.forwardRechargeToAdmin || customForwardRechargeToSeller) {
        const execAdminApi = options.forwardRechargeToAdmin || customForwardRechargeToSeller;
        const attemptStartMs = Date.now();
        const hitResult = await execAdminApi({
          sellerApiRow: null,
          rechargeData: {
            buyerId: buyer.id,
            operatorId: operatorDef.id,
            operatorName: operatorDef.operator_name || operatorCode,
            serviceType: operatorDef.service_type || '',
            number,
            amount: amountNum.toFixed(2),
            operatorCode: operatorDef.operator_code || operatorCode,
            refId,
            txnid: internalTxnId,
            rechargeId: internalTxnId,
            circle: circleName,
            circleName: finalCircle,
            stopRehitAfterEnabled: Boolean(genSettings.stopRehitAfterEnabled),
            stopRehitAfterMinutes: Number(genSettings.stopRehitAfterMinutes || 10),
          },
        });
        lastRoutingHit = hitResult || null;
        if (Array.isArray(hitResult?.attempts) && hitResult.attempts.length > 0) {
          for (const att of hitResult.attempts) {
            routingAttempts.push({
              ...att,
              commission_percent: buyerCommissionPercent,
            });
          }
        } else {
          routingAttempts.push({
            attempt: 1,
            seller_user_id: null,
            seller_api_id: hitResult?.apiId || null,
            seller_api_name: hitResult?.apiName || 'Admin Recharge API',
            commission_percent: buyerCommissionPercent,
            target_url: hitResult?.targetUrl || 'Admin Recharge Router',
            request_data: hitResult?.requestData || `Mobile_no=${number}&Operator_code=${operatorDef.operator_code || operatorCode}&Amount=${amountNum.toFixed(2)}&Member_request_txnid=${internalTxnId}&Circle=${circleName}`,
            status: hitResult?.status,
            latency_ms: hitResult?.latencyMs || (Date.now() - attemptStartMs),
            supplier_txnid: hitResult?.supplierTxnId || '',
            operator_txnid: hitResult?.operatorTxnId || '',
            raw_response: hitResult?.rawResponse || null,
            timestamp: new Date().toISOString(),
            message: hitResult?.message || '',
          });
        }
        if (hitResult && hitResult.ok && (hitResult.status === 'SUCCESS' || hitResult.status === 'PENDING')) {
          winningHitResult = hitResult;
        }
      }

      // Encrypt mobile for database recording if not already set
      if (!mobileCipher) {
        try {
          mobileCipher = encryptMobile(number);
        } catch {
          mobileCipher = Buffer.from(number);
        }
      }

      // 5. If no Admin Recharge API succeeded
      if (!winningHitResult) {
        const restoredBal = await refundDebit('fail recharge');

        const failDurationMs = Date.now() - requestReceivedMs;
        const responseFailedAt = new Date();
        const inboundInfo = {
          url: url.pathname + (url.search || ''),
          method: request.method,
          ip: clientIp,
          received_at: requestReceivedAt.toISOString(),
          params: { number, amount: amountNum.toFixed(2), operator: operatorCode, ref_id: refId, circle: circleName },
        };
        try {
          const failOrderRes = await db.query(
            `INSERT INTO recharge_orders (
               user_id, mobile_ciphertext, operator_code, amount_minor,
               status, idempotency_key, provider_reference,
               margin_minor, cost_minor, circle_name, operator_name,
               operator_id, mobile_number, response_payload, with_gst,
               request_received_at, response_at, duration_ms
             ) VALUES (
               $1, $2, $3, $4,
               'failed', $5, $6,
               0, $4, $7, $8,
               $9, $10, $11, false,
               $12, $13, $14
             ) RETURNING id`,
            [
              buyer.id, mobileCipher, operatorDef.operator_code || operatorCode, amountMinor,
              refId, internalTxnId,
              finalCircle, operatorDef.operator_name, operatorDef.id, number,
              JSON.stringify({
                error: lastRoutingHit?.instantFail
                  ? 'Instant Fail (Configured by Routing Rule)'
                  : (lastRoutingHit?.message || 'No Admin Recharge API configured or provider rejected request'),
                message: 'fail recharge',
                api_name: lastRoutingHit?.apiName || (lastRoutingHit?.instantFail ? 'Instant Fail' : undefined),
                instant_fail: Boolean(lastRoutingHit?.instantFail),
                duration_ms: failDurationMs,
                operatorLookup: planApiLookupInfo,
                inbound_request: inboundInfo,
                routing_attempts: routingAttempts,
              }),
              requestReceivedAt, responseFailedAt, failDurationMs,
            ],
          );
          if (failOrderRes.rowCount > 0) {
            logRechargeStepLogs({
              orderId: failOrderRes.rows[0].id,
              rechargeId: internalTxnId,
              clientId: refId,
              inboundReq: inboundInfo,
              routingAttempts,
              status: 'failed',
            }).catch(() => {});
          }
        } catch (recErr) {
          console.warn('[Buyer API] Failed to record failed order:', recErr.message);
        }

        if (buyer.callback_url) {
          dispatchBuyerCallback({
            callbackUrl: buyer.callback_url,
            payload: {
              status: 'FAILURE',
              recharge_id: internalTxnId,
              txnId: internalTxnId,
              ref_id: refId,
              refId,
              operator: operatorDef.operator_code || operatorCode,
              operatorCode: operatorDef.operator_code || operatorCode,
              number,
              amount: (Number(amountMinor) / 100).toFixed(2),
              buyer_margin: '0.00',
              balance: (Number(restoredBal) / 100).toFixed(2),
              statuscode: '2',
              message: 'FAILED- No Admin Recharge API configured or provider rejected request',
            },
          }).catch((cbErr) => console.warn('[Callback Dispatch Error]', cbErr.message));
        }

        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '160',
          message: lastRoutingHit?.instantFail
            ? 'FAILED- Instant Fail configured by routing rule'
            : (lastRoutingHit?.rawStatus === 'ERR_PENDING_LIMIT_REACHED'
              ? 'FAILED- Pending limit reached on configured APIs'
              : 'FAILED- No Admin Recharge API configured for this operator'),
          ref_id: refId,
          closing_balance: (Number(restoredBal) / 100).toFixed(2),
        });
      }

      // 6. Recharge Succeeded or Pending via Admin Recharge API
      const isFlatBuyerMargin = String(buyerMarginSetting.margin_type || 'percent').toLowerCase() === 'flat';
      const effectiveBuyerCommissionPercent = isFlatBuyerMargin
        ? (amountMinor > 0n ? parseFloat((((buyerCommissionPercent * 100) / Number(amountMinor)) * 100).toFixed(4)) : 0)
        : parseFloat(buyerCommissionPercent.toFixed(4));
      const rawBuyerCommMinor = isFlatBuyerMargin
        ? BigInt(Math.max(0, Math.round(buyerCommissionPercent * 100)))
        : BigInt(Math.round(Number(amountMinor) * (effectiveBuyerCommissionPercent / 100.0)));
      const buyerCommissionMinor = rawBuyerCommMinor > amountMinor ? amountMinor : rawBuyerCommMinor;
      const netCostMinor = amountMinor > buyerCommissionMinor ? amountMinor - buyerCommissionMinor : amountMinor;
      const orderDbStatus = winningHitResult.status === 'PENDING' ? 'pending' : 'successful';
      const providerRef = winningHitResult.operatorTxnId || winningHitResult.supplierTxnId || internalTxnId;

      const responseCompletedAt = new Date();
      const successDurationMs = Date.now() - requestReceivedMs;
      const finalResponsePayload = Object.assign({}, winningHitResult.parsedData || { status: winningHitResult.status }, {
        duration_ms: successDurationMs,
        api_id: winningHitResult.apiId || null,
        api_name: winningHitResult.apiName || (Array.isArray(routingAttempts) && routingAttempts[routingAttempts.length - 1]?.seller_api_name) || 'Admin API',
        is_manual: Boolean(winningHitResult.isManual),
        supplierTxnId: winningHitResult.supplierTxnId || '',
        operatorTxnId: winningHitResult.operatorTxnId || providerRef || '',
        operatorLookup: planApiLookupInfo,
        targetUrl: winningHitResult.targetUrl || 'Admin Recharge Router',
        buyer_margin_percent: effectiveBuyerCommissionPercent,
        inbound_request: {
          url: url.pathname + (url.search || ''),
          method: request.method,
          ip: clientIp,
          received_at: requestReceivedAt.toISOString(),
          params: { number, amount: amountNum.toFixed(2), operator: operatorCode, ref_id: refId, circle: circleName },
        },
        routing_attempts: routingAttempts,
      });

      const finishClient = await db.connect();
      let finalBalance = postDebitBalance;
      let orderRow = null;

      try {
        await finishClient.query('BEGIN');

        // Credit buyer commission to single unified wallet ONLY when recharge is successful
        if (orderDbStatus === 'successful' && buyerCommissionMinor > 0n) {
          const creditWallet = await finishClient.query(
            "UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor",
            [buyerCommissionMinor, walletId],
          );
          if (creditWallet.rowCount > 0 && creditWallet.rows && creditWallet.rows[0]) {
            finalBalance = BigInt(creditWallet.rows[0].balance_minor || 0);
          }

          await finishClient.query(
            `INSERT INTO wallet_entries (
               wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
             ) VALUES (
               $1, $2, $3, 'credit', 'buyer_margin', $4, $5
             ) ON CONFLICT (wallet_id, idempotency_key) DO NOTHING`,
            [walletId, buyer.id, buyerCommissionMinor, `rech_comm_${refId}`, 'buyer margin'],
          );
        }

        // Insert recharge order
        const insertOrder = await finishClient.query(
          `INSERT INTO recharge_orders (
             user_id, mobile_ciphertext, operator_code, amount_minor,
             status, idempotency_key, provider_reference,
             margin_minor, cost_minor, circle_name, operator_name, operator_id, mobile_number,
             response_payload, with_gst, buyer_margin_percent,
             request_received_at, response_at, duration_ms
           ) VALUES (
             $1, $2, $3, $4,
             $5, $6, $7,
             $8, $9, $10, $11, $12, $13,
             $14, $15, $16,
             $17, $18, $19
           ) RETURNING id, created_at`,
          [
            buyer.id, mobileCipher, operatorDef.operator_code || operatorCode, amountMinor,
            orderDbStatus, refId, providerRef,
            buyerCommissionMinor, netCostMinor, finalCircle, operatorDef.operator_name, operatorDef.id, number,
            JSON.stringify(finalResponsePayload),
            Boolean(buyerMarginSetting.with_gst),
            effectiveBuyerCommissionPercent,
            requestReceivedAt,
            responseCompletedAt,
            successDurationMs,
          ],
        );

        orderRow = insertOrder && insertOrder.rows ? insertOrder.rows[0] : null;
        orderSaved = true;

        if (orderRow && orderRow.id && winningHitResult.apiId) {
          db.query('UPDATE recharge_orders SET admin_api_id = $1 WHERE id = $2', [winningHitResult.apiId, orderRow.id]).catch(() => {});
        }
        if (orderRow && orderRow.id) {
          logRechargeStepLogs({
            orderId: orderRow.id,
            rechargeId: providerRef,
            clientId: refId,
            inboundReq: finalResponsePayload.inbound_request,
            routingAttempts,
            status: orderDbStatus,
          }).catch(() => {});
        }

        // Update buyer limit used
        await finishClient.query(
          'UPDATE buyer_margin_settings SET limit_used_minor = limit_used_minor + $1 WHERE id = $2',
          [amountMinor, buyerMarginSetting.id],
        );

        await finishClient.query('COMMIT');
      } catch (finishErr) {
        await finishClient.query('ROLLBACK').catch(() => {});
        orderSaved = false;
        orderRow = null;
        console.error('[Buyer API] Critical error in finishClient after supplier recharge:', finishErr);

        try {
          const emergencyRes = await db.query(
            `INSERT INTO recharge_orders (
               user_id, mobile_ciphertext, operator_code, amount_minor,
               status, idempotency_key, provider_reference,
               margin_minor, cost_minor, circle_name, operator_name, operator_id, mobile_number,
               response_payload, with_gst, buyer_margin_percent,
               request_received_at, response_at, duration_ms
             ) VALUES (
               $1, $2, $3, $4,
               $5, $6, $7,
               $8, $9, $10, $11, $12, $13,
               $14, $15, $16,
               $17, $18, $19
             ) ON CONFLICT (user_id, idempotency_key) DO UPDATE SET
               status = EXCLUDED.status,
               provider_reference = EXCLUDED.provider_reference
             RETURNING id, created_at`,
            [
              buyer.id, mobileCipher, operatorDef.operator_code || operatorCode, amountMinor,
              orderDbStatus, refId, providerRef,
              buyerCommissionMinor, netCostMinor, finalCircle, operatorDef.operator_name, operatorDef.id, number,
              JSON.stringify(Object.assign({}, finalResponsePayload || {}, {
                emergency_recovery: true,
                finish_error: finishErr.message,
              })),
              Boolean(buyerMarginSetting && buyerMarginSetting.with_gst),
              effectiveBuyerCommissionPercent,
              requestReceivedAt,
              responseCompletedAt,
              successDurationMs,
            ],
          );
          if (emergencyRes.rowCount > 0) {
            orderRow = emergencyRes.rows[0];
            orderSaved = true;
          }
        } catch (emErr) {
          console.error('[Buyer API] Emergency fallback order save failed:', emErr);
        }

        if (!orderSaved) {
          throw finishErr;
        }
      } finally {
        finishClient.release();
      }

      // Dispatch callback URL whenever user has configured a callback_url
      const includeMarginInResp = genSettings.returnMarginApiResponseEnabled !== false;
      const formattedAmt = formatRupeesBySettings(amountMinor, genSettings);
      const formattedFinalBal = formatRupeesBySettings(finalBalance, genSettings);
      const formattedNetAmt = orderDbStatus === 'successful'
        ? formatRupeesBySettings(netCostMinor, genSettings)
        : formattedAmt;
      const marginPctStr = orderDbStatus === 'successful'
        ? Number(effectiveBuyerCommissionPercent).toFixed([2, 3, 4].includes(Number(genSettings?.decimalPoints)) ? Number(genSettings.decimalPoints) : 2)
        : formatRupeesBySettings(0, genSettings);

      if (buyer.callback_url) {
        const cbPayload = {
          status: winningHitResult.status === 'PENDING' ? 'PENDING' : 'SUCCESS',
          recharge_id: orderRow ? orderRow.id : internalTxnId,
          txnId: orderRow ? orderRow.id : internalTxnId,
          ref_id: refId,
          refId,
          operator: operatorDef.operator_code || operatorCode,
          operatorCode: operatorDef.operator_code || operatorCode,
          operatorId: providerRef,
          number,
          amount: formattedAmt,
          opt_id: providerRef,
          balance: formattedFinalBal,
          statuscode: winningHitResult.status === 'PENDING' ? '1' : '0',
        };
        if (includeMarginInResp) {
          cbPayload.buyer_margin = marginPctStr;
        }
        dispatchBuyerCallback({
          callbackUrl: buyer.callback_url,
          orderId: orderRow ? orderRow.id : null,
          payload: cbPayload,
        }).catch((cbErr) => console.warn('[Callback Dispatch Error]', cbErr.message));
      }

      // Check low balance alert (api_low_balance_user) honoring user channel & threshold settings
      dispatchBuyerLowBalanceAlert({
        buyer,
        previousBalanceMinor: preDebitBalance,
        finalBalanceMinor: finalBalance,
        genSettings,
        request,
      }).catch(() => {});

      const rechargeJson = {
        status: winningHitResult.status === 'PENDING' ? 'PENDING' : 'SUCCESS',
        errorcode: '0',
        message: winningHitResult.status === 'PENDING'
          ? 'Recharge Request Submitted (Pending Provider Status)'
          : 'Recharge Request Accepted Successfully',
        recharge_id: orderRow ? orderRow.id : internalTxnId,
        txn_id: orderRow ? orderRow.id : internalTxnId,
        ref_id: refId,
        operator: operatorDef.operator_code || operatorCode,
        number,
        amount: formattedAmt,
        net_amount: formattedNetAmt,
        opt_id: providerRef,
        supplier_ref: winningHitResult.supplierTxnId || '',
        closing_balance: formattedFinalBal,
        balance: formattedFinalBal,
        time: new Date(orderRow ? orderRow.created_at : Date.now()).toISOString().replace('T', ' ').slice(0, 19),
      };
      if (includeMarginInResp) {
        rechargeJson.buyer_margin = marginPctStr;
      }
      return sendJson(response, 200, rechargeJson);
    } catch (error) {
      if (isDebited && !winningHitResult && typeof refundDebitFn === 'function') {
        try {
          console.warn('[Buyer API] Rolling back wallet debit due to unexpected error before supplier execution:', error.message);
          await refundDebitFn('Unexpected error auto-refund: ' + (error.message || 'Server error'));
        } catch (rfErr) {
          console.error('[Buyer API] Failed to auto-refund debited balance in outer catch:', rfErr);
        }
      }

      const statusCode = error.statusCode || 500;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: error.errorcode || 'ERR_SERVER',
        message: error.message || 'Internal server error processing recharge.',
      });
    }
  }

  /**
   * 2. Status Check API Handler (GET / POST /webservices/api/status)
   */
  async function handleBuyerStatus(request, response, url) {
    try {
      const params = await parseRequestParams(request, url);
      const buyer = await authenticateBuyer(params, request);

      const clientIp = getClientIp(request);
      const refId = String(params.ref_id || params.refId || params.recharge_id || params.txn_id || params.order_id || params.txnid || '').trim();
      const rechargeDate = String(params.recharge_date || '').trim();
      const parsedRechargeDate = rechargeDate ? new Date(`${rechargeDate}T00:00:00.000Z`) : null;

      // Rate limit status check requests (240 req/minute per IP/buyer)
      if (!checkBuyerRateLimit(`status:${buyer.id}:${clientIp}`, 240, 60_000)) {
        return sendJson(response, 429, {
          status: 'FAILURE',
          errorcode: 'ERR_RATE_LIMITED',
          message: 'Too many status check requests; rate limit exceeded. Please wait a moment.',
          ref_id: refId,
        });
      }

      if (!refId) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_MISSING_PARAM',
          message: 'Parameter ref_id or recharge_id is required.',
        });
      }

      if (rechargeDate && (!/^\d{4}-\d{2}-\d{2}$/.test(rechargeDate) || Number.isNaN(parsedRechargeDate.getTime()) || parsedRechargeDate.toISOString().slice(0, 10) !== rechargeDate)) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_INVALID_DATE',
          message: 'recharge_date must use YYYY-MM-DD format.',
          ref_id: refId,
        });
      }

      const result = await db.query(
        `SELECT id, amount_minor, margin_minor, cost_minor, status, idempotency_key,
                provider_reference, operator_code, operator_name, mobile_number,
                mobile_ciphertext, created_at, updated_at
         FROM recharge_orders
         WHERE user_id = $1 AND (idempotency_key = $2 OR id::text = $2 OR provider_reference = $2)
           AND ($3::date IS NULL OR (created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Kolkata')
             AND created_at < ((($3::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')))
         LIMIT 1`,
        [buyer.id, refId, rechargeDate || null],
      );

      if (!result.rowCount) {
        return sendJson(response, 404, {
          status: 'FAILURE',
          errorcode: 'ERR_NOT_FOUND',
          message: 'Transaction not found for the given reference ID.',
          ref_id: refId,
        });
      }

      const row = result.rows[0];
      const balanceRes = await db.query(
        "SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR'",
        [buyer.id],
      );
      const closingBalance = (Number(balanceRes.rows[0]?.balance_minor || 0) / 100).toFixed(2);
      let mobileNumber = row.mobile_number || '';
      if (!mobileNumber && row.mobile_ciphertext) {
        try {
          mobileNumber = decryptMobile(row.mobile_ciphertext);
        } catch {
          mobileNumber = '';
        }
      }

      const statusMap = {
        successful: 'SUCCESS',
        pending: 'PENDING',
        processing: 'PENDING',
        failed: 'FAILURE',
        refunded: 'REFUNDED',
      };

      return sendJson(response, 200, {
        status: 'SUCCESS',
        errorcode: '0',
        message: 'Transaction Details Retrieved',
        recharge_id: row.id,
        txn_id: row.id,
        ref_id: row.idempotency_key,
        number: mobileNumber,
        amount: (Number(row.amount_minor) / 100).toFixed(2),
        buyer_margin: (row.amount_minor && Number(row.amount_minor) > 0 && row.margin_minor)
          ? ((Number(row.margin_minor) / Number(row.amount_minor)) * 100).toFixed(2)
          : '0.00',
        net_amount: (Number(row.cost_minor || row.amount_minor) / 100).toFixed(2),
        operator: row.operator_code,
        tx_status: statusMap[row.status] || 'SUCCESS',
        opt_id: row.provider_reference || '',
        balance: closingBalance,
        created_at: new Date(row.created_at).toISOString().replace('T', ' ').slice(0, 19),
        updated_at: new Date(row.updated_at || row.created_at).toISOString().replace('T', ' ').slice(0, 19),
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: error.errorcode || 'ERR_SERVER',
        message: error.message || 'Error checking status.',
      });
    }
  }

  /**
   * 3. Balance Check API Handler (GET / POST /webservices/api/balance)
   */
  async function handleBuyerBalance(request, response, url) {
    try {
      const params = await parseRequestParams(request, url);
      const buyer = await authenticateBuyer(params, request);

      const clientIp = getClientIp(request);
      if (!checkBuyerRateLimit(`balance:${buyer.id}:${clientIp}`, 240, 60_000)) {
        return sendJson(response, 429, {
          status: 'FAILURE',
          errorcode: 'ERR_RATE_LIMITED',
          message: 'Too many balance check requests; rate limit exceeded.',
        });
      }

      const wallet = await db.query(
        "SELECT balance_minor, currency FROM wallets WHERE user_id = $1 AND currency = 'INR'",
        [buyer.id],
      );

      const genSettings = await getGeneralSettings();
      const row = wallet.rows[0] || {};
      const balFormatted = formatRupeesBySettings(row.balance_minor || 0, genSettings);

      return sendJson(response, 200, {
        status: 'SUCCESS',
        errorcode: '0',
        message: 'Wallet Balance Retrieved',
        username: buyer.username,
        balance: balFormatted,
        rechargeBalance: balFormatted,
        mainBalance: balFormatted,
        utilityBalance: '0.00',
        aepsBalance: '0.00',
        totalBalance: balFormatted,
        currency: 'INR',
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: error.errorcode || 'ERR_SERVER',
        message: error.message || 'Error checking balance.',
      });
    }
  }

  /**
   * 4. Dispute Request API Handler (GET / POST /webservices/api/dispute)
   */
  async function handleBuyerDispute(request, response, url) {
    try {
      const params = await parseRequestParams(request, url);
      const buyer = await authenticateBuyer(params, request);

      const refId = String(params.ref_id || params.refId || params.recharge_id || params.txn_id || params.order_id || params.txnid || '').trim();
      const reason = String(params.reason || 'Recharge not received on mobile').trim().slice(0, 255);

      if (!refId) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_MISSING_PARAM',
          message: 'Parameter ref_id or recharge_id is required.',
        });
      }

      const result = await db.query(
        'SELECT id, idempotency_key, status, dispute_status, created_at FROM recharge_orders WHERE user_id = $1 AND (idempotency_key = $2 OR id::text = $2) LIMIT 1',
        [buyer.id, refId],
      );

      if (!result.rowCount) {
        return sendJson(response, 404, {
          status: 'FAILURE',
          errorcode: 'ERR_NOT_FOUND',
          message: 'Transaction not found to dispute.',
          ref_id: refId,
        });
      }

      const order = result.rows[0];

      if (order.dispute_status === 'accepted' || order.status === 'refunded') {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '111',
          message: 'FAILED- This transaction has already been refunded.',
          ref_id: refId,
        });
      }

      if (order.dispute_status === 'pending') {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: '114',
          message: 'FAILED- A dispute is already pending review for this transaction.',
          ref_id: refId,
        });
      }

      // Validate Dispute General Settings (complainMaxAge & complainAcceptAfter)
      const genSettings = await getGeneralSettings();
      if (genSettings.complainMaxAgeEnabled) {
        const maxDays = Number(genSettings.complainMaxAgeDays || 7);
        if (maxDays > 0) {
          const ageDays = (Date.now() - new Date(order.created_at || Date.now()).getTime()) / (1000 * 60 * 60 * 24);
          if (ageDays > maxDays) {
            return sendJson(response, 400, {
              status: 'FAILURE',
              errorcode: '112',
              message: `FAILED- Complaints cannot be accepted for transactions older than ${maxDays} days.`,
              ref_id: refId,
            });
          }
        }
      }

      if (genSettings.complainAcceptAfterEnabled && genSettings.complainAcceptMode === 'delay') {
        let delaySec = Number(genSettings.complainAcceptValue || 0);
        if (genSettings.complainAcceptUnit === 'minutes') delaySec *= 60;
        const ageSec = (Date.now() - new Date(order.created_at || Date.now()).getTime()) / 1000;
        if (ageSec < delaySec) {
          const remSec = Math.ceil(delaySec - ageSec);
          const remText = genSettings.complainAcceptUnit === 'minutes' ? `${Math.ceil(remSec / 60)} minute(s)` : `${remSec} second(s)`;
          return sendJson(response, 400, {
            status: 'FAILURE',
            errorcode: '113',
            message: `FAILED- Complain can only be submitted after ${genSettings.complainAcceptValue} ${genSettings.complainAcceptUnit || 'seconds'} of recharge. Please wait ${remText}.`,
            ref_id: refId,
          });
        }
      }

      const dispCode = 'DSP-' + order.id.slice(0, 8).toUpperCase();

      await db.query(
        `UPDATE recharge_orders
         SET dispute_status = 'pending', dispute_reason = $1, dispute_created_at = now(),
             dispute_resolution_note = NULL, dispute_resolved_at = NULL, dispute_resolved_by = NULL,
             updated_at = now()
         WHERE id = $2`,
        [reason, order.id],
      );

      try {
        await db.query(
          `INSERT INTO recharge_disputes (order_id, buyer_id, dispute_code, reason, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'pending', now(), now())`,
          [order.id, buyer.id, dispCode, reason],
        );
      } catch (e) {
        // Table might be creating
      }

      return sendJson(response, 200, {
        status: 'SUCCESS',
        errorcode: '235',
        message: 'SUCCESS- Dispute Accepcted',
        dispute_id: dispCode,
        complain_id: dispCode,
        recharge_id: order.id,
        ref_id: order.idempotency_key,
        dispute_status: 'ACCEPTED',
        reason,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: error.errorcode || 'ERR_SERVER',
        message: error.message || 'Error creating dispute.',
      });
    }
  }

  /**
   * 5. Operator Codes API Handler (GET / POST /webservices/api/operators)
   */
  async function handleBuyerOperators(request, response, url) {
    try {
      const params = await parseRequestParams(request, url);
      await authenticateBuyer(params, request);

      const result = await db.query(
        "SELECT operator_name, service_type, operator_code FROM operator_definitions WHERE status = 'active' AND deleted_at IS NULL ORDER BY service_type, operator_name",
      );

      return sendJson(response, 200, {
        status: 'SUCCESS',
        errorcode: '0',
        message: 'Operators List Retrieved',
        count: result.rowCount,
        operators: result.rows.map((row) => ({
          operator_name: row.operator_name,
          service_type: row.service_type,
          operator_code: row.operator_code,
        })),
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: 'ERR_SERVER',
        message: error.message || 'Error fetching operators.',
      });
    }
  }

  /**
   * 6. Operator & Circle Lookup API (GET / POST /webservices/api/operator-lookup)
   */
  async function handleBuyerOperatorLookup(request, response, url) {
    try {
      const params = await parseRequestParams(request, url);
      await authenticateBuyer(params, request);

      const number = String(params.number || params.mobile || '').trim();
      if (!number || number.replace(/\D/g, '').length < 10) {
        return sendJson(response, 400, {
          status: 'FAILURE',
          errorcode: 'ERR_INVALID_NUMBER',
          message: 'Valid 10-digit mobile number is required.',
        });
      }

      if (!fetchOperatorLookup) {
        return sendJson(response, 500, {
          status: 'FAILURE',
          errorcode: 'ERR_SERVICE_UNAVAILABLE',
          message: 'Plan API / Operator Lookup service is not initialized.',
        });
      }

      const lookup = await fetchOperatorLookup({
        db,
        decryptServiceConfig,
        mobile: number,
      });

      return sendJson(response, 200, {
        status: 'SUCCESS',
        errorcode: '0',
        message: 'Operator and circle fetched successfully.',
        number: lookup.mobile,
        operator: lookup.operator,
        circle: lookup.circle,
        operator_code: lookup.operatorCode,
        circle_code: lookup.circleCode,
        matched_operator: lookup.matchedOperator ? {
          name: lookup.matchedOperator.name,
          code: lookup.matchedOperator.code,
          service_type: lookup.matchedOperator.serviceType,
        } : null,
      });
    } catch (error) {
      const statusCode = error.statusCode || 400;
      return sendJson(response, statusCode, {
        status: 'FAILURE',
        errorcode: 'ERR_LOOKUP',
        message: error.message || 'Operator lookup failed.',
      });
    }
  }

  /**
   * API to get logged-in user credentials (used by the API doc UI)
   */
  async function handleGetCredentials(request, response, session) {
    const result = await db.query('SELECT username, api_token, api_token_preview FROM users WHERE id = $1', [session.id]);
    if (!result.rowCount) {
      return sendJson(response, 404, { error: 'User not found' });
    }
    const user = result.rows[0];
    return sendJson(response, 200, {
      username: user.username,
      api_token_preview: user.api_token_preview || (user.api_token ? maskApiToken(user.api_token) : ''),
      api_token: '',
    });
  }

  return {
    handleBuyerRecharge,
    handleBuyerStatus,
    handleBuyerBalance,
    handleBuyerDispute,
    handleBuyerOperators,
    handleBuyerOperatorLookup,
    handleGetCredentials,
    forwardRechargeToSeller,
    dispatchBuyerCallback,
    authenticateBuyer,
    resolveLowBalanceAlertPlan,
    dispatchBuyerLowBalanceAlert,
    clearGeneralSettingsCache,
  };
};
