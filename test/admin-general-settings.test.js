'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminGeneralSettingsPage = require('../pages/admin-general-settings');
const createBuyerApiService = require('../lib/buyer-api-service');
const {
  processPendingAutoSuccess,
  reconcileSupplierOrderCallback,
} = require('../lib/auto-success-service');

function createHttpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function createMockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(chunk = '') {
      this.body += String(chunk);
    },
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

test('Admin General Settings page renders all reference switches/dropdowns without Company Contacts and saves cleanly', async () => {
  let storedEncrypted = null;
  let invalidated = false;
  const existingExtra = { fundRequestMinAmount: 500, userInactivityDays: 45 };

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.startsWith('SELECT') && q.includes("service_key = 'general'")) {
        if (!storedEncrypted) {
          return {
            rowCount: 1,
            rows: [{ is_enabled: true, config_ciphertext: JSON.stringify(existingExtra) }],
          };
        }
        return { rowCount: 1, rows: [{ is_enabled: true, config_ciphertext: storedEncrypted }] };
      }
      if (q.startsWith('INSERT INTO admin_service_settings')) {
        storedEncrypted = params[0];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const page = createAdminGeneralSettingsPage({
    db,
    encryptServiceConfig: (obj) => JSON.stringify(obj),
    decryptServiceConfig: (str) => JSON.parse(str),
    invalidateGeneralSettingsCache: () => { invalidated = true; },
    sendJson,
    httpError: createHttpError,
  });

  const saveRes = createMockResponse();
  await page.handleSaveAdminGeneralSettings({}, saveRes, {
    loginOtpEnabled: true,
    autoSuccessEnabled: true,
    autoSuccessMinutes: 3,
    fetchOperatorApiEnabled: true,
    autoFetchOperatorMobileEnabled: false,
    acceptWrongOperatorEnabled: false,
    showMarginEnabled: true,
    returnMarginApiResponseEnabled: true,
    showSpecialMarginEnabled: false,
    customMarginEnabled: true,
    askOtpAfterDays: 30,
    decimalPoints: 3,
    instantResponseSeconds: 45,
    complainAcceptMode: 'delay',
    complainAcceptValue: 5,
    complainMaxAgeDays: 90,
    notifyPendingTxnMinutes: 2,
    stopRehitAfterMinutes: 10,
    stopSameNumberAmountMinutes: 2,
  });

  assert.equal(saveRes.statusCode, 200);
  assert.equal(invalidated, true);
  const parsed = JSON.parse(storedEncrypted);
  assert.equal(parsed.fundRequestMinAmount, 500);
  assert.equal(parsed.autoSuccessEnabled, true);
  assert.equal(parsed.autoSuccessMinutes, 3);
  assert.equal(parsed.fetchOperatorApiEnabled, true);
  assert.equal(parsed.autoFetchOperatorMobileEnabled, false);
  assert.equal(parsed.decimalPoints, 3);

  const pageRes = createMockResponse();
  await page.sendAdminGeneralSettingsPage({ id: 'adm-1', name: 'Demo Admin', role: 'admin' }, pageRes);
  assert.equal(pageRes.statusCode, 200);
  assert.match(pageRes.body, /id="loginOtpEnabled"/);
  assert.match(pageRes.body, /id="autoSuccessEnabled"/);
  assert.match(pageRes.body, /id="autoSuccessMinutes"/);
  assert.match(pageRes.body, /id="fetchOperatorApiEnabled"/);
  assert.match(pageRes.body, /id="autoFetchOperatorMobileEnabled"/);
  assert.match(pageRes.body, /id="acceptWrongOperatorEnabled"/);
  assert.match(pageRes.body, /id="returnMarginApiResponseEnabled"/);
  assert.match(pageRes.body, /id="askOtpAfterDays"/);
  assert.match(pageRes.body, /id="decimalPoints"/);
  assert.ok(!/Company Email/i.test(pageRes.body));
  assert.ok(!/Company Mobile No/i.test(pageRes.body));
  assert.ok(!/Company WhatsApp No/i.test(pageRes.body));
});

test('Buyer API enforces Accept Wrong Operator, Decimal Points, and Return Margin settings', async () => {
  let activeSettings = {
    fetchOperatorApiEnabled: true,
    acceptWrongOperatorEnabled: false,
    returnMarginApiResponseEnabled: false,
    decimalPoints: 3,
    stopSameNumberAmountEnabled: false,
  };

  const mockDb = {
    connect: async () => ({
      query: async (sql) => {
        if (sql.includes('SELECT id, balance_minor FROM wallets')) {
          return { rowCount: 1, rows: [{ id: 'w-1', balance_minor: 50000n }] };
        }
        if (sql.includes('UPDATE wallets SET balance_minor = balance_minor +')) {
          return { rowCount: 1, rows: [{ balance_minor: 40200n }] };
        }
        if (sql.includes('INSERT INTO recharge_orders')) {
          return { rowCount: 1, rows: [{ id: 'ord-1', created_at: new Date() }] };
        }
        return { rowCount: 1, rows: [] };
      },
      release: () => {},
    }),
    query: async (sql) => {
      const q = String(sql).trim();
      if (q.includes("service_key = 'general'")) {
        return { rowCount: 1, rows: [{ is_enabled: true, config_ciphertext: JSON.stringify(activeSettings) }] };
      }
      if (q.includes('FROM users u')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'buyer-1',
            username: '9876543210',
            name: 'Buyer One',
            role: 'user',
            status: 'active',
            api_token: 'tok123',
            wallet_id: 'w-1',
            balance_minor: 50000n,
          }],
        };
      }
      if (q.includes('FROM operator_definitions')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'op-at',
            operator_name: 'Airtel',
            service_type: 'Mobile',
            operator_code: 'AT',
            minimum_amount_minor: 100n,
            maximum_amount_minor: 1000000n,
          }],
        };
      }
      if (q.includes('FROM buyer_margin_settings')) {
        return { rowCount: 1, rows: [{ id: 'bm-1', commission_percent: '2.00', margin_type: 'percent', with_gst: false }] };
      }
      if (q.includes('FROM recharge_orders')) return { rowCount: 0, rows: [] };
      return { rowCount: 0, rows: [] };
    },
  };

  let respCode = 0;
  let respBody = null;
  const service = createBuyerApiService({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    encryptMobile: (m) => Buffer.from(m),
    decryptMobile: (b) => b.toString(),
    decryptServiceConfig: (s) => JSON.parse(s),
    fetchOperatorLookup: async () => ({
      ok: true,
      operator: 'VI',
      operatorCode: 'VI',
      circle: 'Delhi',
      matchedOperator: { code: 'VI' },
    }),
    forwardRechargeToAdmin: async () => ({
      ok: true,
      status: 'SUCCESS',
      supplierTxnId: 'SUP1',
      operatorTxnId: 'OPT1',
      parsedData: { status: 'SUCCESS' },
      attempts: [],
    }),
    sendJson: (_res, code, body) => {
      respCode = code;
      respBody = body;
    },
    httpError: createHttpError,
  });

  // 1) acceptWrongOperatorEnabled=false, submitted AT vs Plan API VI => reject "wrong operator"
  await service.handleBuyerRecharge(
    { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } },
    {},
    new URL('http://localhost/webservices/api/recharge?api_token=tok123&number=9876543210&amount=100&operator=AT&ref_id=REF_WRONG_OP'),
  );
  assert.equal(respCode, 400);
  assert.equal(respBody.message, 'wrong operator');

  // 2) Toggle acceptWrongOperatorEnabled=true -> processes AT, formats to 3 decimal places, omits buyer_margin when returnMarginApiResponseEnabled=false
  activeSettings = {
    fetchOperatorApiEnabled: true,
    acceptWrongOperatorEnabled: true,
    returnMarginApiResponseEnabled: false,
    decimalPoints: 3,
    stopSameNumberAmountEnabled: false,
  };
  service.clearGeneralSettingsCache();

  await service.handleBuyerRecharge(
    { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } },
    {},
    new URL('http://localhost/webservices/api/recharge?api_token=tok123&number=9876543210&amount=100&operator=AT&ref_id=REF_ALLOW_WRONG_OP'),
  );
  assert.equal(respCode, 200);
  assert.equal(respBody.status, 'SUCCESS');
  assert.equal(respBody.operator, 'AT');
  assert.equal(respBody.closing_balance, '402.000');
  assert.equal(respBody.buyer_margin, undefined);
});

test('Auto Success marks pending orders AUTO SUCCESS and later supplier callback reconciles real OPID or reverses wallet on failure', async () => {
  const logs = [];
  const callbacks = [];
  const walletEntries = new Set();
  const state = {
    order: {
      id: 'ord-auto-1',
      user_id: 'buyer-1',
      status: 'pending',
      amount_minor: 10000n,
      margin_minor: 200n,
      idempotency_key: 'REF_AUTO_1',
      provider_reference: 'SUP_PENDING_1',
      operator_code: 'AT',
      mobile_number: '9876543210',
      buyer_margin_percent: 2.0,
      response_payload: {},
      callback_url: 'https://buyer.example.com/cb',
    },
    walletBalanceMinor: 40000n, // ₹500 - ₹100 pre-debited
  };

  async function runDbQuery(sql, params = []) {
    const q = String(sql).trim();
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
    if (q.includes('FROM recharge_orders ro') && q.includes("ro.status = 'pending'")) {
      return state.order.status === 'pending' ? { rowCount: 1, rows: [{ ...state.order }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM recharge_orders') && q.includes('FOR UPDATE SKIP LOCKED')) {
      return state.order.status === 'pending' ? { rowCount: 1, rows: [{ ...state.order }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM recharge_orders ro') && q.includes('FOR UPDATE')) {
      return { rowCount: 1, rows: [{ ...state.order }] };
    }
    if (q.startsWith('UPDATE recharge_orders') && q.includes("SET status = 'successful'") && q.includes("'AUTO SUCCESS'")) {
      state.order.status = 'successful';
      state.order.provider_reference = 'AUTO SUCCESS';
      state.order.response_payload = JSON.parse(params[1]);
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('UPDATE recharge_orders') && q.includes("SET status = 'successful'")) {
      state.order.status = 'successful';
      if (params[1]) state.order.provider_reference = params[1];
      state.order.response_payload = JSON.parse(params[3]);
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('UPDATE recharge_orders') && q.includes("SET status = 'failed'")) {
      state.order.status = 'failed';
      state.order.response_payload = JSON.parse(params[3]);
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('SELECT id, balance_minor FROM wallets')) {
      return { rowCount: 1, rows: [{ id: 'w-1', balance_minor: state.walletBalanceMinor }] };
    }
    if (q.startsWith('SELECT id FROM wallet_entries')) {
      return walletEntries.has(params[1]) ? { rowCount: 1, rows: [{ id: 'we-1' }] } : { rowCount: 0, rows: [] };
    }
    if (q.startsWith('INSERT INTO wallet_entries')) {
      const key = params[3];
      if (walletEntries.has(key)) return { rowCount: 0, rows: [] };
      walletEntries.add(key);
      return { rowCount: 1, rows: [{ id: `we-${walletEntries.size}` }] };
    }
    if (q.startsWith('UPDATE wallets SET balance_minor = balance_minor +')) {
      state.walletBalanceMinor += BigInt(params[0]);
      return { rowCount: 1, rows: [{ balance_minor: state.walletBalanceMinor }] };
    }
    if (q.startsWith('INSERT INTO recharge_order_logs')) {
      logs.push({ logType: params[3], rechargeId: params[1], status: params[7] });
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  }

  const db = {
    query: runDbQuery,
    connect: async () => ({ query: runDbQuery, release: () => {} }),
  };

  const getGeneralSettings = async () => ({
    autoSuccessEnabled: true,
    autoSuccessMinutes: 2,
    decimalPoints: 2,
    returnMarginApiResponseEnabled: true,
  });

  const dispatchBuyerCallback = async (arg) => {
    callbacks.push(arg.payload);
    return { ok: true };
  };

  // Step 1: Auto Success triggers on pending order
  const sweepRes = await processPendingAutoSuccess({ db, getGeneralSettings, dispatchBuyerCallback });
  assert.equal(sweepRes.processed, 1);
  assert.equal(state.order.status, 'successful');
  assert.equal(state.order.provider_reference, 'AUTO SUCCESS');
  assert.equal(state.walletBalanceMinor, 40200n); // credited ₹2 commission
  assert.equal(callbacks[0].opt_id, 'AUTO SUCCESS');
  assert.equal(callbacks[0].status, 'SUCCESS');

  // Step 2: Later backend supplier callback confirms SUCCESS with real OPID -> replaces AUTO SUCCESS without double commission!
  const recSucc = await reconcileSupplierOrderCallback({
    db,
    getGeneralSettings,
    dispatchBuyerCallback,
    orderLookupKey: 'REF_AUTO_1',
    mappedStatus: 'successful',
    incomingOpId: 'REAL_OP_9988',
    incomingPayload: { status: 'SUCCESS', opid: 'REAL_OP_9988' },
  });
  assert.equal(recSucc.orderUpdated, true);
  assert.equal(state.order.provider_reference, 'REAL_OP_9988');
  assert.equal(state.walletBalanceMinor, 40200n); // No double commission!
  assert.equal(callbacks[1].opt_id, 'REAL_OP_9988');
  assert.equal(callbacks[1].status, 'SUCCESS');

  // Step 3: Now test supplier FAILURE after AUTO SUCCESS -> reverses order to failed & restores wallet to exact pre-recharge ₹500 (50000n)
  const recFail = await reconcileSupplierOrderCallback({
    db,
    getGeneralSettings,
    dispatchBuyerCallback,
    orderLookupKey: 'REF_AUTO_1',
    mappedStatus: 'failed',
    incomingOpId: '',
    incomingPayload: { status: 'FAILED', reason: 'Operator timeout' },
  });
  assert.equal(recFail.orderUpdated, true);
  assert.equal(state.order.status, 'failed');
  assert.equal(state.walletBalanceMinor, 50000n); // 40200 + 10000 refund - 200 margin reversal = 50000!
  assert.equal(callbacks[2].status, 'FAILURE');
  assert.equal(callbacks[2].balance, '500.00');
  assert.ok(logs.some((l) => l.logType === 'AutoSuccess'));
  assert.ok(logs.some((l) => l.logType.includes('SupplierCallback')));
  assert.ok(logs.some((l) => l.logType.includes('UserCallback')));
});

test('Admin General Settings saves and renders liveRechargeRefreshSeconds and goodMorningMsgTime', async () => {
  let storedCipher = null;
  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.startsWith('SELECT') && q.includes("service_key = 'general'")) {
        if (!storedCipher) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [{ is_enabled: true, config_ciphertext: storedCipher }] };
      }
      if (q.startsWith('INSERT INTO admin_service_settings')) {
        storedCipher = params[0];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const page = createAdminGeneralSettingsPage({
    db,
    encryptServiceConfig: (obj) => JSON.stringify(obj),
    decryptServiceConfig: (str) => JSON.parse(str),
    invalidateGeneralSettingsCache: () => {},
    sendJson,
    httpError: createHttpError,
  });

  const saveRes = createMockResponse();
  await page.handleSaveAdminGeneralSettings({}, saveRes, {
    liveRechargeRefreshSeconds: 5,
    goodMorningMsgTime: '07:45',
  });
  assert.equal(saveRes.statusCode, 200);
  const parsed = JSON.parse(storedCipher);
  assert.equal(parsed.liveRechargeRefreshSeconds, 5);
  assert.equal(parsed.goodMorningMsgTime, '07:45');

  const pageRes = createMockResponse();
  await page.sendAdminGeneralSettingsPage({ id: 'adm-1', name: 'Admin' }, pageRes);
  assert.equal(pageRes.statusCode, 200);
  assert.match(pageRes.body, /id="liveRechargeRefreshSeconds"/);
  assert.match(pageRes.body, /value="5"/);
  assert.match(pageRes.body, /id="goodMorningMsgTime"/);
  assert.match(pageRes.body, /value="07:45"/);
});
