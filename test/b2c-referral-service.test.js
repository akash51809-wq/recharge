'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  classifyB2cReferralService,
  attachReferralOnNewUserSignup,
  evaluateAndCreditReferralReward,
} = require('../lib/b2c-referral-service');
const createAdminB2cReferralPage = require('../pages/admin-b2c-referral');

function createMockResponse() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = '';
  res.writeHead = (status, headers = {}) => { res.statusCode = status; res.headers = headers; };
  res.end = (chunk = '') => { res.body += chunk; res.emit('finish'); };
  return res;
}

test('classifyB2cReferralService maps Recharge, Bill Payment, and Shopping accurately', () => {
  assert.equal(classifyB2cReferralService('mobile'), 'recharge');
  assert.equal(classifyB2cReferralService('Mobile Recharge'), 'recharge');
  assert.equal(classifyB2cReferralService('DTH'), 'recharge');
  assert.equal(classifyB2cReferralService('electricity'), 'bill_payment');
  assert.equal(classifyB2cReferralService('Electricity'), 'bill_payment');
  assert.equal(classifyB2cReferralService('gas'), 'bill_payment');
  assert.equal(classifyB2cReferralService('shopping'), 'shopping');
  assert.equal(classifyB2cReferralService('ecommerce'), 'shopping');
});

test('attachReferralOnNewUserSignup generates unique referral_code and links referrer cleanly', async () => {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('SELECT id FROM users WHERE upper(referral_code)') && !sql.includes('deleted_at')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("deleted_at IS NULL AND status = 'active'")) {
        return params[0] === 'ERS999999'
          ? { rowCount: 1, rows: [{ id: 'referrer-uuid-1' }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM b2c_referral_settings')) {
        return { rowCount: 1, rows: [{ is_enabled: true, trigger_mode: 'on_signup' }] };
      }
      if (sql.includes('INSERT INTO b2c_referrals')) {
        return { rowCount: 1, rows: [{ id: 'ref-row-1' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const out = await attachReferralOnNewUserSignup({
    client,
    refereeUserId: 'new-user-uuid',
    referralCode: 'ers999999',
  });
  assert.match(out.ownCode, /^ERS[A-Z0-9]{6}$/);
  assert.equal(out.referrerId, 'referrer-uuid-1');
  assert.equal(out.referralRecordId, 'ref-row-1');
});

test('evaluateAndCreditReferralReward enforces on_signup, on_first_load, and cumulative service-wise on_min_txn', async () => {
  function createRefDb(settingsRow) {
    let refState = {
      id: 'ref-1',
      referrer_user_id: 'u-referrer',
      referee_user_id: 'u-referee',
      referral_code_used: 'ERSREF01',
      trigger_mode_snapshot: settingsRow.trigger_mode,
      status: 'pending',
      progress_totals: { recharge: 0, bill_payment: 0, shopping: 0 },
    };
    const balances = new Map([['u-referrer', 0n], ['u-referee', 0n]]);
    const client = {
      async query(sql, params = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FROM b2c_referrals') && sql.includes('FOR UPDATE')) {
          return refState.status === 'pending' ? { rowCount: 1, rows: [{ ...refState }] } : { rowCount: 0, rows: [] };
        }
        if (sql.includes('FROM b2c_referral_settings')) {
          return { rowCount: 1, rows: [settingsRow] };
        }
        if (sql.includes('UPDATE b2c_referrals SET progress_totals')) {
          refState.progress_totals = JSON.parse(params[0]);
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes('FROM wallets') && sql.includes('FOR UPDATE')) {
          return { rowCount: 1, rows: [{ id: 'w-' + params[0], user_id: params[0] }] };
        }
        if (sql.includes('INSERT INTO wallet_entries')) {
          return { rowCount: 1, rows: [{ id: 'we-' + params[4] }] };
        }
        if (sql.includes('UPDATE wallets SET balance_minor')) {
          const uid = params[1].replace('w-', '');
          balances.set(uid, (balances.get(uid) || 0n) + BigInt(params[0]));
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes('UPDATE b2c_referrals') && sql.includes("status = 'credited'")) {
          refState.status = 'credited';
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
    return {
      balances,
      async connect() { return client; },
      async query() { return { rowCount: 1, rows: [{ id: 1 }] }; },
    };
  }

  // Case 1: on_signup -> credits ₹50 to referrer & ₹20 welcome to referee immediately
  const dbSignup = createRefDb({
    is_enabled: true,
    referrer_bonus_minor: '5000',
    referee_bonus_minor: '2000',
    trigger_mode: 'on_signup',
  });
  const resSignup = await evaluateAndCreditReferralReward({ db: dbSignup, refereeUserId: 'u-referee', eventType: 'signup' });
  assert.equal(resSignup.credited, true);
  assert.equal(dbSignup.balances.get('u-referrer'), 5000n);
  assert.equal(dbSignup.balances.get('u-referee'), 2000n);

  // Case 2: on_first_load (min ₹500) -> ₹300 does NOT credit; ₹500 DOES credit
  const dbLoad = createRefDb({
    is_enabled: true,
    referrer_bonus_minor: '3000',
    referee_bonus_minor: '0',
    trigger_mode: 'on_first_load',
    min_first_load_minor: '50000',
  });
  const resLowLoad = await evaluateAndCreditReferralReward({ db: dbLoad, refereeUserId: 'u-referee', eventType: 'wallet_load', amountMinor: 30000n });
  assert.equal(resLowLoad.credited, false);
  const resOkLoad = await evaluateAndCreditReferralReward({ db: dbLoad, refereeUserId: 'u-referee', eventType: 'wallet_load', amountMinor: 50000n });
  assert.equal(resOkLoad.credited, true);
  assert.equal(dbLoad.balances.get('u-referrer'), 3000n);

  // Case 3: on_min_txn cumulative (Recharge ₹500, Bill Payment ₹2500, Shopping ₹1000)
  const dbTxn = createRefDb({
    is_enabled: true,
    referrer_bonus_minor: '10000',
    referee_bonus_minor: '2500',
    trigger_mode: 'on_min_txn',
    txn_check_mode: 'cumulative',
    enable_recharge: true,
    min_recharge_minor: '50000',
    enable_bill_payment: true,
    min_bill_payment_minor: '250000',
    enable_shopping: true,
    min_shopping_minor: '100000',
  });
  const t1 = await evaluateAndCreditReferralReward({ db: dbTxn, refereeUserId: 'u-referee', eventType: 'transaction', serviceCategory: 'Mobile Recharge', amountMinor: 29900n });
  assert.equal(t1.credited, false);
  const t2 = await evaluateAndCreditReferralReward({ db: dbTxn, refereeUserId: 'u-referee', eventType: 'transaction', serviceCategory: 'Mobile Recharge', amountMinor: 20100n });
  assert.equal(t2.credited, true);
  assert.equal(t2.qualifyingService, 'recharge');
  assert.equal(dbTxn.balances.get('u-referrer'), 10000n);
  assert.equal(dbTxn.balances.get('u-referee'), 2500n);
});

test('Admin B2C Referral page renders all trigger modes and service minimum thresholds', async () => {
  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM b2c_referral_settings')) {
        return {
          rows: [{
            is_enabled: true,
            referrer_bonus_minor: '5000',
            referee_bonus_minor: '2000',
            trigger_mode: 'on_min_txn',
            min_first_load_minor: '50000',
            txn_check_mode: 'cumulative',
            enable_recharge: true,
            min_recharge_minor: '50000',
            enable_bill_payment: true,
            min_bill_payment_minor: '250000',
            enable_shopping: true,
            min_shopping_minor: '100000',
          }],
        };
      }
      if (sql.includes('AS total_refs')) return { rows: [{ total_refs: 2, credited_refs: 1, pending_refs: 1, total_paid_minor: '5000' }] };
      return { rows: [] };
    },
  };
  const { sendAdminB2cReferralPage } = createAdminB2cReferralPage({
    db: mockDb,
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });
  const res = createMockResponse();
  await sendAdminB2cReferralPage({ name: 'Admin', username: 'admin' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /B2C Referral Settings/);
  assert.match(res.body, /Direct New Signup via Referral/);
  assert.match(res.body, /First Minimum Wallet Load/);
  assert.match(res.body, /Recharge \(Mobile \/ DTH\)/);
  assert.match(res.body, /Bill Payment \(BBPS\)/);
  assert.match(res.body, /Shopping \(E-Commerce\)/);
});
