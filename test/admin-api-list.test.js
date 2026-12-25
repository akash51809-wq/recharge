'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createAdminApiListPage = require('../pages/admin-api-list');
const createAdminGeneralRoutingsPage = require('../pages/admin-general-routings');

function httpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function makeMockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers || {};
    },
    end(chunk) {
      if (chunk) this.body += String(chunk);
    },
  };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

test('Admin API List Page - Renders UI, Sidebar, Callback URLs, Balance, OpCodes, Toggle, Edit & Delete Controls', async () => {
  const apiId = '11111111-1111-4111-8111-111111111111';
  const opId = '22222222-2222-4222-8222-222222222222';

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('CREATE TABLE IF NOT EXISTS admin_api_connections')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM admin_api_connections')) {
        return {
          rowCount: 1,
          rows: [{
            id: apiId,
            name: 'Robotic Exchange Primary',
            short_name: 'Robotic Exchange Primary',
            callback_slug: 'robotic-exchange-primary',
            callback_url: '/CallBack/api/robotic-exchange-primary',
            source_type: 'template',
            template_name: 'Robotic Exchange',
            services: ['Mobile', 'DTH'],
            config: {
              balance: { url: 'https://api.vendor.example/balance', balanceKey: 'balance', parameters: [{ key: 'token', value: 't1' }] },
              recharge: { url: 'https://api.vendor.example/recharge', statusKey: 'status', successCodes: 'SUCCESS,1' },
              statusCheck: { url: 'https://api.vendor.example/status' },
              dispute: { url: 'https://api.vendor.example/dispute' },
              operatorCodes: { AT: 'AIR' },
            },
            alert_settings: { whatsappNumbers: '9999999999', stopRehitMessages: 'Wrong Number' },
            last_balance_value: '25400.50',
            last_balance_at: new Date().toISOString(),
            last_test_status: 'passed',
            is_active: true,
            created_at: new Date().toISOString(),
          }],
        };
      }
      if (sql.includes('FROM operator_definitions')) {
        return {
          rowCount: 1,
          rows: [{ id: opId, operator_name: 'Airtel', operator_code: 'AT', service_type: 'Mobile Recharge' }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendAdminApiListPage } = createAdminApiListPage({
    db: mockDb,
    executeStockApiCall: async () => ({ extractedBalance: '0' }),
    assertSafePublicUrl: async () => {},
    sendJson,
    httpError,
  });

  const res = makeMockResponse();
  await sendAdminApiListPage({ name: 'Demo Admin' }, res, new URLSearchParams(), '116.202.172.205');

  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, /API List - Admin Panel/);
  assert.match(res.body, /Configured APIs/);
  assert.match(res.body, /Whitelist IP: <code>116\.202\.172\.205<\/code>/);
  assert.match(res.body, /href="\/admin\/apis\/add"/);
  assert.match(res.body, /href="\/admin\/routings\/general"/);
  assert.match(res.body, /Robotic Exchange Primary/);
  assert.match(res.body, /\/CallBack\/api\/robotic-exchange-primary/);
  assert.match(res.body, /25400\.50/);
  assert.match(res.body, /OpCodes \(1\)/);
  assert.match(res.body, new RegExp(`data-toggle-api="${apiId}"`));
  assert.match(res.body, new RegExp(`data-delete-api="${apiId}"`));
});

test('Admin API List - Check Balance, Edit Endpoint Sync, OpCodes Save, Delete & Toggle -> General Routings Integration', async () => {
  const activeApiId = '11111111-1111-4111-8111-111111111111';
  const secondApiId = '66666666-6666-4666-8666-666666666666';
  const opId = '22222222-2222-4222-8222-222222222222';
  const userId = '33333333-3333-4333-8333-333333333333';
  const ruleId = '44444444-4444-4444-8444-444444444444';

  const apiStore = [
    {
      id: activeApiId,
      name: 'RoundPay Live',
      short_name: 'RoundPay Live',
      callback_slug: 'roundpay-live',
      callback_url: '/CallBack/api/roundpay-live',
      source_type: 'template',
      template_name: 'RoundPay',
      services: ['Mobile'],
      config: {
        balance: { url: 'https://api.roundpay.example/bal', requestType: 'GET', responseType: 'JSON', balanceKey: 'balance', parameters: [{ key: 'token', value: 'old_tok' }] },
        recharge: { url: 'https://api.roundpay.example/rch', statusKey: 'status', successCodes: 'SUCCESS,1', parameters: [] },
        statusCheck: { url: 'https://api.roundpay.example/sts', parameters: [] },
        dispute: { url: '', parameters: [] },
        operatorCodes: {},
      },
      alert_settings: { whatsappNumbers: '', stopRehitMessages: '' },
      last_balance_value: null,
      last_balance_at: null,
      last_test_status: 'pending',
      is_active: true,
      created_at: new Date().toISOString(),
    },
    {
      id: secondApiId,
      name: 'Backup API Inactive',
      short_name: 'Backup API Inactive',
      callback_slug: 'backup-api',
      callback_url: '/CallBack/api/backup-api',
      source_type: 'custom',
      template_name: null,
      services: ['Mobile'],
      config: {
        balance: { url: 'https://api.backup.example/bal', balanceKey: 'bal', parameters: [] },
        recharge: { url: 'https://api.backup.example/rch', parameters: [] },
        operatorCodes: {},
      },
      alert_settings: {},
      last_balance_value: '500',
      last_balance_at: new Date().toISOString(),
      last_test_status: 'passed',
      is_active: true,
      created_at: new Date().toISOString(),
    },
  ];

  let lastBalanceCallCfg = null;

  const sharedDb = {
    query: async (sql, params = []) => {
      if (sql.includes('CREATE TABLE IF NOT EXISTS')) return { rowCount: 0, rows: [] };
      if (sql.includes('ALTER TABLE admin_api_connections')) return { rowCount: 0, rows: [] };
      if (sql.includes('SELECT id, config FROM admin_api_connections WHERE id = $1')) {
        const row = apiStore.find((a) => a.id === params[0]);
        return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT id, config, alert_settings FROM admin_api_connections WHERE id = $1')) {
        const row = apiStore.find((a) => a.id === params[0]);
        return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('SET last_balance_value = $2')) {
        const row = apiStore.find((a) => a.id === params[0]);
        row.last_balance_value = params[1];
        row.last_test_status = 'passed';
        return { rowCount: 1, rows: [row] };
      }
      if (sql.includes('SET is_active = $2')) {
        const row = apiStore.find((a) => a.id === params[0]);
        if (!row) return { rowCount: 0, rows: [] };
        row.is_active = params[1];
        return { rowCount: 1, rows: [{ id: row.id, is_active: row.is_active }] };
      }
      if (sql.includes('SET name = $2, services = $3::jsonb')) {
        const row = apiStore.find((a) => a.id === params[0]);
        row.name = params[1];
        row.services = JSON.parse(params[2]);
        row.config = JSON.parse(params[3]);
        row.alert_settings = JSON.parse(params[4]);
        return { rowCount: 1, rows: [row] };
      }
      if (sql.includes('SET config = $2::jsonb')) {
        const row = apiStore.find((a) => a.id === params[0]);
        row.config = JSON.parse(params[1]);
        return { rowCount: 1, rows: [row] };
      }
      if (sql.includes('DELETE FROM admin_api_connections WHERE id = $1')) {
        const idx = apiStore.findIndex((a) => a.id === params[0]);
        if (idx === -1) return { rowCount: 0, rows: [] };
        apiStore.splice(idx, 1);
        return { rowCount: 1, rows: [{ id: params[0] }] };
      }
      if (sql.includes('FROM admin_api_connections')) {
        return { rowCount: apiStore.length, rows: apiStore };
      }
      if (sql.includes('FROM users WHERE role')) {
        return { rowCount: 1, rows: [{ id: userId, username: '101', name: 'Buyer One', business_name: 'Buyer One', user_type: 'API' }] };
      }
      if (sql.includes('FROM operator_definitions')) {
        return { rowCount: 1, rows: [{ id: opId, operator_name: 'Airtel', operator_code: 'AT', service_type: 'Mobile Recharge' }] };
      }
      if (sql.includes('FROM admin_general_routings')) {
        return {
          rowCount: 1,
          rows: [{
            id: ruleId,
            user_ids: [userId],
            operator_ids: [opId],
            circles: [],
            amounts_spec: '',
            routing_type: 'fail',
            primary_api_ids: [activeApiId, secondApiId],
            rehit_api_id: secondApiId,
            status: 'active',
            created_at: new Date().toISOString(),
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const apiListHandlers = createAdminApiListPage({
    db: sharedDb,
    executeStockApiCall: async (cfg) => {
      lastBalanceCallCfg = cfg;
      return { extractedBalance: '98765.43', status: 200, latencyMs: 112 };
    },
    assertSafePublicUrl: async () => {},
    sendJson,
    httpError,
  });

  const { sendAdminGeneralRoutingsPage } = createAdminGeneralRoutingsPage({
    db: sharedDb,
    sendJson,
    httpError,
  });

  // 1. Check balance
  const balRes = makeMockResponse();
  await apiListHandlers.handleCheckAdminApiBalance({}, balRes, activeApiId);
  assert.strictEqual(balRes.statusCode, 200);
  assert.strictEqual(JSON.parse(balRes.body).balance, '98765.43');
  assert.strictEqual(apiStore[0].last_balance_value, '98765.43');

  // 2. Edit API URLs with updated query params (ensuring query parameters sync cleanly!)
  const updRes = makeMockResponse();
  await apiListHandlers.handleUpdateAdminApiConnection({}, updRes, activeApiId, {
    name: 'RoundPay Renamed',
    services: ['Mobile', 'DTH'],
    balanceUrl: 'https://api.roundpay.example/bal?token=new_tok&user=55',
    balanceKey: 'bal',
    rechargeUrl: 'https://api.roundpay.example/rch?num={NUMBER}&amt={AMOUNT}',
    statusKey: 'status',
    successCodes: 'SUCCESS',
    statusCheckUrl: 'https://api.roundpay.example/sts?txid={TXID}',
    disputeUrl: '',
    whatsappNumbers: '8888888888',
    stopRehitMessages: 'Invalid Number',
  });
  assert.strictEqual(updRes.statusCode, 200);
  assert.strictEqual(apiStore[0].name, 'RoundPay Renamed');
  assert.strictEqual(apiStore[0].config.balance.url, 'https://api.roundpay.example/bal');
  assert.deepStrictEqual(apiStore[0].config.balance.parameters, [
    { key: 'token', value: 'new_tok' },
    { key: 'user', value: '55' },
  ]);
  // Verify {NUMBER} placeholder wasn't percent-encoded into %7BNUMBER%7D
  assert.deepStrictEqual(apiStore[0].config.recharge.parameters, [
    { key: 'num', value: '{NUMBER}' },
    { key: 'amt', value: '{AMOUNT}' },
  ]);

  // Verify subsequent balance check uses synced parameters
  await apiListHandlers.handleCheckAdminApiBalance({}, makeMockResponse(), activeApiId);
  assert.deepStrictEqual(lastBalanceCallCfg.parameters, [
    { key: 'token', value: 'new_tok' },
    { key: 'user', value: '55' },
  ]);

  // 3. Save OpCodes
  const opRes = makeMockResponse();
  await apiListHandlers.handleUpdateAdminApiOpcodes({}, opRes, activeApiId, {
    operatorCodes: { AT: 'AIR_NEW', JIO: 'JIO_NEW' },
  });
  assert.strictEqual(opRes.statusCode, 200);
  assert.deepStrictEqual(apiStore[0].config.operatorCodes, { AT: 'AIR_NEW', JIO: 'JIO_NEW' });

  // 4. Toggle second API to inactive & check General Routings dropdown + saved rule label behavior
  const togRes = makeMockResponse();
  await apiListHandlers.handleToggleAdminApiStatus({}, togRes, secondApiId, { isActive: false });
  assert.strictEqual(togRes.statusCode, 200);
  assert.strictEqual(apiStore[1].is_active, false);

  const routingRes = makeMockResponse();
  await sendAdminGeneralRoutingsPage({ name: 'Demo Admin' }, routingRes, new URLSearchParams());
  assert.strictEqual(routingRes.statusCode, 200);
  const modalHtml = routingRes.body.slice(routingRes.body.indexOf('id="routingModal"'));
  // Active API appears in Primary/Rehit dropdowns inside Routing modal
  assert.match(modalHtml, new RegExp(`<option value="${activeApiId}"[^>]*>RoundPay Renamed</option>`));
  // Inactive API does NOT appear in Routing modal assignment dropdowns...
  assert.doesNotMatch(modalHtml, new RegExp(`<option value="${secondApiId}"[^>]*>Backup API Inactive</option>`));
  // ...but STILL shows its real name inside existing saved routing table rows
  assert.match(routingRes.body, /Backup API Inactive/);

  // 5. Delete second API
  const delRes = makeMockResponse();
  await apiListHandlers.handleDeleteAdminApiConnection({}, delRes, secondApiId);
  assert.strictEqual(delRes.statusCode, 200);
  assert.strictEqual(apiStore.length, 1);
});
