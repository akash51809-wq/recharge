'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminRechargeRouter = require('../lib/admin-recharge-router');
const createAdminRechargeReportPage = require('../pages/admin-recharge-report');
const { processPendingAutoSuccess } = require('../lib/auto-success-service');
const { extractValueByPath } = require('../lib/stock-api-helper');

test('Admin Recharge Router: fail mode hits Primary 1 then fails over to Primary 2 and Rehit API', async () => {
  const api1Id = '11111111-1111-4111-8111-111111111111';
  const api2Id = '22222222-2222-4222-8222-222222222222';
  const rehitId = '33333333-3333-4333-8333-333333333333';
  const ruleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const opId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  const apis = [
    {
      id: api1Id,
      name: 'API One',
      source_type: 'template',
      is_active: true,
      alert_settings: { stopRehitMessages: 'Invalid Number#Insufficient Balance' },
      config: {
        operatorCodes: { AT: 'AT1' },
        recharge: {
          url: 'https://api1.example.com/rech?num={NUMBER}&op={OPCODE}&amt={AMOUNT}&tx={TXNID}',
          requestType: 'GET',
          statusKey: 'STATUS',
          successCodes: '1',
          pendingCodes: '2',
          failedCodes: '3',
          supplierIdKey: 'ORDERID',
          operatorIdKey: 'OPTRANSID',
        },
      },
    },
    {
      id: api2Id,
      name: 'API Two',
      source_type: 'other',
      is_active: true,
      alert_settings: {},
      config: {
        operatorCodes: { AT: 'AIRTEL_2' },
        recharge: {
          url: 'https://api2.example.com/pay',
          requestType: 'POST',
          parameters: [
            { key: 'mobile', value: '{NUMBER}' },
            { key: 'op', value: '{OPCODE}' },
            { key: 'amt', value: '{AMOUNT}' },
          ],
          statusKey: 'status',
          successCodes: 'SUCCESS,1',
          pendingCodes: 'PENDING,2',
          failedCodes: 'FAILED,3',
          supplierIdKey: 'txnid',
          operatorIdKey: 'opid',
        },
      },
    },
    {
      id: rehitId,
      name: 'Rehit API',
      source_type: 'other',
      is_active: true,
      alert_settings: {},
      config: {
        recharge: {
          url: 'https://rehit.example.com/hit?m={NUMBER}&a={AMOUNT}',
          requestType: 'GET',
          statusKey: 'status',
          successCodes: 'SUCCESS',
          failedCodes: 'FAILED',
        },
      },
    },
  ];

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_general_routings')) {
        return {
          rowCount: 1,
          rows: [{
            id: ruleId,
            user_ids: [userId],
            operator_ids: [opId],
            circles: ['Delhi'],
            amounts_spec: '100-500',
            routing_type: 'fail',
            primary_api_ids: [api1Id, api2Id],
            rehit_api_id: rehitId,
            rotation_index: 0,
            status: 'active',
          }],
        };
      }
      if (q.includes('FROM admin_api_connections')) {
        const ids = Array.isArray(params[0]) ? params[0] : apis.map((a) => a.id);
        return { rowCount: apis.length, rows: apis.filter((a) => ids.includes(a.id)) };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const hitUrls = [];
  const router = createAdminRechargeRouter({
    db,
    extractValueByPath,
    executeStockApiCall: async (cfg) => {
      hitUrls.push({ url: cfg.url, method: cfg.requestType, params: cfg.parameters });
      if (cfg.url.includes('api1.example.com')) {
        return {
          ok: true,
          status: 200,
          latencyMs: 35,
          finalUrl: cfg.url,
          rawText: '{"STATUS":"3","MESSAGE":"Operator Down"}',
          parsedData: { STATUS: '3', MESSAGE: 'Operator Down' },
        };
      }
      if (cfg.url.includes('api2.example.com')) {
        return {
          ok: true,
          status: 200,
          latencyMs: 42,
          finalUrl: cfg.url,
          rawText: '{"status":"SUCCESS","txnid":"SUP22","opid":"OPT8899"}',
          parsedData: { status: 'SUCCESS', txnid: 'SUP22', opid: 'OPT8899' },
        };
      }
      return { ok: false, status: 500, rawText: '' };
    },
  });

  const res = await router.forwardRechargeToAdmin({
    rechargeData: {
      buyerId: userId,
      operatorId: opId,
      operatorName: 'Airtel',
      operatorCode: 'AT',
      circleName: 'Delhi',
      circle: 'Delhi',
      number: '9876543210',
      amount: '199.00',
      txnid: 'TXN100',
      refId: 'REF100',
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'SUCCESS');
  assert.equal(res.apiName, 'API Two');
  assert.equal(res.supplierTxnId, 'SUP22');
  assert.equal(res.operatorTxnId, 'OPT8899');
  assert.equal(hitUrls.length, 2);
  assert.match(hitUrls[0].url, /op=AT1/);
  assert.equal(hitUrls[1].method, 'POST');
  assert.equal(hitUrls[1].params.find((p) => p.key === 'op').value, 'AIRTEL_2');
  assert.equal(res.attempts.length, 2);
  assert.equal(res.attempts[0].status, 'FAILURE');
  assert.equal(res.attempts[1].status, 'SUCCESS');
});

test('Admin Recharge Router: stopRehitMessages stops failover, and one_by_one rotates across primary APIs', async () => {
  const api1Id = '11111111-1111-4111-8111-111111111111';
  const api2Id = '22222222-2222-4222-8222-222222222222';
  const ruleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let rotationIdx = 0;

  const apis = [
    {
      id: api1Id,
      name: 'Alpha API',
      is_active: true,
      alert_settings: { stopRehitMessages: 'Invalid Number#Wrong Operator' },
      config: {
        recharge: {
          url: 'https://alpha.example.com/pay?num={NUMBER}',
          requestType: 'GET',
          statusKey: 'status',
          successCodes: 'SUCCESS',
          failedCodes: 'FAILED',
        },
      },
    },
    {
      id: api2Id,
      name: 'Beta API',
      is_active: true,
      alert_settings: {},
      config: {
        recharge: {
          url: 'https://beta.example.com/pay?num={NUMBER}',
          requestType: 'GET',
          statusKey: 'status',
          successCodes: 'SUCCESS',
          failedCodes: 'FAILED',
        },
      },
    },
  ];

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.startsWith('SELECT id, user_ids')) {
        return {
          rowCount: 1,
          rows: [{
            id: ruleId,
            user_ids: [],
            operator_ids: [],
            circles: [],
            amounts_spec: '',
            routing_type: 'one_by_one',
            primary_api_ids: [api1Id, api2Id],
            rehit_api_id: null,
            rotation_index: rotationIdx,
            status: 'active',
          }],
        };
      }
      if (q.startsWith('UPDATE admin_general_routings')) {
        rotationIdx += 1;
        return { rowCount: 1, rows: [{ rotation_index: rotationIdx }] };
      }
      if (q.includes('FROM admin_api_connections')) {
        const ids = Array.isArray(params[0]) ? params[0] : apis.map((a) => a.id);
        return { rowCount: apis.length, rows: apis.filter((a) => ids.includes(a.id)) };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  let mockFailStop = false;
  const calledApis = [];
  const router = createAdminRechargeRouter({
    db,
    extractValueByPath,
    executeStockApiCall: async (cfg) => {
      calledApis.push(cfg.url);
      if (mockFailStop && cfg.url.includes('alpha.example.com')) {
        return {
          ok: true,
          status: 200,
          finalUrl: cfg.url,
          rawText: '{"status":"FAILED","message":"Invalid Number entered"}',
          parsedData: { status: 'FAILED', message: 'Invalid Number entered' },
        };
      }
      return {
        ok: true,
        status: 200,
        finalUrl: cfg.url,
        rawText: '{"status":"SUCCESS","txnid":"OK1","opid":"OP1"}',
        parsedData: { status: 'SUCCESS', txnid: 'OK1', opid: 'OP1' },
      };
    },
  });

  // Txn 1 -> Alpha API
  const t1 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '10', operatorCode: 'AT', txnid: 'T1' } });
  assert.equal(t1.apiName, 'Alpha API');

  // Txn 2 -> Beta API (rotated 1-by-1!)
  const t2 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '10', operatorCode: 'AT', txnid: 'T2' } });
  assert.equal(t2.apiName, 'Beta API');

  // Txn 3 -> Alpha API again, returning Stop Rehit message -> stops without trying another API
  mockFailStop = true;
  const t3 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '10', operatorCode: 'AT', txnid: 'T3' } });
  assert.equal(t3.ok, false);
  assert.equal(t3.stopRehit, true);
  assert.equal(calledApis.length, 3);
});

test('Admin Recharge Router: Pending Limit skips full API, handles Instant Fail & Manual, and triggers After Pending API', async () => {
  const api1Id = '11111111-1111-4111-8111-111111111111';
  const api2Id = '22222222-2222-4222-8222-222222222222';
  const afterId = '33333333-3333-4333-8333-333333333333';
  const ruleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const apis = [
    { id: api1Id, name: 'API One', is_active: true, alert_settings: {}, config: { recharge: { url: 'https://api1.example.com/p', requestType: 'GET' } } },
    { id: api2Id, name: 'API Two', is_active: true, alert_settings: {}, config: { recharge: { url: 'https://api2.example.com/p', requestType: 'GET' } } },
    { id: afterId, name: 'After Pending API', is_active: true, alert_settings: {}, config: { recharge: { url: 'https://after.example.com/p', requestType: 'GET' } } },
  ];

  let pendingCounts = [{ api_id: api1Id, pending_count: 3 }, { api_id: api2Id, pending_count: 0 }];
  let currentRule = {
    id: ruleId,
    user_ids: [],
    operator_ids: [],
    circles: [],
    amounts_spec: '',
    routing_type: 'pending',
    primary_api_configs: [
      { apiId: api1Id, pendingLimit: 3 },
      { apiId: api2Id, pendingLimit: 2 },
    ],
    rehit_api_target: null,
    after_pending_api_target: afterId,
    rotation_index: 0,
    status: 'active',
  };

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_general_routings')) {
        return { rowCount: 1, rows: [currentRule] };
      }
      if (q.includes('FROM recharge_orders')) {
        return { rowCount: pendingCounts.length, rows: pendingCounts };
      }
      if (q.includes('FROM admin_api_connections')) {
        const ids = Array.isArray(params[0]) ? params[0] : apis.map((a) => a.id);
        return { rowCount: apis.length, rows: apis.filter((a) => ids.includes(a.id)) };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const hits = [];
  const router = createAdminRechargeRouter({
    db,
    extractValueByPath,
    executeStockApiCall: async (cfg) => {
      hits.push(cfg.url);
      return {
        ok: true,
        status: 200,
        finalUrl: cfg.url,
        rawText: '{"status":"SUCCESS","txnid":"OK","opid":"OP"}',
        parsedData: { status: 'SUCCESS', txnid: 'OK', opid: 'OP' },
      };
    },
  });

  // 1) API One is at limit (3/3), so it skips straight to API Two!
  const r1 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '99' } });
  assert.equal(r1.status, 'SUCCESS');
  assert.equal(r1.apiName, 'API Two');

  // 2) Both API One & API Two are full -> routes to After Pending API!
  pendingCounts = [{ api_id: api1Id, pending_count: 3 }, { api_id: api2Id, pending_count: 2 }];
  const r2 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '99' } });
  assert.equal(r2.status, 'SUCCESS');
  assert.equal(r2.apiName, 'After Pending API');

  // 3) Instant Fail target fails immediately without calling HTTP
  const prevHitCount = hits.length;
  currentRule = {
    ...currentRule,
    primary_api_configs: [{ apiId: '__INSTANT_FAIL__', pendingLimit: null }],
    after_pending_api_target: null,
  };
  const r3 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '99' } });
  assert.equal(r3.ok, false);
  assert.equal(r3.instantFail, true);
  assert.equal(r3.apiName, 'Instant Fail');
  assert.equal(hits.length, prevHitCount);

  // 4) Manual target returns PENDING with apiName = 'Manual' & isManual = true without calling HTTP
  currentRule = {
    ...currentRule,
    primary_api_configs: [{ apiId: '__MANUAL__', pendingLimit: null }],
  };
  const r4 = await router.forwardRechargeToAdmin({ rechargeData: { number: '9876543210', amount: '99' } });
  assert.equal(r4.ok, true);
  assert.equal(r4.status, 'PENDING');
  assert.equal(r4.isManual, true);
  assert.equal(r4.apiName, 'Manual');
  assert.equal(hits.length, prevHitCount);
});

test('Manual recharge orders skip Auto-Success and Admin can manually mark Success (S) or Fail (F) with callbacks', async () => {
  // 1) Auto-Success query must exclude is_manual = true
  let capturedAutoSql = '';
  await processPendingAutoSuccess({
    db: {
      query: async (sql) => {
        capturedAutoSql = String(sql);
        return { rowCount: 0, rows: [] };
      },
    },
    getGeneralSettings: async () => ({ autoSuccessEnabled: true, autoSuccessMinutes: 1 }),
  });
  assert.match(capturedAutoSql, /is_manual/);

  // 2) Admin Recharge Report manual Success & Fail handlers
  let walletBal = 50000n; // ₹500.00
  let orderStatus = 'pending';
  let orderProviderRef = null;
  const callbacks = [];

  const mockOrder = {
    id: 'ord-manual-1',
    user_id: 'usr-1',
    amount_minor: 10000n, // ₹100.00
    cost_minor: 10000n,
    margin_minor: 300n, // ₹3.00
    buyer_margin_percent: 3,
    operator_code: 'AT',
    mobile_number: '9876543210',
    status: 'pending',
    idempotency_key: 'CLIENT_REF_1',
    provider_reference: null,
    response_payload: { api_name: 'Manual', is_manual: true },
  };

  const client = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (q.includes('FROM recharge_orders') && q.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [{ ...mockOrder, status: orderStatus, provider_reference: orderProviderRef }] };
      }
      if (q.includes('FROM wallets') && q.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [{ id: 'wal-1', balance_minor: walletBal }] };
      }
      if (q.includes('FROM wallet_entries')) {
        return { rowCount: 0, rows: [] };
      }
      if (q.startsWith('UPDATE wallets SET balance_minor')) {
        walletBal = BigInt(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith('UPDATE recharge_orders')) {
        if (q.includes("status = 'successful'")) {
          orderStatus = 'successful';
          orderProviderRef = params[0];
        } else if (q.includes("status = 'failed'")) {
          orderStatus = 'failed';
        }
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
    release: () => {},
  };

  let lastJson = null;
  const reportPage = createAdminRechargeReportPage({
    db: {
      connect: async () => client,
      query: async (sql) => {
        const q = String(sql).trim();
        if (q.includes('SELECT callback_url FROM users')) {
          return { rowCount: 1, rows: [{ callback_url: 'https://buyer.example.com/cb' }] };
        }
        if (q.includes('FROM recharge_orders r')) {
          return { rowCount: 1, rows: [{ ...mockOrder, callback_url: 'https://buyer.example.com/cb', balance_minor: walletBal }] };
        }
        return { rowCount: 0, rows: [] };
      },
    },
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    decryptMobile: (v) => String(v || ''),
    sendJson: (_res, code, body) => { lastJson = { code, body }; },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
    dispatchBuyerCallback: async (arg) => { callbacks.push(arg.payload); },
  });

  // Mark pending Manual recharge as Success -> credits ₹3 margin & fires SUCCESS callback
  await reportPage.handleMarkSuccess(
    {},
    {},
    { orderId: 'ord-manual-1', opeId: 'OP_MAN_99', reason: 'Confirmed by Admin' },
    { id: 'adm-1' },
  );
  assert.equal(lastJson.code, 200);
  assert.equal(orderStatus, 'successful');
  assert.equal(orderProviderRef, 'OP_MAN_99');
  assert.equal(walletBal, 50300n);
  assert.equal(callbacks[0].status, 'SUCCESS');
  assert.equal(callbacks[0].operatorId, 'OP_MAN_99');

  // Now test Fail & Refund on a pending Manual order
  orderStatus = 'pending';
  walletBal = 40000n;
  await reportPage.handleMarkFailed(
    {},
    {},
    { orderId: 'ord-manual-1', reason: 'Operator timeout manual fail' },
    { id: 'adm-1' },
  );
  assert.equal(lastJson.code, 200);
  assert.equal(orderStatus, 'failed');
  assert.equal(walletBal, 50000n); // ₹100 refunded!
  assert.equal(callbacks[1].status, 'FAILURE');
});
