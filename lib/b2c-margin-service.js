'use strict';

const crypto = require('crypto');
const { parseAndValidateAmountsSpec, doesAmountMatchSpec } = require('../pages/admin-general-routings');
const { evaluateAndCreditReferralReward } = require('./b2c-referral-service');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function formatMinor(minorVal) {
  const minor = BigInt(minorVal || 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

async function ensureB2cMarginTable(db) {
  if (!db || typeof db.query !== 'function') return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS b2c_margin_rules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operator_id UUID REFERENCES operator_definitions(id) ON DELETE CASCADE,
      operator_name TEXT NOT NULL,
      service_type TEXT NOT NULL DEFAULT 'Mobile Recharge',
      amounts_spec TEXT NOT NULL DEFAULT '',
      margin_flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (margin_flat_minor >= 0),
      commission_percent NUMERIC(8,4) NOT NULL DEFAULT 0 CHECK (commission_percent >= 0 AND commission_percent <= 100),
      cashback_flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (cashback_flat_minor >= 0),
      cashback_percent NUMERIC(8,4) NOT NULL DEFAULT 0 CHECK (cashback_percent >= 0 AND cashback_percent <= 100),
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS b2c_margin_rules_op_idx ON b2c_margin_rules (operator_id, is_active);
    CREATE INDEX IF NOT EXISTS b2c_margin_rules_op_name_idx ON b2c_margin_rules (lower(operator_name), is_active);
  `).catch(() => {});
}

/**
 * Score how specifically a rule's amounts_spec matches a given rupee amount.
 * Higher score wins:
 *   Exact amount token (e.g. '299' matching 299) -> 100_000_000
 *   Range token (e.g. '100-200' matching 150)    -> 20_000_000 - span
 *   Blank ('') / All amounts                      -> 1
 *   No match                                      -> -1
 */
function calculateRuleSpecificityScore(amountRupees, amountsSpec) {
  const spec = String(amountsSpec || '').trim();
  if (!spec) return 1;
  const amt = Number(amountRupees);
  if (!Number.isFinite(amt) || amt <= 0) return -1;

  let best = -1;
  for (const tok of spec.split(',').map((t) => t.trim()).filter(Boolean)) {
    if (tok.includes('-')) {
      const [lo, hi] = tok.split('-').map(Number);
      if (Number.isFinite(lo) && Number.isFinite(hi) && amt >= lo && amt <= hi) {
        const span = Math.max(0, Math.round((hi - lo) * 100));
        const score = Math.max(10, 20_000_000 - span);
        if (score > best) best = score;
      }
    } else if (amt === Number(tok)) {
      return 100_000_000;
    }
  }
  return best;
}

/**
 * Pick best matching active B2C rule for an operator + amount.
 * Specific amount / range overrides 'All Amount' rules cleanly.
 */
function resolveBestB2cRule(rules = [], { operatorId = null, operatorName = '', operatorCode = '', amountRupees = 0 } = {}) {
  const cleanOpId = operatorId ? String(operatorId).trim() : '';
  const cleanName = String(operatorName || '').trim().toLowerCase();
  const cleanCode = String(operatorCode || '').trim().toLowerCase();

  let winningRule = null;
  let winningScore = -1;
  let winningTime = -1;

  for (const r of rules || []) {
    if (!r || r.is_active === false) continue;
    const ruleOpId = r.operator_id ? String(r.operator_id).trim() : '';
    const ruleOpName = String(r.operator_name || '').trim().toLowerCase();

    const opMatched = (cleanOpId && ruleOpId && cleanOpId === ruleOpId)
      || (cleanName && ruleOpName && cleanName === ruleOpName)
      || (cleanCode && ruleOpName && cleanCode === ruleOpName);
    if (!opMatched) continue;

    const score = calculateRuleSpecificityScore(amountRupees, r.amounts_spec || '');
    if (score < 0) continue;

    const ts = r.updated_at ? new Date(r.updated_at).getTime() : (r.created_at ? new Date(r.created_at).getTime() : 0);
    if (score > winningScore || (score === winningScore && ts > winningTime)) {
      winningRule = r;
      winningScore = score;
      winningTime = ts;
    }
  }
  return winningRule;
}

/**
 * Calculate B2C Pricing & Cashback Breakdown:
 * - Margin (Flat ₹) + Commission (%) reduce Payable Amount upfront (2-decimal paise accuracy).
 * - Cashback (Flat ₹ + %) is earned post-recharge & credited to Wallet after SUCCESS.
 */
function calculateB2cBreakdown({ rechargeValueRupees, rule = null }) {
  const amtNum = Number(rechargeValueRupees || 0);
  const rechargeValueMinor = Number.isFinite(amtNum) && amtNum > 0
    ? BigInt(Math.round(amtNum * 100))
    : 0n;

  if (rechargeValueMinor <= 0n || !rule) {
    return {
      rechargeValueMinor: rechargeValueMinor.toString(),
      rechargeValueFormatted: formatMinor(rechargeValueMinor),
      marginMinor: '0',
      marginFormatted: '0.00',
      commissionPercent: 0,
      commissionMinor: '0',
      commissionFormatted: '0.00',
      totalInstantDiscountMinor: '0',
      totalInstantDiscountFormatted: '0.00',
      payableMinor: rechargeValueMinor.toString(),
      payableFormatted: formatMinor(rechargeValueMinor),
      cashbackFlatMinor: '0',
      cashbackFlatFormatted: '0.00',
      cashbackPercent: 0,
      cashbackPercentMinor: '0',
      cashbackMinor: '0',
      cashbackFormatted: '0.00',
      matchedRuleId: null,
      matchedAmountsSpec: '',
      matchedAmountLabel: 'Default (No Discount)',
    };
  }

  const rawMarginMinor = BigInt(Math.max(0, Number(rule.margin_flat_minor || 0)));
  const commPct = Math.max(0, Math.min(100, Number(rule.commission_percent || 0)));
  const rawCommMinor = BigInt(Math.round((Number(rechargeValueMinor) * commPct) / 100));

  const appliedMarginMinor = rawMarginMinor > rechargeValueMinor ? rechargeValueMinor : rawMarginMinor;
  const remainingAfterMargin = rechargeValueMinor - appliedMarginMinor;
  const appliedCommMinor = rawCommMinor > remainingAfterMargin ? remainingAfterMargin : rawCommMinor;

  const totalInstantDiscountMinor = appliedMarginMinor + appliedCommMinor;
  const payableMinor = rechargeValueMinor - totalInstantDiscountMinor;

  const cashbackFlatMinor = BigInt(Math.max(0, Number(rule.cashback_flat_minor || 0)));
  const cbPct = Math.max(0, Math.min(100, Number(rule.cashback_percent || 0)));
  const cashbackPercentMinor = BigInt(Math.round((Number(rechargeValueMinor) * cbPct) / 100));
  const cashbackMinor = cashbackFlatMinor + cashbackPercentMinor;

  const specStr = String(rule.amounts_spec || '').trim();
  return {
    rechargeValueMinor: rechargeValueMinor.toString(),
    rechargeValueFormatted: formatMinor(rechargeValueMinor),
    marginMinor: appliedMarginMinor.toString(),
    marginFormatted: formatMinor(appliedMarginMinor),
    commissionPercent: Number(commPct.toFixed(4)),
    commissionMinor: appliedCommMinor.toString(),
    commissionFormatted: formatMinor(appliedCommMinor),
    totalInstantDiscountMinor: totalInstantDiscountMinor.toString(),
    totalInstantDiscountFormatted: formatMinor(totalInstantDiscountMinor),
    payableMinor: payableMinor.toString(),
    payableFormatted: formatMinor(payableMinor),
    cashbackFlatMinor: cashbackFlatMinor.toString(),
    cashbackFlatFormatted: formatMinor(cashbackFlatMinor),
    cashbackPercent: Number(cbPct.toFixed(4)),
    cashbackPercentMinor: cashbackPercentMinor.toString(),
    cashbackMinor: cashbackMinor.toString(),
    cashbackFormatted: formatMinor(cashbackMinor),
    matchedRuleId: rule.id || null,
    matchedAmountsSpec: specStr,
    matchedAmountLabel: specStr ? `Rule: ₹${specStr}` : 'All Amounts',
  };
}

/**
 * Resolve B2C Quote strictly for direct signup USER accounts (never API users).
 */
async function getB2cQuoteForUser({
  db,
  userId,
  operatorId = null,
  operatorName = '',
  operatorCode = '',
  amountRupees = 0,
}) {
  await ensureB2cMarginTable(db);

  let isB2cUser = false;
  if (userId) {
    const uRes = await db.query(
      "SELECT role, COALESCE(user_type, 'API') AS user_type FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [userId],
    ).catch(() => ({ rowCount: 0, rows: [] }));
    if (uRes.rowCount > 0) {
      const u = uRes.rows[0];
      isB2cUser = u.role !== 'admin' && String(u.user_type || '').trim().toUpperCase() === 'USER';
    }
  }

  let operator = null;
  const cleanOpName = String(operatorName || '').trim();
  const cleanOpCode = String(operatorCode || '').trim();
  if (operatorId && UUID_REGEX.test(String(operatorId))) {
    const opRes = await db.query(
      'SELECT id, operator_name, operator_code, service_type, minimum_amount_minor, maximum_amount_minor, stop_amounts_minor, status FROM operator_definitions WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [operatorId],
    ).catch(() => ({ rowCount: 0, rows: [] }));
    operator = opRes.rows[0] || null;
  } else if (cleanOpName || cleanOpCode) {
    const opRes = await db.query(
      `SELECT id, operator_name, operator_code, service_type, minimum_amount_minor, maximum_amount_minor, stop_amounts_minor, status
       FROM operator_definitions
       WHERE deleted_at IS NULL AND (
         lower(operator_name) = lower($1)
         OR lower(operator_code) = lower($2)
         OR lower(operator_code) = lower($1)
         OR lower(operator_name) = lower($2)
       )
       LIMIT 1`,
      [cleanOpName, cleanOpCode || cleanOpName],
    ).catch(() => ({ rowCount: 0, rows: [] }));
    operator = opRes.rows[0] || null;
  }

  let matchedRule = null;
  if (isB2cUser) {
    const rulesRes = await db.query(
      `SELECT id, operator_id, operator_name, service_type, amounts_spec,
              margin_flat_minor, commission_percent, cashback_flat_minor, cashback_percent,
              is_active, created_at, updated_at
       FROM b2c_margin_rules
       WHERE is_active = true`,
    ).catch(() => ({ rows: [] }));

    matchedRule = resolveBestB2cRule(rulesRes.rows || [], {
      operatorId: operator ? operator.id : operatorId,
      operatorName: operator ? operator.operator_name : cleanOpName,
      operatorCode: operator ? operator.operator_code : cleanOpCode,
      amountRupees,
    });
  }

  const breakdown = calculateB2cBreakdown({
    rechargeValueRupees: amountRupees,
    rule: matchedRule,
  });

  return {
    isB2cUser,
    operator,
    rule: matchedRule,
    breakdown,
  };
}

/**
 * Execute B2C Wallet Recharge for direct signup USER:
 * 1. Validates user_type === 'USER', operator & amount.
 * 2. Computes server-side B2C Margin/Commission upfront discount -> debits exact Payable Amount atomically.
 * 3. Calls Admin Recharge Router (`forwardRechargeToAdmin`).
 * 4. On FAILURE -> atomically refunds Payable Amount back to wallet.
 * 5. On SUCCESS -> if B2C Cashback > 0, credits Cashback to wallet atomically and returns Congrats Cashback message.
 */
async function executeB2cWalletRecharge({
  db,
  userId,
  serviceSlug = 'mobile',
  number = '',
  operatorName = '',
  operatorCode = '',
  circle = 'All',
  amountRupees = 0,
  encryptMobile,
  forwardRechargeToAdmin,
  getGeneralSettings,
  httpError,
}) {
  if (!userId) throw httpError('Login required.', 401);
  const cleanNum = String(number || '').trim();
  if (!cleanNum) throw httpError('Mobile / Account number is required.', 400);
  if (serviceSlug === 'mobile' || serviceSlug === 'postpaid') {
    const digits = cleanNum.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(digits)) {
      throw httpError('Please enter a valid 10-digit Indian mobile number.', 400);
    }
  }
  const amtNum = Number(amountRupees);
  if (!Number.isFinite(amtNum) || amtNum <= 0) {
    throw httpError('Please enter a valid recharge amount.', 400);
  }

  const quote = await getB2cQuoteForUser({
    db,
    userId,
    operatorName,
    operatorCode,
    amountRupees: amtNum,
  });

  if (!quote.isB2cUser) {
    throw httpError('Website B2C recharge checkout is available only for Direct Signup Users.', 403);
  }
  if (!quote.operator) {
    throw httpError(`Operator "${operatorName || operatorCode || 'Selected'}" is not configured in Admin Operator List yet.`, 400);
  }
  const opDef = quote.operator;
  if (String(opDef.status || '').toLowerCase() !== 'active') {
    throw httpError(`${opDef.operator_name} service is currently inactive.`, 400);
  }

  const bd = quote.breakdown;
  const rechargeValueMinor = BigInt(bd.rechargeValueMinor);
  const payableMinor = BigInt(bd.payableMinor);
  const cashbackMinor = BigInt(bd.cashbackMinor);
  const instantDiscountMinor = BigInt(bd.totalInstantDiscountMinor);

  if (rechargeValueMinor < BigInt(opDef.minimum_amount_minor || 0) || rechargeValueMinor > BigInt(opDef.maximum_amount_minor || 0)) {
    throw httpError(
      `Amount must be between ₹${formatMinor(opDef.minimum_amount_minor)} and ₹${formatMinor(opDef.maximum_amount_minor)} for ${opDef.operator_name}.`,
      400,
    );
  }
  const stopList = Array.isArray(opDef.stop_amounts_minor) ? opDef.stop_amounts_minor.map((x) => BigInt(x)) : [];
  if (stopList.includes(rechargeValueMinor)) {
    throw httpError(`Recharge denomination ₹${bd.rechargeValueFormatted} is currently stopped for ${opDef.operator_name}.`, 400);
  }

  const idempotencyKey = `B2C${Date.now()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  let walletId = null;
  let postDebitBalMinor = 0n;

  // Step 1: Atomic Wallet Lock + Payable Amount Debit BEFORE routing
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const wRes = await client.query(
      "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
      [userId],
    );
    if (!wRes.rowCount) throw httpError('User wallet not found.', 404);
    walletId = wRes.rows[0].id;
    const curBal = BigInt(wRes.rows[0].balance_minor || 0);
    if (curBal < payableMinor) {
      const shortfall = payableMinor - curBal;
      throw httpError(
        `Insufficient wallet balance. Payable: ₹${bd.payableFormatted}, Wallet: ₹${formatMinor(curBal)}, Shortfall: ₹${formatMinor(shortfall)}.`,
        400,
      );
    }

    if (payableMinor > 0n) {
      await client.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
         ) VALUES ($1, $2, $3, 'debit', 'b2c_recharge', $4, $5)`,
        [
          walletId,
          userId,
          payableMinor.toString(),
          `rech_deb_${idempotencyKey}`,
          `B2C Recharge: ${opDef.operator_name} ${cleanNum} (Value ₹${bd.rechargeValueFormatted}, Paid ₹${bd.payableFormatted})`,
        ],
      );
      const upd = await client.query(
        'UPDATE wallets SET balance_minor = balance_minor - $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
        [payableMinor.toString(), walletId],
      );
      postDebitBalMinor = BigInt(upd.rows[0]?.balance_minor || 0);
    } else {
      postDebitBalMinor = curBal;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Step 2: Execute Recharge via Admin Recharge Router
  const genSettings = typeof getGeneralSettings === 'function' ? await getGeneralSettings().catch(() => ({})) : {};
  const requestStart = new Date();
  let hitResult = null;
  try {
    hitResult = typeof forwardRechargeToAdmin === 'function'
      ? await forwardRechargeToAdmin({
          rechargeData: {
            buyerId: userId,
            operatorId: opDef.id,
            operatorName: opDef.operator_name,
            serviceType: opDef.service_type || 'Mobile Recharge',
            number: cleanNum,
            amount: amtNum.toFixed(2),
            operatorCode: opDef.operator_code,
            refId: idempotencyKey,
            txnid: idempotencyKey,
            rechargeId: idempotencyKey,
            circle: circle || 'All',
            circleName: circle || 'All',
            stopRehitAfterEnabled: Boolean(genSettings.stopRehitAfterEnabled),
            stopRehitAfterMinutes: Number(genSettings.stopRehitAfterMinutes || 10),
          },
        })
      : { ok: false, status: 'FAILURE', message: 'Recharge router not available.' };
  } catch (routeErr) {
    hitResult = { ok: false, status: 'FAILURE', message: routeErr.message || 'Recharge routing failed.' };
  }

  const rawStatus = String(hitResult?.status || 'FAILURE').toUpperCase();
  const orderStatus = rawStatus === 'SUCCESS'
    ? 'successful'
    : (rawStatus === 'PENDING' ? 'pending' : 'failed');

  let mobileCipher;
  try {
    mobileCipher = typeof encryptMobile === 'function' ? encryptMobile(cleanNum) : Buffer.from(cleanNum, 'utf8');
  } catch (_) {
    mobileCipher = Buffer.from(cleanNum, 'utf8');
  }

  let finalBalMinor = postDebitBalMinor;
  let cashbackCredited = false;
  let orderId = null;

  // Step 3: Settle Transaction (Record order + Refund Payable on Failure OR Credit Cashback on Success)
  const settleClient = await db.connect();
  try {
    await settleClient.query('BEGIN');

    const wLock = await settleClient.query(
      'SELECT id, balance_minor FROM wallets WHERE id = $1 FOR UPDATE',
      [walletId],
    );
    finalBalMinor = BigInt(wLock.rows[0]?.balance_minor || 0);

    if (orderStatus === 'failed' && payableMinor > 0n) {
      const refEntry = await settleClient.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
         ) VALUES ($1, $2, $3, 'refund', 'b2c_recharge_refund', $4, $5)
         ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          walletId,
          userId,
          payableMinor.toString(),
          `rech_fail_ref_${idempotencyKey}`,
          `B2C Recharge Failed Refund: ${opDef.operator_name} ${cleanNum}`,
        ],
      );
      if (refEntry.rowCount > 0) {
        const refUpd = await settleClient.query(
          'UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
          [payableMinor.toString(), walletId],
        );
        finalBalMinor = BigInt(refUpd.rows[0]?.balance_minor || 0);
      }
    } else if (orderStatus === 'successful' && cashbackMinor > 0n) {
      const cbEntry = await settleClient.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
         ) VALUES ($1, $2, $3, 'credit', 'b2c_cashback', $4, $5)
         ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          walletId,
          userId,
          cashbackMinor.toString(),
          `rech_b2c_cb_${idempotencyKey}`,
          `B2C Cashback Earned: ${opDef.operator_name} ${cleanNum} (Recharge ₹${bd.rechargeValueFormatted})`,
        ],
      );
      if (cbEntry.rowCount > 0) {
        const cbUpd = await settleClient.query(
          'UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
          [cashbackMinor.toString(), walletId],
        );
        finalBalMinor = BigInt(cbUpd.rows[0]?.balance_minor || 0);
        cashbackCredited = true;
      }
    }

    const payloadJson = {
      b2c: {
        ...bd,
        cashbackMinor: cashbackMinor.toString(),
        cashbackCredited,
      },
      operatorTxnId: hitResult?.operatorTxnId || '',
      supplierTxnId: hitResult?.supplierTxnId || '',
      apiName: hitResult?.apiName || '',
      message: hitResult?.message || '',
      attempts: Array.isArray(hitResult?.attempts) ? hitResult.attempts : [],
    };

    const insOrd = await settleClient.query(
      `INSERT INTO recharge_orders (
         user_id, mobile_ciphertext, operator_code, amount_minor, status, idempotency_key,
         provider_reference, mobile_number, circle_name, operator_name, operator_id,
         margin_minor, cost_minor, response_payload, request_received_at, response_at,
         duration_ms, admin_api_id
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         0, $12, $13::jsonb, $14, now(),
         $15, $16
       ) RETURNING id`,
      [
        userId,
        mobileCipher,
        opDef.operator_code,
        rechargeValueMinor.toString(),
        orderStatus,
        idempotencyKey,
        hitResult?.operatorTxnId || hitResult?.supplierTxnId || idempotencyKey,
        cleanNum,
        circle || 'All',
        opDef.operator_name,
        opDef.id,
        payableMinor.toString(),
        JSON.stringify(payloadJson),
        requestStart,
        Number(hitResult?.latencyMs || (Date.now() - requestStart.getTime())),
        hitResult?.apiId || null,
      ],
    );
    orderId = insOrd.rows[0]?.id || null;

    await settleClient.query('COMMIT');
  } catch (settleErr) {
    await settleClient.query('ROLLBACK').catch(() => {});
    throw settleErr;
  } finally {
    settleClient.release();
  }

  if (orderStatus === 'successful') {
    try {
      const refEval = await evaluateAndCreditReferralReward({
        db,
        refereeUserId: userId,
        eventType: 'transaction',
        serviceCategory: opDef.service_type || serviceSlug,
        amountMinor: rechargeValueMinor,
      });
      if (refEval && refEval.credited) {
        const refBalRes = await db.query("SELECT balance_minor FROM wallets WHERE id = $1 LIMIT 1", [walletId]).catch(() => ({ rows: [] }));
        if (refBalRes.rows && refBalRes.rows[0]) {
          finalBalMinor = BigInt(refBalRes.rows[0].balance_minor || finalBalMinor);
        }
      }
    } catch (_) {}
  }

  return {
    ok: orderStatus !== 'failed',
    status: rawStatus,
    orderId,
    txnId: idempotencyKey,
    operatorTxnId: hitResult?.operatorTxnId || '',
    operatorName: opDef.operator_name,
    number: cleanNum,
    circle: circle || 'All',
    rechargeValueFormatted: bd.rechargeValueFormatted,
    marginFormatted: bd.marginFormatted,
    commissionFormatted: bd.commissionFormatted,
    instantDiscountFormatted: formatMinor(instantDiscountMinor),
    payableFormatted: bd.payableFormatted,
    cashbackEarnedMinor: cashbackCredited ? cashbackMinor.toString() : '0',
    cashbackEarnedFormatted: cashbackCredited ? bd.cashbackFormatted : '0.00',
    pendingCashbackFormatted: orderStatus === 'pending' && cashbackMinor > 0n ? bd.cashbackFormatted : '0.00',
    walletBalanceMinor: finalBalMinor.toString(),
    walletBalanceFormatted: formatMinor(finalBalMinor),
    congratsMessage: cashbackCredited && cashbackMinor > 0n
      ? `Congratulations! You have earned Rs. ${bd.cashbackFormatted} as cashback!`
      : '',
    message: orderStatus === 'successful'
      ? `Recharge Successful! Txn ID: ${idempotencyKey}`
      : (orderStatus === 'pending'
        ? `Recharge Pending confirmation. Txn ID: ${idempotencyKey}`
        : (hitResult?.message || 'Recharge Failed. Amount refunded to your Wallet.')),
  };
}

module.exports = {
  ensureB2cMarginTable,
  parseAndValidateAmountsSpec,
  doesAmountMatchSpec,
  calculateRuleSpecificityScore,
  resolveBestB2cRule,
  calculateB2cBreakdown,
  getB2cQuoteForUser,
  executeB2cWalletRecharge,
};
