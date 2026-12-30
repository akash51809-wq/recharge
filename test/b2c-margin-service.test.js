'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  resolveBestB2cRule,
  calculateB2cBreakdown,
  getB2cQuoteForUser,
  executeB2cWalletRecharge,
} = require('../lib/b2c-margin-service');
const createAdminB2cMarginPage = require('../pages/admin-b2c-margin');

function createMockResponse() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = '';
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headers = headers;
  };
  res.end = (chunk = '') => {
    res.body += chunk;
    res.emit('finish');
  };
  return res;
}

test('resolveBestB2cRule prefers specific amount (299) and ranges (100-200, 500-800) over All Amounts', () => {
  const rules = [
    { id: 'r-all', operator_id: 'op-jio', operator_name: 'JIO', amounts_spec: '', margin_flat_minor: 100, commission_percent: 0, cashback_flat_minor: 0, cashback_percent: 0, is_active: true },
    { id: 'r-299', operator_id: 'op-jio', operator_name: 'JIO', amounts_spec: '299', margin_flat_minor: 500, commission_percent: 1, cashback_flat_minor: 200, cashback_percent: 0, is_active: true },
    { id: 'r-rng', operator_id: 'op-airtel', operator_name: 'Airtel', amounts_spec: '100-200, 500-800', margin_flat_minor: 300, commission_percent: 0, cashback_flat_minor: 0, cashback_percent: 2, is_active: true },
    { id: 'r-airtel-all', operator_id: 'op-airtel', operator_name: 'Airtel', amounts_spec: '', margin_flat_minor: 100, commission_percent: 0, cashback_flat_minor: 0, cashback_percent: 0, is_active: true },
  ];

  const jio299 = resolveBestB2cRule(rules, { operatorId: 'op-jio', operatorName: 'JIO', amountRupees: 299 });
  assert.equal(jio299.id, 'r-299');

  const jio199 = resolveBestB2cRule(rules, { operatorId: 'op-jio', operatorName: 'JIO', amountRupees: 199 });
  assert.equal(jio199.id, 'r-all');

  const airtel150 = resolveBestB2cRule(rules, { operatorId: 'op-airtel', operatorName: 'Airtel', amountRupees: 150 });
  assert.equal(airtel150.id, 'r-rng');

  const airtel650 = resolveBestB2cRule(rules, { operatorId: 'op-airtel', operatorName: 'Airtel', amountRupees: 650 });
  assert.equal(airtel650.id, 'r-rng');

  const airtel349 = resolveBestB2cRule(rules, { operatorId: 'op-airtel', operatorName: 'Airtel', amountRupees: 349 });
  assert.equal(airtel349.id, 'r-airtel-all');
});

test('calculateB2cBreakdown computes exact Margin (₹), Commission (%), Payable Amount & Post-Recharge Cashback', () => {
  // Case 1: Margin ₹2 on ₹299 -> Value 299.00, Margin 2.00, Payable 297.00
  const bd1 = calculateB2cBreakdown({
    rechargeValueRupees: 299,
    rule: { id: '1', amounts_spec: '299', margin_flat_minor: 200, commission_percent: 0, cashback_flat_minor: 0, cashback_percent: 0 },
  });
  assert.equal(bd1.rechargeValueFormatted, '299.00');
  assert.equal(bd1.marginFormatted, '2.00');
  assert.equal(bd1.payableFormatted, '297.00');

  // Case 2: Commission 1% on ₹299 -> 2.99 off -> Payable 296.01 (2-decimal exact)
  const bd2 = calculateB2cBreakdown({
    rechargeValueRupees: 299,
    rule: { id: '2', amounts_spec: '', margin_flat_minor: 0, commission_percent: 1, cashback_flat_minor: 0, cashback_percent: 0 },
  });
  assert.equal(bd2.commissionFormatted, '2.99');
  assert.equal(bd2.payableFormatted, '296.01');

  // Case 3: Combined Margin ₹2 + Commission 1% + Cashback Flat ₹5 & 1% on ₹200
  // Instant Off: ₹2 + ₹2 = ₹4 -> Payable = ₹196.00; Cashback after recharge = ₹5 + ₹2 = ₹7.00
  const bd3 = calculateB2cBreakdown({
    rechargeValueRupees: 200,
    rule: { id: '3', amounts_spec: '100-200', margin_flat_minor: 200, commission_percent: 1, cashback_flat_minor: 500, cashback_percent: 1 },
  });
  assert.equal(bd3.marginFormatted, '2.00');
  assert.equal(bd3.commissionFormatted, '2.00');
  assert.equal(bd3.totalInstantDiscountFormatted, '4.00');
  assert.equal(bd3.payableFormatted, '196.00');
  assert.equal(bd3.cashbackFormatted, '7.00');
});

test('getB2cQuoteForUser applies rules ONLY to user_type=USER and skips API users', async () => {
  const buildDbForType = (userType) => ({
    async query(sql) {
      if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ role: 'user', user_type: userType }] };
      if (sql.includes('FROM operator_definitions')) return { rowCount: 1, rows: [{ id: 'op-1', operator_name: 'Airtel', operator_code: 'AT', service_type: 'Mobile Recharge', status: 'active' }] };
      if (sql.includes('FROM b2c_margin_rules')) {
        return { rowCount: 1, rows: [{ id: 'r1', operator_id: 'op-1', operator_name: 'Airtel', amounts_spec: '', margin_flat_minor: 500, commission_percent: 0, cashback_flat_minor: 300, cashback_percent: 0, is_active: true }] };
      }
      return { rowCount: 0, rows: [] };
    },
  });

  const userQuote = await getB2cQuoteForUser({ db: buildDbForType('USER'), userId: 'u1', operatorName: 'Airtel', amountRupees: 299 });
  assert.equal(userQuote.isB2cUser, true);
  assert.equal(userQuote.breakdown.payableFormatted, '294.00');
  assert.equal(userQuote.breakdown.cashbackFormatted, '3.00');

  const apiQuote = await getB2cQuoteForUser({ db: buildDbForType('API'), userId: 'u2', operatorName: 'Airtel', amountRupees: 299 });
  assert.equal(apiQuote.isB2cUser, false);
  assert.equal(apiQuote.breakdown.payableFormatted, '299.00');
  assert.equal(apiQuote.breakdown.cashbackFormatted, '0.00');
});

test('executeB2cWalletRecharge debits Payable Amount, credits Cashback after SUCCESS, and refunds Payable on FAILURE', async () => {
  function createTransactionalDb(initialBalMinor) {
    let bal = BigInt(initialBalMinor);
    const ledger = [];
    const orders = [];
    const client = {
      async query(sql, params = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FROM wallets') && sql.includes('FOR UPDATE')) {
          return { rowCount: 1, rows: [{ id: 'w-1', balance_minor: bal.toString() }] };
        }
        if (sql.includes('INSERT INTO wallet_entries')) {
          ledger.push({ amount_minor: params[2], reference_type: params[3] || sql, description: params[4] || '' });
          return { rowCount: 1, rows: [{ id: 'we-' + ledger.length }] };
        }
        if (sql.includes('UPDATE wallets SET balance_minor = balance_minor -')) {
          bal -= BigInt(params[0]);
          return { rowCount: 1, rows: [{ balance_minor: bal.toString() }] };
        }
        if (sql.includes('UPDATE wallets SET balance_minor = balance_minor +')) {
          bal += BigInt(params[0]);
          return { rowCount: 1, rows: [{ balance_minor: bal.toString() }] };
        }
        if (sql.includes('INSERT INTO recharge_orders')) {
          orders.push({ id: 'ord-1', cost_minor: params[11], status: params[4] });
          return { rowCount: 1, rows: [{ id: 'ord-1' }] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
    return {
      ledger,
      orders,
      getBalance: () => bal,
      async connect() { return client; },
      async query(sql) {
        if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ role: 'user', user_type: 'USER' }] };
        if (sql.includes('FROM operator_definitions')) {
          return { rowCount: 1, rows: [{ id: 'op-jio', operator_name: 'JIO', operator_code: 'JIO', service_type: 'Mobile Recharge', minimum_amount_minor: '1000', maximum_amount_minor: '1000000', stop_amounts_minor: [], status: 'active' }] };
        }
        if (sql.includes('FROM b2c_margin_rules')) {
          return { rowCount: 1, rows: [{ id: 'rule-jio', operator_id: 'op-jio', operator_name: 'JIO', amounts_spec: '299', margin_flat_minor: 200, commission_percent: 0, cashback_flat_minor: 500, cashback_percent: 0, is_active: true }] };
        }
        return { rowCount: 0, rows: [] };
      },
    };
  }

  // 1. SUCCESS case: Start wallet ₹500.00 -> Recharge ₹299 with Margin ₹2 -> Pay ₹297.00 -> Cashback +₹5.00 -> Final ₹208.00!
  const dbOk = createTransactionalDb(50000n);
  const resOk = await executeB2cWalletRecharge({
    db: dbOk,
    userId: 'user-b2c-1',
    serviceSlug: 'mobile',
    number: '9876543210',
    operatorName: 'JIO',
    operatorCode: 'JIO',
    circle: 'UP East',
    amountRupees: 299,
    encryptMobile: (v) => Buffer.from(v),
    forwardRechargeToAdmin: async () => ({ ok: true, status: 'SUCCESS', operatorTxnId: 'OP123', message: 'Success' }),
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });
  assert.equal(resOk.ok, true);
  assert.equal(resOk.status, 'SUCCESS');
  assert.equal(resOk.payableFormatted, '297.00');
  assert.equal(resOk.cashbackEarnedFormatted, '5.00');
  assert.equal(resOk.walletBalanceFormatted, '208.00');
  assert.match(resOk.congratsMessage, /Congratulations! You have earned Rs\. 5\.00 as cashback!/);

  // 2. FAILURE case: Start wallet ₹500.00 -> Debit ₹297.00 -> Fail -> Refund ₹297.00 (No cashback!) -> Final ₹500.00!
  const dbFail = createTransactionalDb(50000n);
  const resFail = await executeB2cWalletRecharge({
    db: dbFail,
    userId: 'user-b2c-1',
    serviceSlug: 'mobile',
    number: '9876543210',
    operatorName: 'JIO',
    operatorCode: 'JIO',
    circle: 'UP East',
    amountRupees: 299,
    encryptMobile: (v) => Buffer.from(v),
    forwardRechargeToAdmin: async () => ({ ok: false, status: 'FAILURE', message: 'Operator Down' }),
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });
  assert.equal(resFail.ok, false);
  assert.equal(resFail.status, 'FAILED'.slice(0, 6) === 'FAILED' ? 'FAILURE' : 'FAILURE');
  assert.equal(resFail.cashbackEarnedFormatted, '0.00');
  assert.equal(resFail.walletBalanceFormatted, '500.00');
});

test('Admin B2C Margin page renders Mobile, DTH & BBPS operators with Margin, Commission & Cashback columns', async () => {
  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM operator_definitions')) {
        return {
          rows: [
            { id: '11111111-1111-4111-8111-111111111111', operator_name: 'JIO', operator_code: 'JIO', service_type: 'Mobile Recharge', status: 'active' },
            { id: '22222222-2222-4222-8222-222222222222', operator_name: 'Tata Play', operator_code: 'TP', service_type: 'DTH', status: 'active' },
            { id: '33333333-3333-4333-8333-333333333333', operator_name: 'UPPCL Electricity', operator_code: 'UPPCL', service_type: 'Electricity', status: 'active' },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const { sendAdminB2cMarginPage } = createAdminB2cMarginPage({
    db: mockDb,
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });
  const res = createMockResponse();
  await sendAdminB2cMarginPage({ name: 'Admin', username: 'admin' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /B2C Margin, Commission &amp; Cashback Rules/);
  assert.match(res.body, /JIO/);
  assert.match(res.body, /Tata Play/);
  assert.match(res.body, /UPPCL Electricity/);
  assert.match(res.body, /Margin \(/);
  assert.match(res.body, /Commission \(%/);
  assert.match(res.body, /Cashback \(/);
});
