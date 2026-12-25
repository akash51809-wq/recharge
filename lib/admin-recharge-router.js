'use strict';

const {
  doesAmountMatchSpec,
  buildExecutionPlanFromRule,
  normalizePrimarySlots,
  SPECIAL_API_INSTANT_FAIL,
  SPECIAL_API_MANUAL,
} = require('../pages/admin-general-routings');

function substituteRechargePlaceholders(template, data) {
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

function parseCodeList(str, fallback) {
  const raw = String(str || fallback || '').trim();
  return raw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function resolveMappedCode(codeMap, keys = [], fallback = '') {
  if (!codeMap || typeof codeMap !== 'object') return fallback;
  const entries = Object.entries(codeMap);
  for (const k of keys) {
    const target = String(k || '').trim();
    if (!target) continue;
    if (codeMap[target] !== undefined && String(codeMap[target]).trim() !== '') {
      return String(codeMap[target]).trim();
    }
    const lowerTarget = target.toLowerCase();
    const matched = entries.find(([mk, mv]) => mk.toLowerCase() === lowerTarget && String(mv || '').trim() !== '');
    if (matched) return String(matched[1]).trim();
  }
  return fallback;
}

function computeRuleSpecificity(rule) {
  const uLen = Array.isArray(rule.user_ids) && rule.user_ids.length > 0 ? 8 : 0;
  const oLen = Array.isArray(rule.operator_ids) && rule.operator_ids.length > 0 ? 4 : 0;
  const cLen = Array.isArray(rule.circles) && rule.circles.length > 0 ? 2 : 0;
  const aLen = String(rule.amounts_spec || '').trim() ? 1 : 0;
  return uLen + oLen + cLen + aLen;
}

function doesRuleMatchTransaction(rule, { buyerId, operatorId, circleName, amountRupees }) {
  if (!rule || rule.status !== 'active') return false;

  const userIds = Array.isArray(rule.user_ids) ? rule.user_ids.filter(Boolean) : [];
  if (userIds.length > 0 && (!buyerId || !userIds.includes(buyerId))) {
    return false;
  }

  const operatorIds = Array.isArray(rule.operator_ids) ? rule.operator_ids.filter(Boolean) : [];
  if (operatorIds.length > 0 && (!operatorId || !operatorIds.includes(operatorId))) {
    return false;
  }

  const circles = Array.isArray(rule.circles) ? rule.circles.filter(Boolean) : [];
  if (circles.length > 0) {
    const normCircle = String(circleName || '').trim().toLowerCase();
    if (!normCircle || !circles.some((c) => String(c).trim().toLowerCase() === normCircle)) {
      return false;
    }
  }

  return doesAmountMatchSpec(amountRupees, rule.amounts_spec || '');
}

function checkStopRehitMatch(alertSettings, rawText = '', message = '') {
  const rawPatterns = String(alertSettings?.stopRehitMessages || '').trim();
  if (!rawPatterns) return false;
  const patterns = rawPatterns
    .split('#')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (patterns.length === 0) return false;

  const haystack = `${String(rawText || '')} ${String(message || '')}`.toLowerCase();
  return patterns.some((pat) => haystack.includes(pat));
}

/**
 * Live Admin Recharge Router:
 * Resolves general routing rules (`admin_general_routings`) and executes recharge requests
 * against configured APIs (`admin_api_connections`) with fail-over, 1-by-1 rotation,
 * operator/circle code mapping, stop-rehit protection, and timeout status fallback.
 */
module.exports = function createAdminRechargeRouter({
  db,
  executeStockApiCall,
  extractValueByPath,
  decryptServiceConfig,
}) {
  async function fetchLivePendingCounts(apiIds = []) {
    const cleanIds = Array.from(new Set(
      (apiIds || []).filter((id) => id && id !== SPECIAL_API_INSTANT_FAIL && id !== SPECIAL_API_MANUAL),
    ));
    const map = new Map();
    if (cleanIds.length === 0) return map;

    const textIds = cleanIds.map(String);
    const res = await db.query(
      `SELECT COALESCE(
                admin_api_id,
                CASE
                  WHEN (response_payload->>'api_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                  THEN (response_payload->>'api_id')::uuid
                  ELSE NULL
                END
              ) AS api_id,
              COUNT(*)::int AS pending_count
       FROM recharge_orders
       WHERE LOWER(status) IN ('pending', 'processing', 'in_process')
         AND (
           admin_api_id = ANY($1::uuid[])
           OR (response_payload->>'api_id') = ANY($2::text[])
         )
       GROUP BY 1`,
      [cleanIds, textIds],
    ).catch(async () => {
      // Fallback if admin_api_id column has not been migrated yet
      return db.query(
        `SELECT (response_payload->>'api_id')::uuid AS api_id,
                COUNT(*)::int AS pending_count
         FROM recharge_orders
         WHERE LOWER(status) IN ('pending', 'processing', 'in_process')
           AND (response_payload->>'api_id') = ANY($1::text[])
         GROUP BY 1`,
        [textIds],
      ).catch(() => ({ rows: [] }));
    });

    for (const r of res.rows || []) {
      if (r.api_id) map.set(String(r.api_id), Number(r.pending_count || 0));
    }
    return map;
  }

  async function resolveOrderedAdminApis({ buyerId, operatorId, circleName, amountRupees, serviceType }) {
    let matchedRule = null;
    try {
      const rulesRes = await db.query(
        `SELECT id, user_ids, operator_ids, circles, amounts_spec, routing_type,
                primary_api_ids, primary_api_configs, rehit_api_id, rehit_api_target,
                after_pending_api_target, rotation_index, status, created_at
         FROM admin_general_routings
         WHERE status = 'active'
         ORDER BY created_at DESC
         LIMIT 500`,
      );
      const candidates = (rulesRes.rows || [])
        .filter((r) => doesRuleMatchTransaction(r, { buyerId, operatorId, circleName, amountRupees }))
        .sort((a, b) => computeRuleSpecificity(b) - computeRuleSpecificity(a));

      if (candidates.length > 0) {
        matchedRule = candidates[0];
      }
    } catch (_) {}

    if (matchedRule) {
      const slots = normalizePrimarySlots(matchedRule);
      const limitedApiIds = slots
        .filter((s) => s.pendingLimit && s.pendingLimit > 0 && s.apiId !== SPECIAL_API_INSTANT_FAIL && s.apiId !== SPECIAL_API_MANUAL)
        .map((s) => s.apiId);
      const livePendingMap = limitedApiIds.length > 0 ? await fetchLivePendingCounts(limitedApiIds) : new Map();

      let counter = Number(matchedRule.rotation_index || 0);
      if (matchedRule.routing_type === 'one_by_one' && slots.length > 1) {
        try {
          const rotRes = await db.query(
            `UPDATE admin_general_routings
             SET rotation_index = rotation_index + 1, updated_at = now()
             WHERE id = $1
             RETURNING rotation_index`,
            [matchedRule.id],
          );
          if (rotRes.rowCount > 0) {
            counter = Math.max(0, Number(rotRes.rows[0].rotation_index || 1) - 1);
          }
        } catch (_) {}
      }

      const plan = buildExecutionPlanFromRule(matchedRule, counter, livePendingMap);
      const targetSeq = plan.sequence || [];
      if (targetSeq.length > 0) {
        const realApiIds = targetSeq.filter(
          (id) => id && id !== SPECIAL_API_INSTANT_FAIL && id !== SPECIAL_API_MANUAL,
        );
        let apiMap = new Map();
        if (realApiIds.length > 0) {
          const apisRes = await db.query(
            `SELECT id, name, source_type, services, credentials_ciphertext, config, alert_settings, is_active
             FROM admin_api_connections
             WHERE id = ANY($1::uuid[]) AND is_active = true`,
            [realApiIds],
          ).catch(() => ({ rows: [] }));
          apiMap = new Map((apisRes.rows || []).map((a) => [String(a.id), a]));
        }

        const ordered = [];
        for (const target of targetSeq) {
          if (target === SPECIAL_API_INSTANT_FAIL) {
            ordered.push({ id: SPECIAL_API_INSTANT_FAIL, name: 'Instant Fail', isSpecial: true, specialType: 'instant_fail' });
          } else if (target === SPECIAL_API_MANUAL) {
            ordered.push({ id: SPECIAL_API_MANUAL, name: 'Manual', isSpecial: true, specialType: 'manual' });
          } else if (apiMap.has(String(target))) {
            ordered.push(apiMap.get(String(target)));
          }
        }
        return {
          matchedRule,
          apis: ordered,
          allPrimariesFull: plan.allPrimariesFull,
          skippedByPending: plan.skippedByPending,
        };
      }

      if (plan.allPrimariesFull) {
        return {
          matchedRule,
          apis: [],
          allPrimariesFull: true,
          skippedByPending: plan.skippedByPending,
        };
      }
    }

    // Fallback when no active routing rule matched: active admin_api_connections in creation order
    const fallbackRes = await db.query(
      `SELECT id, name, source_type, services, credentials_ciphertext, config, alert_settings, is_active
       FROM admin_api_connections
       WHERE is_active = true
       ORDER BY created_at ASC
       LIMIT 20`,
    ).catch(() => ({ rows: [] }));

    const allActive = fallbackRes.rows || [];
    if (serviceType && allActive.length > 1) {
      const svcLower = String(serviceType).trim().toLowerCase();
      const matchingSvc = allActive.filter((a) =>
        Array.isArray(a.services) && a.services.some((s) => String(s).toLowerCase().includes(svcLower)),
      );
      if (matchingSvc.length > 0) {
        const others = allActive.filter((a) => !matchingSvc.includes(a));
        return { matchedRule: null, apis: [...matchingSvc, ...others] };
      }
    }

    return { matchedRule: null, apis: allActive };
  }

  async function executeSingleAdminApi(apiRow, rechargeData) {
    const config = apiRow.config && typeof apiRow.config === 'object' ? apiRow.config : {};
    const rechargeConfig = config.recharge;
    if (!rechargeConfig || !rechargeConfig.url) {
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'ERR_INVALID_API_URL',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        targetUrl: '',
        requestData: '',
        latencyMs: 0,
        message: `Recharge endpoint URL is missing for ${apiRow.name}.`,
      };
    }

    let decryptedCreds = {};
    if (apiRow.credentials_ciphertext && typeof decryptServiceConfig === 'function') {
      try {
        decryptedCreds = decryptServiceConfig(apiRow.credentials_ciphertext) || {};
      } catch (_) {}
    }

    const opCodes = config.operatorCodes || rechargeConfig.operatorCodes;
    const cirCodes = config.circleCodes || rechargeConfig.circleCodes;

    const mappedOpCode = resolveMappedCode(
      opCodes,
      [
        rechargeData.operatorCode,
        String(rechargeData.operatorCode || '').toUpperCase(),
        rechargeData.operatorName,
        String(rechargeData.operatorName || '').toUpperCase(),
      ],
      rechargeData.operatorCode,
    );

    const mappedCircle = resolveMappedCode(
      cirCodes,
      [
        rechargeData.circleName || rechargeData.circle,
        String(rechargeData.circleName || rechargeData.circle || '').toUpperCase(),
      ],
      rechargeData.circle || rechargeData.circleName || '',
    );

    const effectiveData = {
      ...decryptedCreds,
      ...rechargeData,
      operatorCode: mappedOpCode,
      circle: mappedCircle,
    };

    const targetUrl = substituteRechargePlaceholders(rechargeConfig.url, effectiveData);
    const params = (rechargeConfig.parameters || []).map((p) => ({
      key: substituteRechargePlaceholders(p.key, effectiveData),
      value: substituteRechargePlaceholders(p.value, effectiveData),
    }));
    const headers = (rechargeConfig.headers || []).map((h) => ({
      key: substituteRechargePlaceholders(h.key, effectiveData),
      value: substituteRechargePlaceholders(h.value, effectiveData),
    }));
    const body = substituteRechargePlaceholders(rechargeConfig.body || '', effectiveData);
    const requestDataText = body
      || (params.length ? params.map((p) => `${p.key}=${encodeURIComponent(p.value)}`).join('&') : '')
      || targetUrl;

    try {
      const apiRes = await executeStockApiCall({
        url: targetUrl,
        requestType: rechargeConfig.requestType || 'GET',
        responseType: rechargeConfig.responseType || 'JSON',
        parameters: params,
        headers,
        body,
        timeoutMs: 25000,
      });

      const rawResponseText = String(apiRes.rawText || '').trim();
      if (!rawResponseText) {
        return {
          ok: false,
          status: 'FAILURE',
          rawStatus: 'EMPTY_RESPONSE',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: '',
          parsedData: null,
          latencyMs: apiRes.latencyMs || 0,
          targetUrl: apiRes.finalUrl || targetUrl,
          requestData: requestDataText,
          message: 'Supplier API returned an empty response.',
        };
      }

      if (/^<!doctype|<html|<head|<body/i.test(rawResponseText) && String(rechargeConfig.responseType || '').toLowerCase() !== 'html') {
        return {
          ok: false,
          status: 'FAILURE',
          rawStatus: 'HTML_ERROR_PAGE',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: rawResponseText.slice(0, 1000),
          parsedData: null,
          latencyMs: apiRes.latencyMs || 0,
          targetUrl: apiRes.finalUrl || targetUrl,
          requestData: requestDataText,
          message: 'Supplier API returned an HTML error page instead of API data.',
        };
      }

      const parsedData = apiRes.parsedData || apiRes.rawText;

      let extractedStatus = '';
      if (rechargeConfig.statusKey) {
        const val = extractValueByPath(parsedData, rechargeConfig.statusKey);
        if (val !== undefined && val !== null) extractedStatus = String(val).trim();
      } else {
        for (const k of ['status', 'STATUS', 'response_code', 'statuscode', 'result', 'code']) {
          const val = extractValueByPath(parsedData, k);
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            extractedStatus = String(val).trim();
            break;
          }
        }
      }

      const successCodes = parseCodeList(rechargeConfig.successCodes, 'SUCCESS,1,SUCCESSFUL,OK,200,TRUE,ACCEPTED');
      const pendingCodes = parseCodeList(rechargeConfig.pendingCodes, 'PENDING,2,PROCESSING,IN_PROGRESS,QUEUE,QUEUED,WAITING');
      const failedCodes = parseCodeList(rechargeConfig.failedCodes, 'FAILED,FAILURE,ERR,ERROR,3,0,REJECTED,400,500,DECLINED');
      const statusUpper = extractedStatus.toUpperCase();

      const supplierTxnId = String(
        (rechargeConfig.supplierIdKey && extractValueByPath(parsedData, rechargeConfig.supplierIdKey)) ||
        extractValueByPath(parsedData, 'ORDERID') ||
        extractValueByPath(parsedData, 'txnid') ||
        extractValueByPath(parsedData, 'order_id') ||
        extractValueByPath(parsedData, 'rpid') ||
        '',
      ).trim();

      const operatorTxnId = String(
        (rechargeConfig.operatorIdKey && extractValueByPath(parsedData, rechargeConfig.operatorIdKey)) ||
        extractValueByPath(parsedData, 'OPTRANSID') ||
        extractValueByPath(parsedData, 'opid') ||
        extractValueByPath(parsedData, 'operator_id') ||
        extractValueByPath(parsedData, 'op_ref') ||
        supplierTxnId ||
        '',
      ).trim();

      const providerMsg = String(
        (rechargeConfig.messageKey && extractValueByPath(parsedData, rechargeConfig.messageKey)) ||
        extractValueByPath(parsedData, 'MESSAGE') ||
        extractValueByPath(parsedData, 'message') ||
        extractValueByPath(parsedData, 'msg') ||
        '',
      ).trim();

      let finalStatus = 'FAILURE';
      let isSuccess = false;

      // Evaluate explicit configured codes first (handles templates where 1=Success, 2=Pending, 3=Failed)
      if (statusUpper && successCodes.includes(statusUpper)) {
        finalStatus = 'SUCCESS';
        isSuccess = true;
      } else if (statusUpper && pendingCodes.includes(statusUpper)) {
        finalStatus = 'PENDING';
      } else if (statusUpper && failedCodes.includes(statusUpper)) {
        finalStatus = 'FAILURE';
      } else if (!apiRes.ok || statusUpper.includes('FAIL') || statusUpper.includes('ERR') || statusUpper.includes('REJECT')) {
        finalStatus = 'FAILURE';
      } else if (statusUpper.includes('PEND')) {
        finalStatus = 'PENDING';
      } else if (statusUpper.includes('SUCC')) {
        finalStatus = 'SUCCESS';
        isSuccess = true;
      } else if (supplierTxnId && apiRes.ok) {
        finalStatus = 'PENDING';
      }

      const stopRehit = finalStatus === 'FAILURE' && checkStopRehitMatch(apiRow.alert_settings, rawResponseText, providerMsg);

      return {
        ok: isSuccess || finalStatus === 'PENDING',
        status: finalStatus,
        rawStatus: extractedStatus || 'UNRECOGNIZED',
        supplierTxnId,
        operatorTxnId,
        rawResponse: apiRes.rawText,
        parsedData,
        latencyMs: apiRes.latencyMs || 0,
        targetUrl: apiRes.finalUrl || targetUrl,
        requestData: requestDataText,
        stopRehit,
        message: finalStatus === 'FAILURE'
          ? (providerMsg || rawResponseText.slice(0, 250) || 'Supplier API returned failure')
          : (providerMsg || 'Success'),
      };
    } catch (apiErr) {
      const errMsg = String(apiErr.message || 'API call failed');
      const isTimeout = apiErr.name === 'TimeoutError'
        || errMsg.toLowerCase().includes('timeout')
        || errMsg.toLowerCase().includes('aborted');

      if (isTimeout && config.statusCheck?.url) {
        try {
          const stCfg = config.statusCheck;
          const stUrl = substituteRechargePlaceholders(stCfg.url, effectiveData);
          const stParams = (stCfg.parameters || []).map((p) => ({
            key: substituteRechargePlaceholders(p.key, effectiveData),
            value: substituteRechargePlaceholders(p.value, effectiveData),
          }));
          const stRes = await executeStockApiCall({
            url: stUrl,
            requestType: stCfg.requestType || 'GET',
            responseType: stCfg.responseType || 'JSON',
            parameters: stParams,
            timeoutMs: 15000,
          });
          const stParsed = stRes.parsedData || stRes.rawText;
          const stVal = String(extractValueByPath(stParsed, stCfg.statusKey || 'STATUS') || '').trim().toUpperCase();
          const stSuccess = parseCodeList(stCfg.successCodes, 'SUCCESS,1');
          const stFailed = parseCodeList(stCfg.failedCodes, 'FAILED,FAILURE,3,0');
          if (stVal && stSuccess.includes(stVal)) {
            const supId = String(extractValueByPath(stParsed, stCfg.supplierIdKey || 'ORDERID') || '').trim();
            const optId = String(extractValueByPath(stParsed, stCfg.operatorIdKey || 'OPTRANSID') || supId).trim();
            return {
              ok: true,
              status: 'SUCCESS',
              rawStatus: stVal,
              supplierTxnId: supId,
              operatorTxnId: optId,
              rawResponse: stRes.rawText,
              parsedData: stParsed,
              latencyMs: stRes.latencyMs || 0,
              targetUrl: stRes.finalUrl || stUrl,
              requestData: requestDataText,
              message: 'Success (verified via status check)',
            };
          }
          if (!stVal || !stFailed.includes(stVal)) {
            return {
              ok: true,
              status: 'PENDING',
              rawStatus: stVal || 'TIMEOUT_PENDING',
              supplierTxnId: '',
              operatorTxnId: '',
              rawResponse: stRes.rawText || errMsg,
              parsedData: stParsed || null,
              latencyMs: stRes.latencyMs || 0,
              targetUrl: stRes.finalUrl || stUrl,
              requestData: requestDataText,
              message: 'Transaction timed out; kept pending for verification.',
            };
          }
        } catch (_) {}
      }

      const stopRehit = checkStopRehitMatch(apiRow.alert_settings, errMsg, errMsg);
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: errMsg,
        parsedData: null,
        latencyMs: 0,
        targetUrl,
        requestData: requestDataText,
        stopRehit,
        message: errMsg,
      };
    }
  }

  async function forwardRechargeToAdmin({ rechargeData }) {
    const { apis, allPrimariesFull } = await resolveOrderedAdminApis({
      buyerId: rechargeData.buyerId || null,
      operatorId: rechargeData.operatorId || null,
      circleName: rechargeData.circleName || rechargeData.circle || '',
      amountRupees: Number(rechargeData.amount || 0),
      serviceType: rechargeData.serviceType || '',
    });

    if (!apis || apis.length === 0) {
      return {
        ok: false,
        status: 'FAILURE',
        rawStatus: allPrimariesFull ? 'ERR_PENDING_LIMIT_REACHED' : 'ERR_NO_ADMIN_API',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        targetUrl: 'Admin Recharge Router',
        requestData: '',
        latencyMs: 0,
        attempts: [],
        message: allPrimariesFull
          ? 'All configured Primary APIs have reached their pending transaction limit.'
          : 'No active Admin Recharge API is configured.',
      };
    }

    const attempts = [];
    let lastFailure = null;
    const routingStartMs = Date.now();
    const stopRehitEnabled = Boolean(rechargeData.stopRehitAfterEnabled);
    const stopRehitMs = Math.max(1, Number(rechargeData.stopRehitAfterMinutes || 10)) * 60_000;

    for (let idx = 0; idx < apis.length; idx++) {
      if (idx > 0 && stopRehitEnabled && (Date.now() - routingStartMs) >= stopRehitMs) {
        break;
      }
      const apiRow = apis[idx];

      if (apiRow.specialType === 'instant_fail') {
        const failMsg = 'Instant Fail (Configured by Routing Rule)';
        attempts.push({
          attempt: idx + 1,
          seller_user_id: null,
          seller_api_id: null,
          seller_api_name: 'Instant Fail',
          target_url: 'Instant Fail',
          request_data: '',
          status: 'FAILURE',
          latency_ms: 0,
          supplier_txnid: '',
          operator_txnid: '',
          raw_response: null,
          timestamp: new Date().toISOString(),
          message: failMsg,
        });
        return {
          ok: false,
          status: 'FAILURE',
          rawStatus: 'INSTANT_FAIL',
          instantFail: true,
          apiId: null,
          apiName: 'Instant Fail',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: null,
          targetUrl: 'Instant Fail',
          requestData: '',
          latencyMs: 0,
          message: failMsg,
          attempts,
        };
      }

      if (apiRow.specialType === 'manual') {
        const manMsg = 'Pending for Admin Manual Processing';
        attempts.push({
          attempt: idx + 1,
          seller_user_id: null,
          seller_api_id: null,
          seller_api_name: 'Manual',
          target_url: 'Manual Processing',
          request_data: '',
          status: 'PENDING',
          latency_ms: 0,
          supplier_txnid: '',
          operator_txnid: '',
          raw_response: null,
          timestamp: new Date().toISOString(),
          message: manMsg,
        });
        return {
          ok: true,
          status: 'PENDING',
          rawStatus: 'MANUAL_PENDING',
          isManual: true,
          apiId: null,
          apiName: 'Manual',
          supplierTxnId: '',
          operatorTxnId: '',
          rawResponse: null,
          targetUrl: 'Manual Processing',
          requestData: '',
          latencyMs: 0,
          message: manMsg,
          attempts,
        };
      }

      const hit = await executeSingleAdminApi(apiRow, rechargeData);
      attempts.push({
        attempt: idx + 1,
        seller_user_id: null,
        seller_api_id: apiRow.id,
        seller_api_name: apiRow.name,
        target_url: hit.targetUrl || apiRow.name,
        request_data: hit.requestData || '',
        status: hit.status,
        latency_ms: hit.latencyMs || 0,
        supplier_txnid: hit.supplierTxnId || '',
        operator_txnid: hit.operatorTxnId || '',
        raw_response: hit.rawResponse || null,
        timestamp: new Date().toISOString(),
        message: hit.message || '',
      });

      if (hit.ok && (hit.status === 'SUCCESS' || hit.status === 'PENDING')) {
        return {
          ...hit,
          apiId: apiRow.id,
          apiName: apiRow.name,
          attempts,
        };
      }

      lastFailure = { ...hit, apiId: apiRow.id, apiName: apiRow.name };
      if (hit.stopRehit) {
        break;
      }
    }

    return {
      ...(lastFailure || {
        ok: false,
        status: 'FAILURE',
        rawStatus: 'FAILURE',
        supplierTxnId: '',
        operatorTxnId: '',
        rawResponse: null,
        targetUrl: 'Admin Recharge Router',
        requestData: '',
        latencyMs: 0,
        message: 'All routed Admin APIs failed.',
      }),
      attempts,
    };
  }

  return {
    forwardRechargeToAdmin,
    resolveOrderedAdminApis,
    executeSingleAdminApi,
  };
};
