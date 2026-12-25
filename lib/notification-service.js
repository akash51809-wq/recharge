'use strict';

const nodemailer = require('nodemailer');
const { formatModernEmailHtml } = require('./email-formatter');
const { assertSafePublicUrl } = require('./ssrf-filter');
const {
  DEFAULT_NOTIFICATION_TEMPLATES,
  renderTemplate,
  seedNotificationTemplates,
} = require('./notification-templates');
const baileysWhatsappService = require('./baileys-whatsapp-service');

/**
 * Log dispatched message to user_sent_msg_logs table
 */
async function logSentMessage(db, {
  userId = null,
  userName = null,
  recipient = '',
  msgType = 'Notification',
  platform = 'sms', // 'sms' | 'whatsapp' | 'email'
  content = '',
  subject = null,
  status = 'sent',
  responsePayload = {},
} = {}) {
  // Keep successful and failed dispatch attempts; never create a success record for sent=false.
  if (!['sent', 'failed'].includes(status)) return null;
  if (status === 'sent' && responsePayload && typeof responsePayload === 'object' && responsePayload.sent === false) {
    return null;
  }
  if (!db || typeof db.query !== 'function') return null;
  try {
    let resolvedUserId = userId || null;
    let resolvedUserName = userName || null;

    if (!resolvedUserName && resolvedUserId) {
      try {
        const uRes = await db.query('SELECT name, username FROM users WHERE id = $1 LIMIT 1', [resolvedUserId]);
        if (uRes && uRes.rowCount > 0) {
          resolvedUserName = uRes.rows[0].name || uRes.rows[0].username;
        }
      } catch (_) {}
    }

    const cleanRecipient = String(recipient || '').trim();
    if (!resolvedUserId && cleanRecipient) {
      try {
        if (cleanRecipient.includes('@')) {
          const uRes = await db.query('SELECT id, name, username FROM users WHERE lower(email) = lower($1) LIMIT 1', [cleanRecipient]);
          if (uRes && uRes.rowCount > 0) {
            resolvedUserId = uRes.rows[0].id;
            if (!resolvedUserName) resolvedUserName = uRes.rows[0].name || uRes.rows[0].username;
          }
        }
      } catch (_) {}
    }

    const res = await db.query(
      `INSERT INTO user_sent_msg_logs (
        user_id, user_name, recipient, msg_type, platform, content, subject, status, response_payload, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
      RETURNING id, created_at`,
      [
        resolvedUserId,
        resolvedUserName,
        cleanRecipient,
        String(msgType || 'Notification'),
        String(platform || 'unknown').toLowerCase(),
        String(content || ''),
        subject ? String(subject) : null,
        status || 'sent',
        typeof responsePayload === 'object' ? JSON.stringify(responsePayload) : '{}',
      ]
    );
    return res && res.rows ? res.rows[0] : null;
  } catch (err) {
    return null;
  }
}

/**
 * Resolve preferred WhatsApp target for a user in strict priority order:
 *   1. User WhatsApp Group (`whatsapp_group_name`)
 *   2. User WhatsApp Number (`whatsapp_number`)
 *   3. User Registered Mobile Number (`phone_ciphertext` / fallbackMobile)
 */
async function resolveUserWhatsappDestination({
  db,
  userId = null,
  userRow = null,
  decryptMobile = null,
  fallbackMobile = '',
} = {}) {
  let row = userRow;
  if (!row && db && typeof db.query === 'function' && userId) {
    try {
      const uRes = await db.query(
        'SELECT whatsapp_group_name, whatsapp_number, phone_ciphertext FROM users WHERE id = $1 LIMIT 1',
        [userId],
      );
      if (uRes && uRes.rowCount > 0) row = uRes.rows[0];
    } catch (_) {}
  }

  const groupName = String(row?.whatsapp_group_name || '').trim();
  if (groupName) {
    return { target: groupName, targetType: 'group' };
  }

  const waDigits = String(row?.whatsapp_number || '').replace(/\D/g, '');
  if (waDigits.length >= 10) {
    return { target: waDigits, targetType: 'whatsapp_number' };
  }

  let regMobile = String(fallbackMobile || '').replace(/\D/g, '');
  if (!regMobile && row?.phone_ciphertext && typeof decryptMobile === 'function') {
    try {
      regMobile = String(decryptMobile(row.phone_ciphertext) || '').replace(/\D/g, '');
    } catch (_) {}
  }
  if (regMobile.length >= 10) {
    return { target: regMobile, targetType: 'mobile' };
  }

  return { target: '', targetType: 'none' };
}

/**
 * Send WhatsApp Message using admin service settings (supports phone numbers & WhatsApp Groups)
 */
async function sendWhatsappNotificationInternal({ db, decryptServiceConfig, toNumber, message }) {
  const rawTarget = String(toNumber || '').trim();
  const compactPhone = rawTarget.replace(/[\s+\-()]/g, '');
  const isPhoneTarget = /^\d{10,15}$/.test(compactPhone) || rawTarget.endsWith('@s.whatsapp.net');
  const isGroupTarget = rawTarget.endsWith('@g.us') || (!isPhoneTarget && rawTarget.length > 0);

  if (!rawTarget) {
    return { sent: false, error: 'Invalid recipient mobile number.' };
  }

  const cleanNumber = isPhoneTarget ? compactPhone.replace(/\D/g, '') : '';
  const mobile10 = cleanNumber ? cleanNumber.slice(-10) : '';
  const mobileWithCc = cleanNumber ? (cleanNumber.length === 12 && cleanNumber.startsWith('91') ? cleanNumber : `91${mobile10}`) : '';

  // Fetch WhatsApp service settings from DB
  let config = null;
  let isEnabled = true;
  try {
    const res = await db.query("SELECT config_ciphertext, is_enabled FROM admin_service_settings WHERE service_key = 'whatsapp'");
    if (res.rowCount > 0) {
      const row = res.rows[0];
      isEnabled = Boolean(row.is_enabled);
      if (!isEnabled) {
        return { sent: false, disabled: true, reason: 'WhatsApp service is disabled in Admin Service Settings.' };
      }
      if (row.config_ciphertext && decryptServiceConfig) {
        try {
          config = decryptServiceConfig(row.config_ciphertext);
        } catch (decErr) {
          console.error('[WhatsApp Notification] Config decrypt error:', decErr.message);
        }
      }
    }
  } catch (dbErr) {
    console.error('[WhatsApp Notification] DB query error:', dbErr.message);
  }

  // 1. Primary: Direct WhatsApp delivery via Baileys Web connection
  const baileysStatus = baileysWhatsappService.getStatus();
  if (baileysStatus.isConnected) {
    const bRes = await baileysWhatsappService.sendMessage(isGroupTarget ? rawTarget : cleanNumber, message);
    if (bRes && bRes.sent) {
      console.log(`[WhatsApp Notification] Sent successfully to ${rawTarget} via Direct WhatsApp (msgId: ${bRes.messageId})`);
      return {
        sent: true,
        status: 200,
        provider: 'baileys',
        messageId: bRes.messageId,
        isGroup: Boolean(bRes.isGroup),
        response: `Sent via Direct WhatsApp (msgId: ${bRes.messageId})`,
      };
    }
    console.warn(`[WhatsApp Notification] Send error for ${rawTarget}:`, bRes.error);
    if (isGroupTarget) {
      return { sent: false, error: bRes.error || `Failed to send WhatsApp to group "${rawTarget}".` };
    }
  } else if (isGroupTarget) {
    return {
      sent: false,
      status: 'disconnected',
      error: 'WhatsApp is not connected to resolve/send to WhatsApp Group.',
    };
  }

  // 2. Legacy HTTP API URL fallback (if configured in DB or ENV or during SSRF security tests)
  const apiUrl = String(config?.apiUrl || config?.gatewayUrl || process.env.WHATSAPP_API_URL || process.env.WHATSAPP_GATEWAY_URL || '').trim();
  if (apiUrl) {
    const requestType = String(config?.requestType || process.env.WHATSAPP_REQUEST_TYPE || 'GET').trim().toUpperCase();
    const postBody = String(config?.postBody || process.env.WHATSAPP_POST_BODY || '').trim();
    const rawHeaders = String(config?.headers || process.env.WHATSAPP_HEADERS || '').trim();

    const finalUrl = apiUrl
      .replace(/\[MOBILE_NO\]/gi, encodeURIComponent(mobile10))
      .replace(/\[MOBILE\]/gi, encodeURIComponent(mobile10))
      .replace(/\[PHONE\]/gi, encodeURIComponent(mobile10))
      .replace(/\[MOBILE_WITH_CC\]/gi, encodeURIComponent(mobileWithCc))
      .replace(/\[MOBILE_91\]/gi, encodeURIComponent(mobileWithCc))
      .replace(/\[CONTENT\]/gi, encodeURIComponent(message))
      .replace(/\[MESSAGE\]/gi, encodeURIComponent(message))
      .replace(/\[MSG\]/gi, encodeURIComponent(message))
      .replace(/\[TEXT\]/gi, encodeURIComponent(message));

    const finalBody = postBody
      .replace(/\[MOBILE_NO\]/gi, mobile10)
      .replace(/\[MOBILE\]/gi, mobile10)
      .replace(/\[PHONE\]/gi, mobile10)
      .replace(/\[MOBILE_WITH_CC\]/gi, mobileWithCc)
      .replace(/\[MOBILE_91\]/gi, mobileWithCc)
      .replace(/\[CONTENT\]/gi, message)
      .replace(/\[MESSAGE\]/gi, message)
      .replace(/\[MSG\]/gi, message)
      .replace(/\[TEXT\]/gi, message);

    const reqHeaders = {};
    if (rawHeaders) {
      const lines = rawHeaders.split('\n');
      for (const line of lines) {
        const colonIdx = line.indexOf(':');
        if (colonIdx > 0) {
          const key = line.slice(0, colonIdx).trim().toLowerCase();
          const val = line.slice(colonIdx + 1).trim();
          if (key && val) reqHeaders[key] = val;
        }
      }
    }

    const fetchOptions = {
      method: requestType,
      signal: AbortSignal.timeout(12000),
    };

    if (requestType === 'POST') {
      if (!reqHeaders['content-type']) {
        if (finalBody.trim().startsWith('{') || finalBody.trim().startsWith('[')) {
          reqHeaders['content-type'] = 'application/json';
        } else {
          reqHeaders['content-type'] = 'application/x-www-form-urlencoded';
        }
      }
      fetchOptions.body = finalBody;
    }

    if (Object.keys(reqHeaders).length > 0) {
      fetchOptions.headers = reqHeaders;
    }

    try {
      await assertSafePublicUrl(finalUrl);
      const res = await fetch(finalUrl, fetchOptions);
      const text = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (_) {}

      // Genuine delivery check: HTTP status must be 2xx AND response body must not indicate failure
      let isSuccess = typeof res.ok === 'boolean' ? res.ok : (res.status >= 200 && res.status < 300);
      let errorMsg = null;
      if (parsed) {
        if (parsed.status === false || parsed.success === false || (parsed.error && parsed.error !== false)) {
          isSuccess = false;
          errorMsg = parsed.message || parsed.error || text.slice(0, 150);
        }
      }

      if (!isSuccess) {
        if (!errorMsg) errorMsg = `WhatsApp Gateway error (HTTP ${res.status}): ${text.slice(0, 150)}`;
        console.error(`[WhatsApp Notification Error] Gateway failed (${res.status}) for ${mobile10}:`, errorMsg);
        return {
          sent: false,
          status: res.status,
          error: errorMsg,
          response: text.slice(0, 200),
        };
      }

      console.log(`[WhatsApp Notification] Sent to ${mobile10} (${requestType}), Status: ${res.status}, Response: ${text.slice(0, 150)}`);
      return { sent: true, status: res.status, response: text.slice(0, 200) };
    } catch (err) {
      console.error(`[WhatsApp Notification Error] Failed to send to ${mobile10}:`, err.message);
      return { sent: false, error: err.message };
    }
  }

  // 3. If WhatsApp is not connected and no legacy API URL exists
  return {
    sent: false,
    status: 'disconnected',
    error: 'WhatsApp is not connected. Please scan QR code in Admin Service Settings to link WhatsApp.',
  };
}


/**
 * Send SMS Message using admin SMS service settings (Strictly max 160 characters)
 */
async function sendSmsNotificationInternal({ db, decryptServiceConfig, toNumber, message }) {
  const cleanNumber = String(toNumber || '').replace(/\D/g, '');
  if (!cleanNumber || cleanNumber.length < 10) {
    return { sent: false, error: 'Invalid recipient mobile number.' };
  }

  // 10-digit mobile number and with country code 91
  const mobile10 = cleanNumber.slice(-10);
  const mobileWithCc = cleanNumber.length === 12 && cleanNumber.startsWith('91') ? cleanNumber : `91${mobile10}`;

  // Hard lock to 160 characters
  const rawMessage = String(message || '').trim();
  const smsMessage = rawMessage.slice(0, 160);

  // Fetch SMS service settings from DB
  let config = null;
  let row = null;
  try {
    const res = await db.query("SELECT config_ciphertext, is_enabled FROM admin_service_settings WHERE service_key = 'sms'");
    if (res.rowCount > 0) {
      row = res.rows[0];
      if (!row.is_enabled) {
        return { sent: false, disabled: true, reason: 'SMS service is disabled in Admin Service Settings.' };
      }
      if (row.config_ciphertext) {
        try {
          config = decryptServiceConfig(row.config_ciphertext);
        } catch (decErr) {
          console.error('[SMS Notification] Config decrypt error:', decErr.message);
        }
      }
    }
  } catch (dbErr) {
    console.error('[SMS Notification] DB query error:', dbErr.message);
  }

  // Environment variable fallback if DB config is absent or lacks apiUrl
  if (!config || !(config.apiUrl || config.gatewayUrl)) {
    const envUrl = process.env.SMS_API_URL || process.env.SMS_GATEWAY_URL;
    if (envUrl) {
      config = {
        requestType: process.env.SMS_REQUEST_TYPE || 'GET',
        apiUrl: envUrl,
        postBody: process.env.SMS_POST_BODY || '',
        headers: process.env.SMS_HEADERS || '',
        simSlot: process.env.SMS_SIM_SLOT || '0',
      };
    }
  }

  const apiUrl = String(config?.apiUrl || config?.gatewayUrl || '').trim();
  if (!apiUrl) {
    console.log(`[SMS Notification] Service not configured (no API URL found in DB or ENV) for ${cleanNumber}`);
    return { sent: false, disabled: true, reason: 'SMS service is not configured in Admin Settings or ENV.' };
  }

  const requestType = String(config.requestType || 'GET').trim().toUpperCase();
  const postBody = String(config.postBody || '').trim();
  const rawHeaders = String(config.headers || '').trim();
  const simSlot = String(config.simSlot || '0').trim();

  // Substitute keywords (supporting multiple common variations including ERS API URL format)
  let finalUrl = apiUrl
    .replace(/\[RECIPIENT\]/gi, encodeURIComponent(mobile10))
    .replace(/\[MOBILE_NO\]/gi, encodeURIComponent(mobile10))
    .replace(/\[MOBILE\]/gi, encodeURIComponent(mobile10))
    .replace(/\[PHONE\]/gi, encodeURIComponent(mobile10))
    .replace(/\[MOBILE_WITH_CC\]/gi, encodeURIComponent(mobileWithCc))
    .replace(/\[MOBILE_91\]/gi, encodeURIComponent(mobileWithCc))
    .replace(/\[MESSAGE\]/gi, encodeURIComponent(smsMessage))
    .replace(/\[CONTENT\]/gi, encodeURIComponent(smsMessage))
    .replace(/\[MSG\]/gi, encodeURIComponent(smsMessage))
    .replace(/\[TEXT\]/gi, encodeURIComponent(smsMessage))
    .replace(/\[SIM_SLOT\]/gi, encodeURIComponent(simSlot))
    .replace(/\[SIM\]/gi, encodeURIComponent(simSlot));

  // If sample URL with literal placeholder was provided:
  if (!apiUrl.includes('[RECIPIENT]') && !apiUrl.includes('[MOBILE') && finalUrl.includes('recipient=9876543210')) {
    finalUrl = finalUrl.replace('recipient=9876543210', `recipient=${encodeURIComponent(mobile10)}`);
  }
  if (!apiUrl.includes('[MESSAGE]') && !apiUrl.includes('[CONTENT') && finalUrl.includes('message=Hello+World')) {
    finalUrl = finalUrl.replace('message=Hello+World', `message=${encodeURIComponent(smsMessage)}`);
  } else if (!apiUrl.includes('[MESSAGE]') && !apiUrl.includes('[CONTENT') && finalUrl.includes('message=Hello%20World')) {
    finalUrl = finalUrl.replace('message=Hello%20World', `message=${encodeURIComponent(smsMessage)}`);
  }

  let finalBody = postBody
    .replace(/\[RECIPIENT\]/gi, mobile10)
    .replace(/\[MOBILE_NO\]/gi, mobile10)
    .replace(/\[MOBILE\]/gi, mobile10)
    .replace(/\[PHONE\]/gi, mobile10)
    .replace(/\[MOBILE_WITH_CC\]/gi, mobileWithCc)
    .replace(/\[MOBILE_91\]/gi, mobileWithCc)
    .replace(/\[MESSAGE\]/gi, smsMessage)
    .replace(/\[CONTENT\]/gi, smsMessage)
    .replace(/\[MSG\]/gi, smsMessage)
    .replace(/\[TEXT\]/gi, smsMessage)
    .replace(/\[SIM_SLOT\]/gi, simSlot)
    .replace(/\[SIM\]/gi, simSlot);

  // Parse headers
  const reqHeaders = {};
  if (rawHeaders) {
    const lines = rawHeaders.split('\n');
    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        const key = line.slice(0, colonIdx).trim().toLowerCase();
        const val = line.slice(colonIdx + 1).trim();
        if (key && val) reqHeaders[key] = val;
      }
    }
  }

  const fetchOptions = {
    method: requestType,
    signal: AbortSignal.timeout(12000),
  };

  if (requestType === 'POST') {
    if (!reqHeaders['content-type']) {
      if (finalBody.trim().startsWith('{') || finalBody.trim().startsWith('[')) {
        reqHeaders['content-type'] = 'application/json';
      } else {
        reqHeaders['content-type'] = 'application/x-www-form-urlencoded';
      }
    }
    fetchOptions.body = finalBody;
  }

  if (Object.keys(reqHeaders).length > 0) {
    fetchOptions.headers = reqHeaders;
  }

  try {
    await assertSafePublicUrl(finalUrl);
    const res = await fetch(finalUrl, fetchOptions);
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (_) {}

    // Genuine delivery check: HTTP status must be 2xx AND response body must not indicate failure
    let isSuccess = typeof res.ok === 'boolean' ? res.ok : (res.status >= 200 && res.status < 300);
    let errorMsg = null;
    if (parsed) {
      if (parsed.status === false || parsed.success === false || (parsed.error && parsed.error !== false)) {
        isSuccess = false;
        errorMsg = parsed.message || parsed.error || text.slice(0, 150);
      }
    }

    if (!isSuccess) {
      if (!errorMsg) errorMsg = `SMS Gateway error (HTTP ${res.status}): ${text.slice(0, 150)}`;
      console.error(`[SMS Notification Error] Gateway failed (${res.status}) for ${mobile10}:`, errorMsg);
      return {
        sent: false,
        status: res.status,
        error: errorMsg,
        response: text.slice(0, 200),
      };
    }

    console.log(`[SMS Notification] Sent to ${mobile10} (${requestType}), Status: ${res.status}, Response: ${text.slice(0, 150)}`);
    return { sent: true, status: res.status, response: text.slice(0, 200) };
  } catch (err) {
    console.error(`[SMS Notification Error] Failed to send to ${mobile10}:`, err.message);
    return { sent: false, error: err.message };
  }
}

/**
 * Send Email Message using admin SMTP service settings
 */
async function sendEmailNotificationInternal({ db, decryptServiceConfig, toEmail, subject, text, html, eventKey, params }) {
  const email = String(toEmail || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { sent: false, error: 'Invalid recipient email.' };
  }

  const row = await db.query("SELECT config_ciphertext, is_enabled FROM admin_service_settings WHERE service_key = 'email'");
  if (!row.rowCount || !row.rows[0].is_enabled) {
    return { sent: false, disabled: true, reason: 'Email service is disabled in Admin Settings.' };
  }

  let config;
  try {
    config = decryptServiceConfig(row.rows[0].config_ciphertext);
  } catch (err) {
    console.error('[Email Notification] Config decrypt error:', err);
    return { sent: false, error: 'Failed to decrypt Email service settings.' };
  }

  const provider = String(config.provider || '').trim();
  const googleScriptUrl = String(config.googleScriptUrl || '').trim();
  const googleScriptKey = String(config.googleScriptKey || '').trim();
  const fromName = String(config.fromName || 'Exchange Portal').trim();

  let websiteSettings = null;
  if (db && typeof db.query === 'function') {
    try {
      const wsRes = await db.query('SELECT website_name, support_phone, support_email FROM website_settings WHERE id = 1');
      if (wsRes.rowCount > 0) websiteSettings = wsRes.rows[0];
    } catch (_) {}
  }

  const { formattedHtml, plainText } = formatModernEmailHtml({
    subject: subject || 'Exchange Portal Notification',
    html: html,
    text: text,
    fromName: fromName,
    eventKey: eventKey,
    params: params,
    websiteSettings: websiteSettings,
  });

  const finalHtml = formattedHtml;
  const finalText = plainText;

  // 1) Google Apps Script Webhook (HTTPS Port 443 - Bypasses all cloud SMTP port restrictions)
  if (provider === 'google_script' || googleScriptUrl) {
    if (!googleScriptUrl || !googleScriptUrl.startsWith('https://')) {
      return { sent: false, error: 'Invalid Google Script Web App URL.' };
    }
    try {
      await assertSafePublicUrl(googleScriptUrl);
      const res = await fetch(googleScriptUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'follow', // Google Apps Script returns 302 redirect
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          key: googleScriptKey,
          to: email,
          subject: subject || 'Exchange Portal Notification',
          text: finalText,
          html: finalHtml || '',
          name: fromName,
        }),
      });

      const respText = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(respText); } catch (_) {}

      if (!parsed || parsed.status !== 'success') {
        const errMsg = (parsed && (parsed.message || parsed.error)) || (respText.includes('Sorry, unable to open the file') ? 'Google Apps Script permissions error (Page not found / Unauthorized).' : respText.slice(0, 150));
        console.error(`[Google Script Email Error] Failed to send to ${email}:`, errMsg);
        return { sent: false, error: errMsg };
      }

      console.log(`[Google Script Email Notification] Sent to ${email}, Response: ${respText.slice(0, 100)}`);
      return { sent: true, provider: 'google_script' };
    } catch (err) {
      console.error(`[Google Script Email Error] Failed to send to ${email}:`, err.message);
      return { sent: false, error: err.message };
    }
  }

  // 2) Standard SMTP / Gmail SMTP
  const host = String(config.smtpHost || (provider === 'gmail' || provider === 'gmail_smtp' ? 'smtp.gmail.com' : '')).trim();
  const port = Number(config.smtpPort) || 587;
  const encryption = String(config.encryption || 'tls').trim().toLowerCase();
  const user = String(config.username || '').trim().toLowerCase();
  const pass = String(config.password || '').trim().replace(/\s+/g, '');
  const fromEmail = String(config.fromEmail || user).trim().toLowerCase();

  if (!host || !user || !pass) {
    return { sent: false, error: 'Incomplete SMTP configuration.' };
  }

  const isGmail = host.includes('gmail.com') || user.endsWith('@gmail.com');
  const isSecure = encryption === 'ssl' || port === 465;

  const createGmailOrSmtpTransport = (targetPort, secureMode) => nodemailer.createTransport({
    host: isGmail ? 'smtp.gmail.com' : host,
    port: targetPort,
    secure: secureMode,
    family: 4, // Enforce IPv4 to avoid IPv6 hanging on cloud environments
    auth: { user, pass },
    tls: {
      rejectUnauthorized: process.env.SMTP_REJECT_UNAUTHORIZED === 'false' ? false : true,
    },
    connectionTimeout: 8000,
    greetingTimeout: 6000,
    socketTimeout: 10000,
  });

  const mailPayload = {
    from: `"${fromName}" <${fromEmail}>`,
    to: email,
    subject: subject || 'Exchange Portal Notification',
    text: finalText,
    html: finalHtml || undefined,
  };

  try {
    let transporter = createGmailOrSmtpTransport(port, isSecure);
    let info;
    try {
      info = await transporter.sendMail(mailPayload);
    } catch (firstErr) {
      if (isGmail) {
        // Fallback: try alternate port (465 <-> 587) with IPv4
        const altPort = isSecure ? 587 : 465;
        const altTransporter = createGmailOrSmtpTransport(altPort, !isSecure);
        info = await altTransporter.sendMail(mailPayload);
      } else {
        throw firstErr;
      }
    }
    console.log(`[Email Notification] Sent to ${email}, MessageId: ${info.messageId}`);
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    console.error(`[Email Notification Error] Failed to send to ${email}:`, err.message);
    return { sent: false, error: err.message };
  }
}

async function resolveSentLogUser(db, recipient, platform) {
  if (!db || !recipient) return { userId: null, userName: null };
  try {
    let res;
    if (platform === 'email') {
      res = await db.query('SELECT id, name, username FROM users WHERE lower(email)=lower($1) AND deleted_at IS NULL LIMIT 1', [recipient]);
    } else {
      const mobile10 = String(recipient).replace(/\D/g, '').slice(-10);
      res = await db.query("SELECT id, name, username FROM users WHERE right(regexp_replace(COALESCE(phone_ciphertext::text,''), '\\D','','g'), 10)=$1 AND deleted_at IS NULL LIMIT 1", [mobile10]);
    }
    if (res?.rowCount && res.rows[0]) {
      return { userId: res.rows[0].id, userName: res.rows[0].name || res.rows[0].username };
    }
  } catch (_) {}
  return { userId: null, userName: null };
}

async function sendWhatsappNotification({ db, decryptServiceConfig, toNumber, message, msgType = 'System WhatsApp', userId = null, userName = null }) {
  const result = await sendWhatsappNotificationInternal({ db, decryptServiceConfig, toNumber, message });
  const rawStr = String(toNumber || '').trim();
  const isDigitsOnly = /^\d{10,15}$/.test(rawStr.replace(/[\s+\-()]/g, ''));
  const recipient = isDigitsOnly ? rawStr.replace(/\D/g, '').slice(-12) : rawStr;
  const resolvedUser = userId ? { userId, userName } : (isDigitsOnly ? await resolveSentLogUser(db, recipient, 'whatsapp') : { userId: null, userName: null });
  await logSentMessage(db, { ...resolvedUser, recipient, msgType, platform: 'whatsapp', content: String(message || ''), status: result?.sent ? 'sent' : 'failed', responsePayload: result });
  return result;
}

async function sendWhatsappMediaNotification({
  db,
  toNumber,
  mediaBuffer,
  mimeType,
  fileName,
  caption = '',
  msgType = 'Bulk WhatsApp',
  userId = null,
  userName = null,
}) {
  const result = await baileysWhatsappService.sendMediaMessage(toNumber, { mediaBuffer, mimeType, fileName, caption });
  const recipient = String(toNumber || '').trim();
  const resolvedUser = userId ? { userId, userName } : { userId: null, userName: null };
  await logSentMessage(db, {
    ...resolvedUser,
    recipient,
    msgType,
    platform: 'whatsapp',
    content: caption ? `${caption} [Media: ${fileName || 'attachment'}]` : `[Media: ${fileName || 'attachment'}]`,
    status: result?.sent ? 'sent' : 'failed',
    responsePayload: result,
  });
  return result;
}

/**
 * Attempt bulk SMTP BCC dispatch when message contains no per-user personalization.
 * Returns { sent: true, mode: 'bulk_bcc' } or { sent: false, fallbackRequired: true }.
 */
async function sendBulkEmailBatch({ db, decryptServiceConfig, bccEmails = [], subject, text, html, attachments = [] }) {
  const cleanBcc = (bccEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => e.includes('@'));
  if (!cleanBcc.length) return { sent: false, fallbackRequired: true };

  try {
    const row = await db.query("SELECT config_ciphertext, is_enabled FROM admin_service_settings WHERE service_key = 'email'");
    if (!row.rowCount || !row.rows[0].is_enabled) {
      return { sent: false, disabled: true, reason: 'Email service is disabled.' };
    }
    const config = decryptServiceConfig(row.rows[0].config_ciphertext);
    const provider = String(config.provider || '').trim();
    const googleScriptUrl = String(config.googleScriptUrl || '').trim();
    if (provider === 'google_script' || googleScriptUrl) {
      return { sent: false, fallbackRequired: true };
    }

    const host = String(config.smtpHost || (provider === 'gmail' || provider === 'gmail_smtp' ? 'smtp.gmail.com' : '')).trim();
    const port = Number(config.smtpPort) || 587;
    const encryption = String(config.encryption || 'tls').trim().toLowerCase();
    const user = String(config.username || '').trim().toLowerCase();
    const pass = String(config.password || '').trim().replace(/\s+/g, '');
    const fromName = String(config.fromName || 'Easy Recharge Solution').trim();
    const fromEmail = String(config.fromEmail || user).trim().toLowerCase();
    if (!host || !user || !pass) return { sent: false, fallbackRequired: true };

    const isGmail = host.includes('gmail.com') || user.endsWith('@gmail.com');
    const isSecure = encryption === 'ssl' || port === 465;
    const transporter = nodemailer.createTransport({
      host: isGmail ? 'smtp.gmail.com' : host,
      port,
      secure: isSecure,
      family: 4,
      auth: { user, pass },
      tls: { rejectUnauthorized: process.env.SMTP_REJECT_UNAUTHORIZED === 'false' ? false : true },
      connectionTimeout: 8000,
      greetingTimeout: 6000,
      socketTimeout: 10000,
    });

    const { formattedHtml, plainText } = formatModernEmailHtml({
      subject: subject || 'Notification',
      html,
      text,
      fromName,
    });

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: fromEmail,
      bcc: cleanBcc,
      subject: subject || 'Notification',
      text: plainText,
      html: formattedHtml || undefined,
      attachments: Array.isArray(attachments) && attachments.length ? attachments : undefined,
    });

    return { sent: true, mode: 'bulk_bcc', messageId: info?.messageId };
  } catch (err) {
    return { sent: false, fallbackRequired: true, error: err.message };
  }
}

async function sendSmsNotification({ db, decryptServiceConfig, toNumber, message, msgType = 'System SMS' }) {
  const result = await sendSmsNotificationInternal({ db, decryptServiceConfig, toNumber, message });
  const recipient = String(toNumber || '').replace(/\D/g, '').slice(-12);
  const user = await resolveSentLogUser(db, recipient, 'sms');
  await logSentMessage(db, { ...user, recipient, msgType, platform: 'sms', content: String(message || '').slice(0, 160), status: result?.sent ? 'sent' : 'failed', responsePayload: result });
  return result;
}

async function sendEmailNotification({ db, decryptServiceConfig, toEmail, subject, text, html, eventKey, params, msgType = 'System Email' }) {
  const result = await sendEmailNotificationInternal({ db, decryptServiceConfig, toEmail, subject, text, html, eventKey, params });
  const recipient = String(toEmail || '').trim().toLowerCase();
  const user = await resolveSentLogUser(db, recipient, 'email');
  await logSentMessage(db, { ...user, recipient, msgType, platform: 'email', content: String(text || html || ''), subject: subject || null, status: result?.sent ? 'sent' : 'failed', responsePayload: result });
  return result;
}

async function sendMobileAppNotification({ db, userId = null, userName = null, recipient = '', title = '', message = '', eventKey = '', msgType = 'Mobile Notification' }) {
  try {
    if (db && typeof db.query === 'function') {
      await db.query(`
        CREATE TABLE IF NOT EXISTS mobile_app_notifications (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          event_key TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL DEFAULT '',
          is_read BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `).catch(() => {});
      await db.query(
        `INSERT INTO mobile_app_notifications (user_id, event_key, title, message)
         VALUES ($1, $2, $3, $4)`,
        [userId || null, String(eventKey || ''), String(title || ''), String(message || '')],
      ).catch(() => {});
    }
    const result = { sent: true, platform: 'mobile_app', title, message };
    await logSentMessage(db, {
      userId,
      userName,
      recipient: String(recipient || userName || userId || 'mobile_app'),
      msgType,
      platform: 'mobile_app',
      subject: title || null,
      content: String(message || ''),
      status: 'sent',
      responsePayload: result,
    });
    return result;
  } catch (err) {
    return { sent: false, error: err.message };
  }
}

const EVENT_KEY_PORTAL_ALIASES = {
  api_low_balance_user: 'low_balance_notification',
  login_info_user: 'login_notification',
  add_wallet_request_user: 'payment_request_added',
};

/**
 * High-level notification dispatcher based on event_key and configured templates
 */
async function sendNotificationEvent({
  db,
  decryptServiceConfig,
  eventKey,
  params = {},
  recipientMobile,
  recipientEmail,
  adminMobile,
  adminEmail,
  decryptMobile,
  userId,
  userName,
  channels = null,
}) {
  try {
    const portalLookupKey = EVENT_KEY_PORTAL_ALIASES[eventKey] || eventKey;
    const portalRes = await db.query(
      `SELECT event_key, title, recipient_type,
              whatsapp_enabled, email_enabled, sms_enabled, mobile_enabled,
              whatsapp_template, email_subject, email_template, sms_template,
              mobile_title, mobile_template
       FROM admin_notification_events
       WHERE event_key = ANY($1::text[]) AND is_active = true
       ORDER BY (event_key = $2) DESC
       LIMIT 1`,
      [[portalLookupKey, eventKey], portalLookupKey],
    ).catch(() => ({ rowCount: 0, rows: [] }));

    let t = null;
    if (portalRes.rowCount > 0) {
      t = portalRes.rows[0];
    } else {
      const res = await db.query(
        `SELECT event_key, title, recipient_type, whatsapp_enabled, email_enabled, sms_enabled,
                whatsapp_template, email_subject, email_template, sms_template
         FROM admin_notification_templates
         WHERE event_key = $1`,
        [eventKey]
      ).catch(() => ({ rowCount: 0, rows: [] }));

      if (res.rowCount > 0) {
        t = res.rows[0];
      } else {
        const def = DEFAULT_NOTIFICATION_TEMPLATES.find((x) => x.event_key === eventKey);
        if (def) {
          t = { ...def };
        }
      }
    }

    if (!t) {
      return { ok: false, error: `Notification template not found for event: ${eventKey}` };
    }

    let brandName = 'Easy Recharge Solution';
    try {
      const wsRes = await db.query('SELECT website_name FROM website_settings WHERE id = 1 LIMIT 1');
      if (wsRes.rowCount > 0 && wsRes.rows[0].website_name) {
        brandName = String(wsRes.rows[0].website_name).trim();
      }
    } catch (_) {}

    let effectiveAdminMobile = adminMobile;
    let effectiveAdminEmail = adminEmail;
    if (t.recipient_type === 'admin' && (!effectiveAdminMobile || !effectiveAdminEmail) && db) {
      try {
        const adminRes = await db.query(
          "SELECT email, phone_ciphertext FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id ASC LIMIT 1"
        );
        if (adminRes.rowCount > 0) {
          if (!effectiveAdminEmail && adminRes.rows[0].email) {
            effectiveAdminEmail = adminRes.rows[0].email;
          }
          if (!effectiveAdminMobile && adminRes.rows[0].phone_ciphertext && typeof decryptMobile === 'function') {
            try { effectiveAdminMobile = decryptMobile(adminRes.rows[0].phone_ciphertext); } catch (_) {}
          }
        }
      } catch (_) {}
    }

    const mergedParams = {
      app_name: brandName,
      ...params,
    };

    const results = { ok: true, eventKey, whatsapp: null, email: null, sms: null, mobile: null };
    const effectiveUserId = userId || params.userId;
    const effectiveUserName = userName || params.userName || params.name;

    const allowWhatsapp = channels && typeof channels.whatsapp === 'boolean' ? channels.whatsapp : Boolean(t.whatsapp_enabled);
    const allowEmail = channels && typeof channels.email === 'boolean' ? channels.email : Boolean(t.email_enabled);
    const allowSms = channels && typeof channels.sms === 'boolean' ? channels.sms : Boolean(t.sms_enabled);
    const allowMobile = channels && typeof channels.mobile === 'boolean' ? channels.mobile : Boolean(t.mobile_enabled);

    // 1) Send WhatsApp if enabled (Group -> WhatsApp Number -> Registered Mobile priority for users)
    if (allowWhatsapp) {
      let targetWa = t.recipient_type === 'admin' ? (effectiveAdminMobile || recipientMobile) : recipientMobile;
      if (t.recipient_type !== 'admin' && effectiveUserId) {
        const resolvedDest = await resolveUserWhatsappDestination({
          db,
          userId: effectiveUserId,
          decryptMobile,
          fallbackMobile: recipientMobile,
        });
        if (resolvedDest.target) {
          targetWa = resolvedDest.target;
        }
      }
      if (targetWa) {
        const message = renderTemplate(t.whatsapp_template, mergedParams);
        results.whatsapp = await sendWhatsappNotification({
          db,
          decryptServiceConfig,
          toNumber: targetWa,
          message,
          msgType: t.title || eventKey,
          userId: effectiveUserId,
          userName: effectiveUserName,
        });
      } else {
        results.whatsapp = { sent: false, error: 'No recipient WhatsApp/mobile provided' };
      }
    } else {
      results.whatsapp = { sent: false, disabled: true };
    }

    // 2) Send Email if enabled
    if (allowEmail) {
      const targetEmail = t.recipient_type === 'admin' ? (effectiveAdminEmail || recipientEmail) : recipientEmail;
      if (targetEmail) {
        const subject = renderTemplate(t.email_subject, mergedParams);
        const body = renderTemplate(t.email_template, mergedParams);
        const hasHtml = body.includes('<') && body.includes('>');
        let textContent = body;
        if (hasHtml) {
          textContent = body.replace(/<div[^>]*>[\s\S]*?<\/div>/gi, '').replace(/<[^>]+>/g, '').trim();
          if (!textContent) textContent = body.replace(/<[^>]+>/g, '').trim();
        }
        const htmlContent = hasHtml ? body : undefined;
        results.email = await sendEmailNotification({
          db,
          decryptServiceConfig,
          toEmail: targetEmail,
          subject,
          text: textContent,
          html: htmlContent,
          eventKey,
          params: mergedParams,
          msgType: t.title || eventKey,
        });
      } else {
        results.email = { sent: false, error: 'No recipient email address provided' };
      }
    } else {
      results.email = { sent: false, disabled: true };
    }

    // 3) Send SMS if enabled (strictly max 160 characters)
    if (allowSms) {
      const targetMobile = t.recipient_type === 'admin' ? (effectiveAdminMobile || recipientMobile) : recipientMobile;
      if (targetMobile) {
        const rawSms = renderTemplate(t.sms_template || '', mergedParams);
        const smsMessage = rawSms.slice(0, 160);
        results.sms = await sendSmsNotification({
          db,
          decryptServiceConfig,
          toNumber: targetMobile,
          message: smsMessage,
          msgType: t.title || eventKey,
        });
      } else {
        results.sms = { sent: false, error: 'No recipient mobile number provided' };
      }
    } else {
      results.sms = { sent: false, disabled: true };
    }

    // 4) Send Mobile App Notification if enabled
    if (allowMobile) {
      const mobileTitle = renderTemplate(t.mobile_title || t.title || '', mergedParams);
      const mobileMsg = renderTemplate(t.mobile_template || '', mergedParams);
      results.mobile = await sendMobileAppNotification({
        db,
        userId: effectiveUserId,
        userName: effectiveUserName,
        recipient: recipientMobile || recipientEmail || effectiveUserName || effectiveUserId,
        title: mobileTitle,
        message: mobileMsg,
        eventKey,
        msgType: t.title || eventKey,
      });
    } else {
      results.mobile = { sent: false, disabled: true };
    }

    return results;
  } catch (err) {
    console.error(`[Notification Event Error] ${eventKey}:`, err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * Personalizes bulk message templates by replacing [NAME] and other placeholders with the user's name/firm name.
 * Handles case-insensitivity, optional spaces, and variations like [name], [USERNAME], [FIRM_NAME], {{name}}, etc.
 * @param {string} template - The raw message or subject template.
 * @param {object} user - User record containing name, username, etc.
 * @returns {string} - Formatted personalized string.
 */
function formatBulkPersonalizedText(template, user = {}) {
  if (!template) return '';

  const firmName = String((user?.business_name && String(user.business_name).trim()) || (user?.name && String(user.name).trim()) || (user?.username && String(user.username).trim()) || 'User').trim();
  const personName = String((user?.name && String(user.name).trim()) || firmName).trim();
  const userName = String((user?.username && String(user.username).trim()) || firmName).trim();
  const userEmail = String(user?.email || '').trim();
  const userMobile = String(user?.mobile || user?.username || '').trim();
  const userWhatsapp = String(user?.whatsapp_number || userMobile || '').trim();
  const userBalance = user?.balance != null ? String(user.balance) : '0.00';
  const userType = String(user?.user_type || 'API').trim();
  const todayStr = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

  let text = String(template);

  text = text.replace(/\[\s*(?:NAME|FIRM_NAME)\s*\]/gi, firmName);
  text = text.replace(/\[\s*(?:PERSON_NAME|USER_NAME)\s*\]/gi, personName);
  text = text.replace(/\[\s*(?:USERNAME|USER_ID|USER)\s*\]/gi, userName);
  text = text.replace(/\[\s*EMAIL\s*\]/gi, userEmail);
  text = text.replace(/\[\s*MOBILE\s*\]/gi, userMobile);
  text = text.replace(/\[\s*WHATSAPP\s*\]/gi, userWhatsapp);
  text = text.replace(/\[\s*BALANCE\s*\]/gi, userBalance);
  text = text.replace(/\[\s*USER_TYPE\s*\]/gi, userType);
  text = text.replace(/\[\s*DATE\s*\]/gi, todayStr);

  text = text.replace(/\{\{\s*(?:name|firm_name)\s*\}\}/gi, firmName);
  text = text.replace(/\{\{\s*(?:person_name|user_name|user)\s*\}\}/gi, personName);
  text = text.replace(/\{\{\s*(?:username|user_id)\s*\}\}/gi, userName);
  text = text.replace(/\{\{\s*email\s*\}\}/gi, userEmail);
  text = text.replace(/\{\{\s*mobile\s*\}\}/gi, userMobile);
  text = text.replace(/\{\{\s*whatsapp\s*\}\}/gi, userWhatsapp);
  text = text.replace(/\{\{\s*balance\s*\}\}/gi, userBalance);
  text = text.replace(/\{\{\s*user_type\s*\}\}/gi, userType);
  text = text.replace(/\{\{\s*date\s*\}\}/gi, todayStr);

  return text;
}

async function sendDailyMorningNotifications({
  db,
  decryptServiceConfig,
  decryptMobile,
  getGeneralSettings,
  force = false,
  now = new Date(),
} = {}) {
  if (!db) return { sentUsers: 0, skipped: true };

  let configuredTime = '08:00';
  try {
    let gs = null;
    if (typeof getGeneralSettings === 'function') {
      gs = await getGeneralSettings();
    } else if (typeof decryptServiceConfig === 'function') {
      const gsRes = await db.query(
        "SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'general' LIMIT 1",
      ).catch(() => ({ rowCount: 0, rows: [] }));
      if (gsRes.rowCount > 0 && gsRes.rows[0].config_ciphertext) {
        gs = decryptServiceConfig(gsRes.rows[0].config_ciphertext);
      }
    }
    const candidate = String(gs?.goodMorningMsgTime || '').trim();
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(candidate)) {
      configuredTime = candidate;
    }
  } catch (_) {}

  const istParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const byType = Object.fromEntries(istParts.map((p) => [p.type, p.value]));
  const todayIst = `${byType.year}-${byType.month}-${byType.day}`;
  const currentHm = `${String(byType.hour || '00').padStart(2, '0')}:${String(byType.minute || '00').padStart(2, '0')}`;
  const claimKey = `${todayIst}@${configuredTime}`;

  if (!force && currentHm !== configuredTime) {
    return {
      sentUsers: 0,
      skipped: true,
      reason: `Scheduled at ${configuredTime} IST (current ${currentHm} IST)`,
      scheduledTime: configuredTime,
    };
  }

  const evRes = await db.query(
    `SELECT event_key, sms_enabled, email_enabled, whatsapp_enabled, mobile_enabled, last_daily_sent_date
     FROM admin_notification_events
     WHERE event_key = 'daily_morning_message' AND is_active = true
     LIMIT 1`,
  ).catch(() => ({ rowCount: 0, rows: [] }));

  if (!evRes.rowCount) return { sentUsers: 0, skipped: true, reason: 'Not configured' };
  const ev = evRes.rows[0];
  if (!ev.sms_enabled && !ev.email_enabled && !ev.whatsapp_enabled && !ev.mobile_enabled) {
    return { sentUsers: 0, skipped: true, reason: 'All channels disabled' };
  }
  if (!force && (ev.last_daily_sent_date === claimKey || ev.last_daily_sent_date === todayIst)) {
    return { sentUsers: 0, skipped: true, reason: 'Already sent today' };
  }

  const claimRes = await db.query(
    `UPDATE admin_notification_events
     SET last_daily_sent_date = $1, updated_at = now()
     WHERE event_key = 'daily_morning_message'
       AND ($2::boolean = true OR COALESCE(last_daily_sent_date, '') <> $1)
     RETURNING event_key`,
    [claimKey, Boolean(force)],
  ).catch(() => ({ rowCount: 0 }));

  if (!claimRes.rowCount) {
    return { sentUsers: 0, skipped: true, reason: 'Already claimed today' };
  }

  const usersRes = await db.query(
    `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
            u.email, u.phone_ciphertext, COALESCE(w.balance_minor, 0) AS balance_minor
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
     WHERE u.role = 'user' AND u.status = 'active' AND u.deleted_at IS NULL
     ORDER BY u.created_at ASC
     LIMIT 2000`,
  ).catch(() => ({ rows: [] }));

  let sentUsers = 0;
  for (const u of usersRes.rows || []) {
    let mobile = '';
    if (u.phone_ciphertext && typeof decryptMobile === 'function') {
      try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
    }
    const balStr = (Number(u.balance_minor || 0) / 100).toFixed(2);
    await sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'daily_morning_message',
      userId: u.id,
      userName: u.name || u.username,
      recipientMobile: mobile || undefined,
      recipientEmail: u.email || undefined,
      params: {
        name: u.name || u.username,
        firm_name: u.business_name || u.name || u.username,
        username: u.username,
        wallet_balance: balStr,
        date: todayIst,
      },
    }).catch(() => {});
    sentUsers += 1;
  }

  return { sentUsers, skipped: false, date: todayIst };
}

module.exports = {
  sendWhatsappNotification,
  sendWhatsappMediaNotification,
  resolveUserWhatsappDestination,
  sendSmsNotification,
  sendEmailNotification,
  sendBulkEmailBatch,
  DEFAULT_NOTIFICATION_TEMPLATES,
  renderTemplate,
  seedNotificationTemplates,
  sendNotificationEvent,
  logSentMessage,
  formatBulkPersonalizedText,
  sendDailyMorningNotifications,
};
