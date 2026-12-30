'use strict';

/**
 * Consumer ("USER") WhatsApp OTP signup and authentication module.
 * Public signups through Website or Mobile App strictly create category "USER"
 * (`role = 'user'`, `user_type = 'USER'`), keeping Admin and API Users isolated.
 */

const {
  attachReferralOnNewUserSignup,
  evaluateAndCreditReferralReward,
} = require('./b2c-referral-service');

function createUserOtpAuth({
  db,
  normalizeIndianMobile,
  lookupMobile,
  encryptMobile,
  otpDigest,
  constantTimeEqual,
  allowRate,
  clientAddress,
  checkSameOrigin,
  readJson,
  sendJson,
  httpError,
  argon2,
  crypto,
  SESSION_DURATION_SECONDS,
  sessionCookie,
  sendNotificationEvent,
  sendWhatsappNotification,
  decryptServiceConfig,
  baileysWhatsappService,
  getClientIp,
  parseUserAgent,
  resolveLocationAsync,
}) {
  const OTP_PURPOSE = 'user_portal_otp';
  const RESEND_COOLDOWN_SECONDS = 30;
  const OTP_EXPIRY_MINUTES = 5;

  async function ensureUserTypeColumn(executor = db) {
    await executor.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type TEXT DEFAULT 'API';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'P2P';
    `);
  }

  /**
   * Send a 6-digit WhatsApp OTP to a 10-digit Indian mobile number for USER signup/login.
   */
  async function sendUserWhatsappOtp(request, response) {
    checkSameOrigin(request);
    const address = clientAddress(request);
    if (!(await allowRate(`user-otp-ip:${address}`, 25, 15 * 60_000))) {
      throw httpError('Too many OTP requests from this network. Please wait a few minutes.', 429);
    }

    const input = await readJson(request);
    const mobile = normalizeIndianMobile(input.mobile || input.whatsapp);
    const phoneHash = lookupMobile(mobile);
    const userId = mobile.slice(-10);

    if (!(await allowRate(`user-otp-phone:${phoneHash}`, 6, 60 * 60_000))) {
      throw httpError('Too many OTP requests for this mobile number. Please try again later.', 429);
    }

    await ensureUserTypeColumn();

    const existingRes = await db.query(
      `SELECT id, role, COALESCE(user_type, 'API') AS user_type, status, deleted_at, name
       FROM users
       WHERE phone_lookup_hash = $1 OR lower(username) = lower($2)
       LIMIT 1`,
      [phoneHash, userId],
    );

    const existing = existingRes.rows[0] || null;
    if (existing) {
      if (existing.deleted_at !== null || existing.status !== 'active') {
        throw httpError('This account is inactive or blocked. Please contact support.', 403);
      }
      if (existing.role === 'admin' || String(existing.user_type || '').toUpperCase() !== 'USER') {
        throw httpError(
          'This mobile number is registered as an Admin or API User account. Please use Portal Login.',
          403,
        );
      }
    }

    const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const saved = await db.query(
      `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
       VALUES ($1, $2, $3, now() + ($4 || ' minutes')::interval, 0, now(), NULL)
       ON CONFLICT (phone_lookup_hash) DO UPDATE SET
         otp_hash = EXCLUDED.otp_hash,
         purpose = EXCLUDED.purpose,
         expires_at = EXCLUDED.expires_at,
         attempts = 0,
         sent_at = now(),
         consumed_at = NULL
       WHERE otp_challenges.sent_at < now() - ($5 || ' seconds')::interval
          OR otp_challenges.consumed_at IS NOT NULL
       RETURNING phone_lookup_hash`,
      [
        phoneHash,
        otpDigest(phoneHash, otp, OTP_PURPOSE),
        OTP_PURPOSE,
        String(OTP_EXPIRY_MINUTES),
        String(RESEND_COOLDOWN_SECONDS),
      ],
    );

    if (!saved.rowCount) {
      throw httpError(`Please wait ${RESEND_COOLDOWN_SECONDS} seconds before requesting another OTP.`, 429);
    }

    let waSent = false;
    let waError = null;
    const recipientName = existing?.name || `User ${userId}`;

    if (typeof sendNotificationEvent === 'function') {
      try {
        const notifRes = await sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'signup_otp',
          params: {
            name: recipientName,
            otp,
            expiry_minutes: OTP_EXPIRY_MINUTES,
          },
          recipientMobile: mobile,
          channels: { whatsapp: true, email: false, sms: false, mobile: false },
        });
        waSent = Boolean(notifRes?.whatsapp?.sent);
        if (!waSent && notifRes?.whatsapp?.error) {
          waError = notifRes.whatsapp.error;
        }
      } catch (err) {
        waError = err.message;
      }
    }

    if (!waSent && typeof sendWhatsappNotification === 'function') {
      const waMsg =
        `Your Easy Recharge OTP is *${otp}*.\n\n` +
        `Valid for ${OTP_EXPIRY_MINUTES} minutes. Do not share this OTP with anyone.`;
      const fallbackRes = await sendWhatsappNotification({
        db,
        decryptServiceConfig,
        toNumber: mobile,
        message: waMsg,
      }).catch((fErr) => ({ sent: false, error: fErr.message }));
      waSent = Boolean(fallbackRes?.sent);
      if (!waSent && fallbackRes?.error) {
        waError = fallbackRes.error;
      }
    }

    if (!waSent) {
      // Clear cooldown row if WhatsApp dispatch failed so the user can retry immediately.
      await db.query('DELETE FROM otp_challenges WHERE phone_lookup_hash = $1 AND purpose = $2', [phoneHash, OTP_PURPOSE]).catch(() => {});
      const waStatus = baileysWhatsappService && typeof baileysWhatsappService.getStatus === 'function'
        ? baileysWhatsappService.getStatus()
        : { isConnected: false };
      const reason = !waStatus.isConnected
        ? 'WhatsApp service is currently disconnected. Please connect WhatsApp in Admin Settings and try again.'
        : (waError || 'Unable to deliver WhatsApp OTP. Please check your WhatsApp number and try again.');
      throw httpError(reason, 503);
    }

    sendJson(response, 200, {
      ok: true,
      message: `OTP sent to +91 ${userId} on WhatsApp.`,
      mobile: userId,
      isExistingUser: Boolean(existing),
      cooldownSeconds: RESEND_COOLDOWN_SECONDS,
      expiresInSeconds: OTP_EXPIRY_MINUTES * 60,
    });
  }

  /**
   * Verify 6-digit WhatsApp OTP, auto-create category "USER" account if new,
   * start authenticated session, and return redirect target (/recharge).
   */
  async function verifyUserWhatsappOtp(request, response) {
    checkSameOrigin(request);
    const input = await readJson(request);
    const mobile = normalizeIndianMobile(input.mobile || input.whatsapp);
    const phoneHash = lookupMobile(mobile);
    const userId = mobile.slice(-10);
    const otp = String(input.otp || '').trim();
    const portal = String(input.portal || 'web').trim().toLowerCase();
    const referralCodeInput = String(input.referralCode || input.referral_code || input.ref || '').trim();
    const rawService = String(input.service || 'mobile').trim().toLowerCase();
    const allowedServices = new Set([
      'mobile', 'dth', 'electricity', 'broadband', 'gas', 'water',
      'postpaid', 'fastag', 'cable', 'landline', 'loan', 'vouchers',
    ]);
    const serviceSlug = allowedServices.has(rawService) ? rawService : 'mobile';

    if (!/^\d{6}$/.test(otp)) {
      throw httpError('Please enter a valid 6-digit WhatsApp OTP.', 400);
    }

    const address = clientAddress(request);
    if (!(await allowRate(`user-otp-verify:${address}:${phoneHash}`, 15, 15 * 60_000))) {
      throw httpError('Too many verification attempts. Please try again after 15 minutes.', 429);
    }

    await ensureUserTypeColumn();

    const client = await db.connect();
    let userRecord;
    let isNewUser = false;
    let referralAttached = { ownCode: '', referrerId: null, referralRecordId: null };
    let sessionToken;
    let tokenHash;

    try {
      await client.query('BEGIN');

      const challengeRes = await client.query(
        `SELECT otp_hash, purpose, expires_at, attempts, consumed_at
         FROM otp_challenges
         WHERE phone_lookup_hash = $1
         FOR UPDATE`,
        [phoneHash],
      );
      const challenge = challengeRes.rows[0];
      if (!challenge || challenge.purpose !== OTP_PURPOSE || challenge.consumed_at || new Date(challenge.expires_at) <= new Date()) {
        throw httpError('OTP has expired or was not requested. Please request a new OTP.', 400);
      }
      if (challenge.attempts >= 5) {
        throw httpError('Maximum OTP attempts exceeded. Please request a new OTP.', 429);
      }

      if (!constantTimeEqual(challenge.otp_hash, otpDigest(phoneHash, otp, OTP_PURPOSE))) {
        await client.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [phoneHash]);
        await client.query('COMMIT');
        throw httpError('Invalid WhatsApp OTP entered.', 400);
      }

      const existingRes = await client.query(
        `SELECT id, username, name, role, COALESCE(user_type, 'API') AS user_type, status, deleted_at
         FROM users
         WHERE phone_lookup_hash = $1 OR lower(username) = lower($2)
         FOR UPDATE`,
        [phoneHash, userId],
      );

      const existing = existingRes.rows[0] || null;
      if (existing) {
        if (existing.deleted_at !== null || existing.status !== 'active') {
          throw httpError('This account is inactive or blocked. Please contact support.', 403);
        }
        if (existing.role === 'admin' || String(existing.user_type || '').toUpperCase() !== 'USER') {
          throw httpError(
            'This mobile number is registered as an Admin or API User account. Please use Portal Login.',
            403,
          );
        }
        userRecord = existing;
      } else {
        isNewUser = true;
        const randomSecret = crypto.randomBytes(24).toString('base64url');
        const passwordHash = await argon2.hash(randomSecret, {
          type: argon2.argon2id,
          memoryCost: 19_456,
          timeCost: 2,
          parallelism: 1,
        });
        const displayName = `User ${userId}`;

        const inserted = await client.query(
          `INSERT INTO users (
             username, name, business_name, email, phone_ciphertext, phone_lookup_hash,
             password_hash, role, user_type, account_type, status
           ) VALUES (
             $1, $2, NULL, NULL, $3, $4,
             $5, 'user', 'USER', 'P2P', 'active'
           ) RETURNING id, username, name, role, user_type, status`,
          [userId, displayName, encryptMobile(mobile), phoneHash, passwordHash],
        );
        userRecord = inserted.rows[0];
        await client.query(
          "INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR') ON CONFLICT (user_id, currency) DO NOTHING",
          [userRecord.id],
        );
        referralAttached = await attachReferralOnNewUserSignup({
          client,
          refereeUserId: userRecord.id,
          referralCode: referralCodeInput,
        }).catch(() => ({ ownCode: '', referrerId: null, referralRecordId: null }));
      }

      await client.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [phoneHash]);

      sessionToken = crypto.randomBytes(32).toString('base64url');
      tokenHash = crypto.createHash('sha256').update(sessionToken).digest();
      await client.query(
        `INSERT INTO user_sessions (user_id, token_hash, expires_at, last_activity_at, last_seen_at)
         VALUES ($1, $2, now() + interval '12 hours', now(), now())`,
        [userRecord.id, tokenHash],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    if (isNewUser && referralAttached && referralAttached.referralRecordId) {
      await evaluateAndCreditReferralReward({
        db,
        refereeUserId: userRecord.id,
        eventType: 'signup',
        serviceCategory: 'signup',
        amountMinor: 0n,
      }).catch(() => {});
    }

    // Best-effort audit login entry outside transaction
    try {
      const clientIp = typeof getClientIp === 'function' ? (getClientIp(request) || address) : address;
      const uaStr = String(request.headers['user-agent'] || '').slice(0, 500);
      const parsed = typeof parseUserAgent === 'function' ? parseUserAgent(uaStr) : {};
      const loc = typeof resolveLocationAsync === 'function'
        ? await resolveLocationAsync(clientIp, request.headers).catch(() => 'Unknown')
        : 'Unknown';
      await db.query(
        `INSERT INTO user_login_logs (
          user_id, username, name, role, ip_address, user_agent,
          device_type, device_name, os_name, browser_name, browser_version,
          location, status, session_token_hash, login_at, details
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'success', $13, now(), $14::jsonb)`,
        [
          userRecord.id,
          userRecord.username,
          userRecord.name,
          'user',
          clientIp,
          uaStr,
          parsed.deviceType || 'Unknown',
          parsed.deviceName || 'Unknown',
          parsed.osName || 'Unknown',
          parsed.browserName || 'Unknown',
          parsed.browserVersion || '',
          loc,
          tokenHash,
          JSON.stringify({ category: 'USER', via: 'whatsapp_otp', portal, isNewUser }),
        ],
      ).catch(() => {});
    } catch (_) {}

    const redirectTarget = portal === 'mobile'
      ? '/recharge'
      : `/?service=${encodeURIComponent(serviceSlug)}`;

    const payload = {
      ok: true,
      isNewUser,
      message: isNewUser ? 'Account created! Enabling Recharge service...' : 'Verified! Opening Recharge service...',
      redirect: redirectTarget,
      service: serviceSlug,
      user: {
        id: userRecord.id,
        userId: userRecord.username,
        name: userRecord.name,
        role: 'user',
        userType: 'USER',
      },
    };
    if (portal === 'mobile') {
      payload.token = sessionToken;
    }

    sendJson(response, isNewUser ? 201 : 200, payload, {
      'set-cookie': sessionCookie(sessionToken, SESSION_DURATION_SECONDS),
    });
  }

  return {
    sendUserWhatsappOtp,
    verifyUserWhatsappOtp,
  };
}

module.exports = {
  createUserOtpAuth,
};
