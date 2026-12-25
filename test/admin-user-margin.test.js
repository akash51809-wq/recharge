'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createAdminUserListPage = require('../pages/admin-user-list');
const createAdminUserMarginPage = require('../pages/admin-user-margin');
const createUserMyMarginPage = require('../pages/user-my-margin');

function httpError(msg, statusCode = 400) {
  const err = new Error(msg);
  err.statusCode = statusCode;
  return err;
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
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

test('Admin Users List includes Margin button linking to /admin/users/:id/margin', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const mockDb = {
    query: async (sql) => {
      if (sql.includes('COUNT(*)::int')) return { rowCount: 1, rows: [{ total: 1 }] };
      if (sql.includes('FROM users u')) {
        return {
          rowCount: 1,
          rows: [{
            id: uid,
            username: '9876543210',
            name: 'Buyer One',
            business_name: 'Buyer Firm',
            email: 'buyer@example.com',
            phone_ciphertext: null,
            address: 'Delhi',
            city: 'Delhi',
            state: 'Delhi',
            pincode: '110001',
            status: 'active',
            created_at: new Date().toISOString(),
            balance_minor: '50000',
            parent_name: null,
            parent_username: null,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendAdminUserListPage } = createAdminUserListPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    decryptMobile: () => '9876543210',
    normalizeIndianMobile: (v) => v,
    lookupMobile: (v) => v,
  });

  const res = makeMockResponse();
  await sendAdminUserListPage({ role: 'admin', username: 'admin' }, res, new URLSearchParams());
  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, new RegExp(`href="/admin/users/${uid}/margin"`));
  assert.match(res.body, /title="Set Operator Margin"/);
});

test('Admin User Margin Page - Renders Mobile/DTH filters, all operators, % default, Save/Reset & syncs to User My Margin read-only view', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const op1 = '22222222-2222-4222-8222-222222222222';
  const op2 = '33333333-3333-4333-8333-333333333333';
  const op3 = '44444444-4444-4444-8444-444444444444';

  const operators = [
    { id: op1, operator_name: 'Airtel', operator_code: 'AT', service_type: 'Mobile Recharge', status: 'active' },
    { id: op2, operator_name: 'Tata Play', operator_code: 'TP', service_type: 'DTH', status: 'active' },
    { id: op3, operator_name: 'Jio', operator_code: 'JIO', service_type: 'Mobile Recharge', status: 'active' },
  ];
  const marginStore = [
    { id: 'aaaa1111-1111-4111-8111-111111111111', user_id: uid, operator_id: op1, circle_name: 'All', amount_type: 'all', commission_percent: '2.5000', margin_type: 'percent', is_active: true, deleted_at: null, required_min_roffer_minor: 0 },
  ];

  const runSql = async (sql, params = []) => {
    if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
      return { rowCount: 1, rows: [{ id: uid, username: '9876543210', name: 'Buyer One', business_name: 'Buyer Firm', user_type: 'API', status: 'active' }] };
    }
    if (sql.includes('FROM operator_definitions')) {
      return { rowCount: operators.length, rows: operators };
    }
    if (sql.includes('SELECT DISTINCT circle_name')) {
      return { rowCount: 1, rows: [{ circle_name: 'All' }] };
    }
    if (sql.includes('FROM buyer_margin_settings m')) {
      const active = marginStore.filter((m) => !m.deleted_at && m.is_active).map((m) => {
        const op = operators.find((o) => o.id === m.operator_id);
        return { ...m, operator_name: op?.operator_name, operator_code: op?.operator_code, service_type: op?.service_type };
      });
      return { rowCount: active.length, rows: active };
    }
    if (sql.includes('FROM buyer_margin_settings') && sql.includes('WHERE user_id = $1 AND operator_id = $2')) {
      const found = marginStore.filter((m) => m.user_id === params[0] && m.operator_id === params[1] && !m.deleted_at);
      return { rowCount: found.length, rows: found };
    }
    if (sql.includes('FROM buyer_margin_settings') && sql.includes('WHERE user_id = $1')) {
      const active = marginStore.filter((m) => m.user_id === params[0] && !m.deleted_at);
      return { rowCount: active.length, rows: active };
    }
    if (sql.includes('UPDATE buyer_margin_settings SET deleted_at')) {
      const target = marginStore.find((m) => m.id === params[0]);
      if (target) { target.deleted_at = new Date().toISOString(); target.is_active = false; }
      return { rowCount: target ? 1 : 0, rows: [] };
    }
    if (sql.includes('UPDATE buyer_margin_settings') && sql.includes('SET commission_percent')) {
      const target = marginStore.find((m) => m.id === params[2]);
      if (target) {
        target.commission_percent = params[0];
        target.margin_type = params[1];
        target.is_active = true;
      }
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes('INSERT INTO buyer_margin_settings')) {
      marginStore.push({
        id: `bbbb2222-2222-4222-8222-00000000000${marginStore.length + 1}`,
        user_id: params[0],
        operator_id: params[1],
        circle_name: 'All',
        amount_type: 'all',
        commission_percent: params[2],
        margin_type: params[3],
        operator_code: params[4],
        is_active: true,
        deleted_at: null,
        required_min_roffer_minor: 0,
      });
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  };

  const mockDb = {
    query: runSql,
    connect: async () => ({
      query: runSql,
      release: () => {},
    }),
  };

  const { sendAdminUserMarginPage, handleSaveAdminUserMargins } = createAdminUserMarginPage({ db: mockDb, sendJson, httpError });

  // 1. Render Admin User Margin page
  const pageRes = makeMockResponse();
  await sendAdminUserMarginPage({ name: 'Admin' }, pageRes, uid, new URLSearchParams());
  assert.strictEqual(pageRes.statusCode, 200);
  assert.match(pageRes.body, /id="umServiceFilter"/);
  assert.match(pageRes.body, /<option value="Mobile"[^>]*>Mobile<\/option>/);
  assert.match(pageRes.body, /<option value="DTH"[^>]*>DTH<\/option>/);
  assert.match(pageRes.body, /Airtel/);
  assert.match(pageRes.body, /Tata Play/);
  assert.match(pageRes.body, /Jio/);
  assert.match(pageRes.body, /<option value="percent" selected>%<\/option>/);
  assert.match(pageRes.body, /id="btnSaveMargins"/);
  assert.match(pageRes.body, /id="btnResetMargins"/);

  // 2. Save margins (modify Airtel -> 3.10%, add Tata Play -> 4.00%, leave Jio blank)
  const saveRes = makeMockResponse();
  await handleSaveAdminUserMargins({}, saveRes, uid, {
    margins: [
      { operatorId: op1, operatorCode: 'AT', marginType: 'percent', apiMargin: '3.10' },
      { operatorId: op2, operatorCode: 'TP', marginType: 'percent', apiMargin: '4.00' },
      { operatorId: op3, operatorCode: 'JIO', marginType: 'percent', apiMargin: '' },
    ],
  });
  assert.strictEqual(saveRes.statusCode, 200);
  const saveBody = JSON.parse(saveRes.body);
  assert.strictEqual(saveBody.ok, true);
  assert.strictEqual(saveBody.savedCount, 2);

  // 3. Verify reflected immediately on User Panel /reports/my-margin as read-only
  const { sendUserMyMarginPage } = createUserMyMarginPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
  });
  const myMarginRes = makeMockResponse();
  await sendUserMyMarginPage({ id: uid, name: 'Buyer One', username: '9876543210' }, myMarginRes, new URLSearchParams());
  assert.strictEqual(myMarginRes.statusCode, 200);
  assert.match(myMarginRes.body, /Read-Only View/);
  assert.match(myMarginRes.body, /3\.1%/);
  assert.match(myMarginRes.body, /4%/);
  assert.doesNotMatch(myMarginRes.body, /data-api-margin/);
  assert.doesNotMatch(myMarginRes.body, /btnSaveMargins/);
});
