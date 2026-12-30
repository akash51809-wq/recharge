'use strict';

const crypto = require('crypto');

const REFERRAL_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function formatMinor(minorVal) {
  const minor = BigInt(minorVal || 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function generateRandomReferralCode() {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += REFERRAL_ALPHABET[bytes[i] % REFERRAL_ALPHABET.length];
  }
  return `ERS${suffix}`;
}

async function generateUniqueReferralCode(dbOrClient) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const candidate = generateRandomReferralCode();
    const res = await dbOrClient.query(
      'SELECT id FROM users WHERE upper(referral_code) = upper($1) LIMIT 1',
      [candidate],
    );
    if (!res.rowCount) return candidate;
  }
  return `ERS${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

async function ensureB2cReferralSchema(db) {
  if (!db || typeof db.query !== 'function') return;
  await db.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_unique ON users (upper(referral_code)) WHERE referral_code IS NOT NULL;

    CREATE TABLE IF NOT EXISTS b2c_referral_settings (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      is_enabled BOOLEAN NOT NULL DEFAULT true,
      referrer_bonus_minor BIGINT NOT NULL DEFAULT 0 CHECK (referrer_bonus_minor >= 0),
      referee_bonus_minor BIGINT NOT NULL DEFAULT 0 CHECK (referee_bonus_minor >= 0),
      trigger_mode TEXT NOT NULL DEFAULT 'on_signup' CHECK (trigger_mode IN ('on_signup', 'on_first_load', 'on_min_txn')),
      min_first_load_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_first_load_minor >= 0),
      txn_check_mode TEXT NOT NULL DEFAULT 'cumulative' CHECK (txn_check_mode IN ('single', 'cumulative')),
      enable_recharge BOOLEAN NOT NULL DEFAULT true,
      min_recharge_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_recharge_minor >= 0),
      enable_bill_payment BOOLEAN NOT NULL DEFAULT true,
      min_bill_payment_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_bill_payment_minor >= 0),
      enable_shopping BOOLEAN NOT NULL DEFAULT true,
      min_shopping_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_shopping_minor >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO b2c_referral_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

    CREATE TABLE IF NOT EXISTS b2c_referrals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      referrer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      referee_user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      referral_code_used TEXT NOT NULL,
      trigger_mode_snapshot TEXT NOT NULL DEFAULT 'on_signup',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'credited', 'cancelled')),
      qualifying_event TEXT DEFAULT '',
      qualifying_service TEXT DEFAULT '',
      qualifying_amount_minor BIGINT NOT NULL DEFAULT 0,
      referrer_bonus_minor BIGINT NOT NULL DEFAULT 0,
      referee_bonus_minor BIGINT NOT NULL DEFAULT 0,
      progress_totals JSONB NOT NULL DEFAULT '{"recharge":0,"bill_payment":0,"shopping":0}'::jsonb,
      credited_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS b2c_referrals_referrer_idx ON b2c_referrals (referrer_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS b2c_referrals_status_idx ON b2c_referrals (status, created_at DESC);
  `).catch(() => {});

  // Backfill unique system referral codes for any existing USER accounts missing one
  try {
    const missingRes = await db.query(
      "SELECT id FROM users WHERE role = 'user' AND COALESCE(user_type, 'API') = 'USER' AND referral_code IS NULL AND deleted_at IS NULL LIMIT 500",
    );
    for (const row of missingRes.rows || []) {
      const code = await generateUniqueReferralCode(db);
      await db.query('UPDATE users SET referral_code = $1 WHERE id = $2 AND referral_code IS NULL', [code, row.id]).catch(() => {});
    }
  } catch (_) {}
}

async function getB2cReferralSettings(db) {
  await ensureB2cReferralSchema(db);
  const res = await db.query('SELECT * FROM b2c_referral_settings WHERE id = 1 LIMIT 1').catch(() => ({ rows: [] }));
  const r = res.rows[0] || {};
  return {
    isEnabled: r.is_enabled !== false,
    referrerBonusMinor: BigInt(r.referrer_bonus_minor || 0),
    refereeBonusMinor: BigInt(r.referee_bonus_minor || 0),
    triggerMode: ['on_signup', 'on_first_load', 'on_min_txn'].includes(r.trigger_mode) ? r.trigger_mode : 'on_signup',
    minFirstLoadMinor: BigInt(r.min_first_load_minor || 0),
    txnCheckMode: r.txn_check_mode === 'single' ? 'single' : 'cumulative',
    enableRecharge: r.enable_recharge !== false,
    minRechargeMinor: BigInt(r.min_recharge_minor || 0),
    enableBillPayment: r.enable_bill_payment !== false,
    minBillPaymentMinor: BigInt(r.min_bill_payment_minor || 0),
    enableShopping: r.enable_shopping !== false,
    minShoppingMinor: BigInt(r.min_shopping_minor || 0),
  };
}

function classifyB2cReferralService(serviceSlugOrType) {
  const s = String(serviceSlugOrType || '').trim().toLowerCase();
  if (!s) return 'recharge';
  if (s.includes('shop') || s.includes('ecom') || s.includes('order')) return 'shopping';
  if (
    s === 'mobile' || s === 'postpaid' || s === 'dth'
    || s.includes('mobile') || s.includes('prepaid') || s.includes('dth')
  ) {
    return 'recharge';
  }
  return 'bill_payment';
}

/**
 * Inside OTP signup transaction:
 * 1. Assigns a unique system-generated referral_code to the new USER.
 * 2. If referralCode matches an active user, links referred_by_user_id and creates pending b2c_referrals row.
 */
async function attachReferralOnNewUserSignup({ client, refereeUserId, referralCode = '' }) {
  const ownCode = await generateUniqueReferralCode(client);
  let referrerId = null;
  const cleanRef = String(referralCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (cleanRef && cleanRef.length >= 4 && cleanRef.length <= 24) {
    const refRes = await client.query(
      "SELECT id FROM users WHERE upper(referral_code) = $1 AND deleted_at IS NULL AND status = 'active' LIMIT 1",
      [cleanRef],
    );
    if (refRes.rowCount > 0 && refRes.rows[0].id !== refereeUserId) {
      referrerId = refRes.rows[0].id;
    }
  }

  await client.query(
    'UPDATE users SET referral_code = COALESCE(referral_code, $1), referred_by_user_id = COALESCE(referred_by_user_id, $2) WHERE id = $3',
    [ownCode, referrerId, refereeUserId],
  );

  let referralRecordId = null;
  if (referrerId) {
    const setRes = await client.query('SELECT is_enabled, trigger_mode FROM b2c_referral_settings WHERE id = 1 LIMIT 1').catch(() => ({ rows: [] }));
    const cfg = setRes.rows[0] || { is_enabled: true, trigger_mode: 'on_signup' };
    if (cfg.is_enabled !== false) {
      const ins = await client.query(
        `INSERT INTO b2c_referrals (
           referrer_user_id, referee_user_id, referral_code_used, trigger_mode_snapshot, status
         ) VALUES ($1, $2, $3, $4, 'pending')
         ON CONFLICT (referee_user_id) DO NOTHING
         RETURNING id`,
        [referrerId, refereeUserId, cleanRef, cfg.trigger_mode || 'on_signup'],
      );
      referralRecordId = ins.rows[0]?.id || null;
    }
  }

  return { ownCode, referrerId, referralRecordId };
}

/**
 * Evaluate and credit referral bonus atomically when a trigger event fires:
 * - eventType: 'signup' | 'wallet_load' | 'transaction'
 * - serviceCategory: 'recharge' | 'bill_payment' | 'shopping'
 */
async function evaluateAndCreditReferralReward({
  db,
  refereeUserId,
  eventType = 'transaction',
  serviceCategory = 'recharge',
  amountMinor = 0n,
}) {
  if (!db || !refereeUserId) return { credited: false };
  await ensureB2cReferralSchema(db);

  const amtMinor = BigInt(amountMinor || 0);
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const refLock = await client.query(
      "SELECT * FROM b2c_referrals WHERE referee_user_id = $1 AND status = 'pending' FOR UPDATE",
      [refereeUserId],
    );
    if (!refLock.rowCount) {
      await client.query('COMMIT');
      return { credited: false, reason: 'no_pending_referral' };
    }
    const refRow = refLock.rows[0];

    const setRes = await client.query('SELECT * FROM b2c_referral_settings WHERE id = 1 LIMIT 1');
    const s = setRes.rows[0];
    if (!s || s.is_enabled === false) {
      await client.query('COMMIT');
      return { credited: false, reason: 'program_disabled' };
    }

    const triggerMode = s.trigger_mode || 'on_signup';
    const progress = (refRow.progress_totals && typeof refRow.progress_totals === 'object')
      ? {
          recharge: Number(refRow.progress_totals.recharge || 0),
          bill_payment: Number(refRow.progress_totals.bill_payment || 0),
          shopping: Number(refRow.progress_totals.shopping || 0),
        }
      : { recharge: 0, bill_payment: 0, shopping: 0 };

    let qualified = false;
    let qualifyingService = '';

    if (triggerMode === 'on_signup' && eventType === 'signup') {
      qualified = true;
      qualifyingService = 'signup';
    } else if (triggerMode === 'on_first_load' && eventType === 'wallet_load') {
      const minLoad = BigInt(s.min_first_load_minor || 0);
      if (amtMinor > 0n && amtMinor >= minLoad) {
        qualified = true;
        qualifyingService = 'wallet_load';
      }
    } else if (triggerMode === 'on_min_txn' && eventType === 'transaction' && amtMinor > 0n) {
      const svcKey = classifyB2cReferralService(serviceCategory);
      const svcConfig = {
        recharge: { enabled: s.enable_recharge !== false, minMinor: BigInt(s.min_recharge_minor || 0) },
        bill_payment: { enabled: s.enable_bill_payment !== false, minMinor: BigInt(s.min_bill_payment_minor || 0) },
        shopping: { enabled: s.enable_shopping !== false, minMinor: BigInt(s.min_shopping_minor || 0) },
      }[svcKey];

      if (svcConfig && svcConfig.enabled) {
        if (s.txn_check_mode === 'single') {
          if (amtMinor >= svcConfig.minMinor) {
            qualified = true;
            qualifyingService = svcKey;
          }
        } else {
          const prevVal = BigInt(Math.round(Number(progress[svcKey] || 0)));
          const nextVal = prevVal + amtMinor;
          progress[svcKey] = Number(nextVal);
          await client.query(
            'UPDATE b2c_referrals SET progress_totals = $1::jsonb, updated_at = now() WHERE id = $2',
            [JSON.stringify(progress), refRow.id],
          );
          if (nextVal >= svcConfig.minMinor) {
            qualified = true;
            qualifyingService = svcKey;
          }
        }
      }
    }

    if (!qualified) {
      await client.query('COMMIT');
      return { credited: false, reason: 'threshold_not_met', progress };
    }

    const rrBonus = BigInt(s.referrer_bonus_minor || 0);
    const reBonus = BigInt(s.referee_bonus_minor || 0);

    // Lock involved wallets in consistent ascending user_id order to eliminate deadlock risk
    const userIds = [...new Set([refRow.referrer_user_id, refRow.referee_user_id])].sort();
    const walletByUser = new Map();
    for (const uid of userIds) {
      await client.query(
        "INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR') ON CONFLICT (user_id, currency) DO NOTHING",
        [uid],
      );
      const wRes = await client.query(
        "SELECT id, user_id FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
        [uid],
      );
      if (wRes.rowCount > 0) walletByUser.set(uid, wRes.rows[0].id);
    }

    if (rrBonus > 0n && walletByUser.has(refRow.referrer_user_id)) {
      const wId = walletByUser.get(refRow.referrer_user_id);
      const insRr = await client.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description
         ) VALUES ($1, $2, $3, 'credit', 'b2c_referral_bonus', $4, $5, $6)
         ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          wId,
          refRow.referrer_user_id,
          rrBonus.toString(),
          refRow.id,
          `ref_bonus_rr_${refRow.id}`,
          `Referral Bonus earned (${refRow.referral_code_used} • ${qualifyingService})`,
        ],
      );
      if (insRr.rowCount > 0) {
        await client.query(
          'UPDATE wallets SET balance_minor = balance_minor + $1::bigint, updated_at = now() WHERE id = $2',
          [rrBonus.toString(), wId],
        );
      }
    }

    if (reBonus > 0n && walletByUser.has(refRow.referee_user_id)) {
      const wId = walletByUser.get(refRow.referee_user_id);
      const insRe = await client.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description
         ) VALUES ($1, $2, $3, 'credit', 'b2c_referral_welcome', $4, $5, $6)
         ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          wId,
          refRow.referee_user_id,
          reBonus.toString(),
          refRow.id,
          `ref_bonus_re_${refRow.id}`,
          `Referral Welcome Bonus (${refRow.referral_code_used})`,
        ],
      );
      if (insRe.rowCount > 0) {
        await client.query(
          'UPDATE wallets SET balance_minor = balance_minor + $1::bigint, updated_at = now() WHERE id = $2',
          [reBonus.toString(), wId],
        );
      }
    }

    await client.query(
      `UPDATE b2c_referrals
       SET status = 'credited',
           qualifying_event = $1,
           qualifying_service = $2,
           qualifying_amount_minor = $3,
           referrer_bonus_minor = $4,
           referee_bonus_minor = $5,
           credited_at = now(),
           updated_at = now()
       WHERE id = $6`,
      [eventType, qualifyingService, amtMinor.toString(), rrBonus.toString(), reBonus.toString(), refRow.id],
    );

    await client.query('COMMIT');
    return {
      credited: true,
      referrerUserId: refRow.referrer_user_id,
      refereeUserId: refRow.referee_user_id,
      referrerBonusFormatted: formatMinor(rrBonus),
      refereeBonusFormatted: formatMinor(reBonus),
      qualifyingService,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.warn('[B2C Referral Reward Error]', err.message);
    return { credited: false, error: err.message };
  } finally {
    client.release();
  }
}

async function getUserReferralSummary(db, userId) {
  await ensureB2cReferralSchema(db);
  const [uRes, settings, listRes] = await Promise.all([
    db.query('SELECT referral_code FROM users WHERE id = $1 LIMIT 1', [userId]),
    getB2cReferralSettings(db),
    db.query(
      `SELECT r.status, r.qualifying_service, r.referrer_bonus_minor, r.credited_at, r.created_at,
              u.username AS referee_username, u.name AS referee_name
       FROM b2c_referrals r
       JOIN users u ON u.id = r.referee_user_id
       WHERE r.referrer_user_id = $1
       ORDER BY r.created_at DESC
       LIMIT 30`,
      [userId],
    ).catch(() => ({ rows: [] })),
  ]);

  let code = uRes.rows[0]?.referral_code || '';
  if (!code && userId) {
    code = await generateUniqueReferralCode(db);
    await db.query('UPDATE users SET referral_code = $1 WHERE id = $2 AND referral_code IS NULL', [code, userId]).catch(() => {});
  }

  const rows = listRes.rows || [];
  let totalCreditedMinor = 0n;
  let creditedCount = 0;
  let pendingCount = 0;
  for (const r of rows) {
    if (r.status === 'credited') {
      creditedCount += 1;
      totalCreditedMinor += BigInt(r.referrer_bonus_minor || 0);
    } else if (r.status === 'pending') {
      pendingCount += 1;
    }
  }

  return {
    referralCode: code,
    settings: {
      isEnabled: settings.isEnabled,
      referrerBonusFormatted: formatMinor(settings.referrerBonusMinor),
      refereeBonusFormatted: formatMinor(settings.refereeBonusMinor),
      triggerMode: settings.triggerMode,
      minFirstLoadFormatted: formatMinor(settings.minFirstLoadMinor),
      txnCheckMode: settings.txnCheckMode,
      enableRecharge: settings.enableRecharge,
      minRechargeFormatted: formatMinor(settings.minRechargeMinor),
      enableBillPayment: settings.enableBillPayment,
      minBillPaymentFormatted: formatMinor(settings.minBillPaymentMinor),
      enableShopping: settings.enableShopping,
      minShoppingFormatted: formatMinor(settings.minShoppingMinor),
    },
    stats: {
      totalReferred: rows.length,
      creditedCount,
      pendingCount,
      totalCreditedFormatted: formatMinor(totalCreditedMinor),
    },
    referrals: rows.map((r) => ({
      name: r.referee_name || r.referee_username,
      mobileMasked: String(r.referee_username || '').replace(/^(\d{2})\d{5}(\d{3})$/, '$1*****$2'),
      status: r.status,
      bonusFormatted: formatMinor(r.referrer_bonus_minor || 0),
      qualifyingService: r.qualifying_service || '-',
      createdAt: r.created_at,
    })),
  };
}

module.exports = {
  generateUniqueReferralCode,
  ensureB2cReferralSchema,
  getB2cReferralSettings,
  classifyB2cReferralService,
  attachReferralOnNewUserSignup,
  evaluateAndCreditReferralReward,
  getUserReferralSummary,
  formatMinor,
};
