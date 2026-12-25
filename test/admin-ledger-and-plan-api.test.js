'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminFundTransferPage = require('../pages/admin-fund-transfer');
const createAdminBankListPage = require('../pages/admin-bank-list');
const createAdminAccountsLedgerPage = require('../pages/admin-accounts-ledger');
const createAdminPlanApiPage = require('../pages/admin-plan-api');
const { resolveSwitchedPlanApi } = require('../lib/plan-api-service');

const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const PLAN_API_ID = '44444444-4444-4444-8444-444444444444';

test('Fund Transfer page removes external quick filter box and embeds filter inside Choose User dropdown', async () => {
  const { sendAdminFundTransferPage } = createAdminFundTransferPage({
    db: {
      query: async (sql) => {
        if (String(sql).includes('FROM users u')) {
          return {
            rows: [{ id: USER_ID, username: 'ravi01', name: 'Ravi', business_name: 'Ravi Store', email: '', status: 'active', balance_minor: '12500' }],
          };
        }
        return { rows: [] };
      },
    },
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await sendAdminFundTransferPage({ id: ADMIN_ID, name: 'Admin' }, { writeHead: () => {}, end: (o) => { html = String(o); } });
  assert.ok(!html.includes('id="ftUserQuickFilter"'), 'External filter box removed');
  assert.ok(html.includes('id="ftUserComboTrigger"') && html.includes('id="ftUserSearchInput"'), 'Filter sits inside Choose User dropdown');
});

test('Manage Bank Detail renders uploaded bank logo with cache buster and hides system-generated SVG when no logo exists', async () => {
  const { sendAdminBankListPage } = createAdminBankListPage({
    db: {
      query: async () => ({
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            bank_name: 'Uploaded Bank',
            branch_name: 'Main',
            account_holder: 'Co',
            account_number: '111222',
            ifsc_code: 'HDFC0001',
            billing_info: '24x7',
            cash_deposit_charges: 0,
            upi_id: '',
            qr_image_url: '',
            bank_logo_url: '',
            has_logo_data: true,
            has_qr_data: false,
            is_active: true,
            updated_at: '2026-12-25T09:00:00Z',
          },
          {
            id: '22222222-2222-4222-8222-222222222222',
            bank_name: 'Blank Bank',
            branch_name: 'City',
            account_holder: 'Co',
            account_number: '333444',
            ifsc_code: 'SBIN0001',
            billing_info: '24x7',
            cash_deposit_charges: 0,
            upi_id: '',
            qr_image_url: '',
            bank_logo_url: '',
            has_logo_data: false,
            has_qr_data: false,
            is_active: true,
            updated_at: '2026-12-25T09:00:00Z',
          },
        ],
      }),
    },
  });

  let html = '';
  await sendAdminBankListPage({ id: ADMIN_ID, name: 'Admin' }, { writeHead: () => {}, end: (o) => { html = String(o); } });
  assert.ok(html.includes('/api/bank-logo/11111111-1111-4111-8111-111111111111?v='), 'Shows uploaded bank logo with version param');
  assert.ok(!html.includes('/api/bank-logo/22222222-2222-4222-8222-222222222222'), 'Does not request system-generated SVG for bank without logo');
  assert.ok(html.includes('No Logo'), 'Shows No Logo text when bank has no uploaded logo');
});

test('Admin Accounts Ledger computes Quick View summary, Detail entries, and Excel download', async () => {
  const mockDb = {
    query: async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT id, username, name')) {
        return { rows: [{ id: USER_ID, username: 'ravi01', name: 'Ravi', business_name: 'Ravi Telecom' }] };
      }
      if (q.includes('AS opening_minor')) {
        return { rows: [{ opening_minor: '100000' }] }; // ₹1000.00 Cr
      }
      if (q.includes('FROM wallet_entries w')) {
        return {
          rows: [
            { id: 'e1', user_id: USER_ID, amount_minor: '50000', entry_type: 'credit', reference_type: 'fund_request', description: 'Fund Transfer', created_at: '2026-12-25T06:00:00Z', username: 'ravi01', name: 'Ravi', business_name: 'Ravi Telecom' },
            { id: 'e2', user_id: USER_ID, amount_minor: '19900', entry_type: 'debit', reference_type: 'recharge_order', description: 'Recharge Debit', created_at: '2026-12-25T07:00:00Z', username: 'ravi01', name: 'Ravi', business_name: 'Ravi Telecom' },
            { id: 'e3', user_id: USER_ID, amount_minor: '400', entry_type: 'credit', reference_type: 'buyer_margin', description: 'Margin', created_at: '2026-12-25T07:00:01Z', username: 'ravi01', name: 'Ravi', business_name: 'Ravi Telecom' },
          ],
        };
      }
      if (q.includes('FROM recharge_orders r')) {
        return { rows: [{ cnt: 1, gross_minor: '19900', order_margin_minor: '400' }] };
      }
      if (q.includes('balance_minor FROM wallets')) {
        return { rows: [{ balance_minor: '130500' }] };
      }
      return { rows: [] };
    },
  };

  const { sendAdminAccountsLedgerPage } = createAdminAccountsLedgerPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
  });

  // 1. Quick View
  let summaryHtml = '';
  await sendAdminAccountsLedgerPage(
    { id: ADMIN_ID, name: 'Admin' },
    { writeHead: () => {}, end: (o) => { summaryHtml = String(o); } },
    new URLSearchParams(`fromDate=2026-12-25&toDate=2026-12-25&userId=${USER_ID}&view=summary`),
  );
  assert.ok(summaryHtml.includes('Opening Balance') && summaryHtml.includes('1000.00 (Cr)'));
  assert.ok(summaryHtml.includes('Purchase') && summaryHtml.includes('+₹500.00'));
  assert.ok(summaryHtml.includes('Recharge Value') && summaryHtml.includes('₹199.00'));
  assert.ok(summaryHtml.includes('Earn Commission') && summaryHtml.includes('+₹4.00'));
  assert.ok(summaryHtml.includes('Total Debit') && summaryHtml.includes('-₹199.00'));
  assert.ok(summaryHtml.includes('Total Credit') && summaryHtml.includes('+₹504.00'));
  assert.ok(summaryHtml.includes('id="alClosingBalVal">₹1305.00 (Cr)<'), 'Closing = 1000 + 504 - 199 = 1305.00');

  // 2. Detail View
  let detailHtml = '';
  await sendAdminAccountsLedgerPage(
    { id: ADMIN_ID, name: 'Admin' },
    { writeHead: () => {}, end: (o) => { detailHtml = String(o); } },
    new URLSearchParams(`fromDate=2026-12-25&toDate=2026-12-25&userId=${USER_ID}&view=detail`),
  );
  assert.ok(detailHtml.includes('Detailed Ledger Statement') && detailHtml.includes('Commission / Margin Earned') && detailHtml.includes('₹1305.00 (Cr)'));

  // 3. Excel Download
  let xlHeaders = null;
  let xlBody = '';
  await sendAdminAccountsLedgerPage(
    { id: ADMIN_ID, name: 'Admin' },
    { writeHead: (_c, h) => { xlHeaders = h; }, end: (o) => { xlBody = String(o); } },
    new URLSearchParams(`fromDate=2026-12-25&toDate=2026-12-25&userId=${USER_ID}&download=excel`),
  );
  assert.ok(xlHeaders['content-type'].includes('application/vnd.ms-excel'));
  assert.ok(xlBody.includes('Account Ledger Summary') && xlBody.includes('1305.00 (Cr)'));
});

test('Plan API page parses PDF/text documentation, saves Plan API, configures 5-service switching, and resolves active API', async () => {
  const storedApis = [];
  let switchingCipher = null;

  const mockDb = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.startsWith('CREATE TABLE') || q.startsWith('CREATE INDEX')) return { rowCount: 0, rows: [] };
      if (q.includes('SELECT COUNT(*)::int AS cnt FROM admin_plan_apis')) {
        return { rows: [{ cnt: storedApis.length }] };
      }
      if (q.includes('FROM admin_service_settings WHERE service_key')) {
        if (q.includes('plan_api_switching') && switchingCipher) {
          return { rowCount: 1, rows: [{ config_ciphertext: switchingCipher }] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (q.startsWith('INSERT INTO admin_plan_apis')) {
        const rec = {
          id: PLAN_API_ID,
          name: params[0],
          base_domain: params[1],
          request_type: params[2],
          auth_fields: JSON.parse(params[3]),
          credentials_ciphertext: params[4],
          endpoints: JSON.parse(params[5]),
          is_active: true,
        };
        storedApis.push(rec);
        return { rowCount: 1, rows: [{ id: rec.id, name: rec.name }] };
      }
      if (q.startsWith('SELECT id, name, base_domain')) {
        return { rowCount: storedApis.length, rows: storedApis };
      }
      if (q.includes('FROM admin_plan_apis') && q.includes('WHERE id = $1')) {
        const match = storedApis.find((a) => a.id === params[0]);
        return { rowCount: match ? 1 : 0, rows: match ? [match] : [] };
      }
      if (q.includes('FROM admin_plan_apis') && q.includes('WHERE id::text = $1')) {
        const match = storedApis.find((a) => a.id === params[0]);
        return { rowCount: match ? 1 : 0, rows: match ? [match] : [] };
      }
      if (q.startsWith('INSERT INTO admin_service_settings')) {
        switchingCipher = params[0];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  let status = 0;
  let jsonBody = null;
  const {
    sendAdminPlanApiPage,
    handleParsePlanApiDocument,
    handleSavePlanApi,
    handleSavePlanApiSwitching,
  } = createAdminPlanApiPage({
    db: mockDb,
    encryptServiceConfig: (o) => JSON.stringify(o),
    decryptServiceConfig: (s) => JSON.parse(s),
    assertSafePublicUrl: async () => true,
    sendJson: (_r, s, p) => { status = s; jsonBody = p; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  // 1. Parse Plan API doc
  const sampleDoc = `
    EasyPlan Provider API Document
    1. Operator Fetch: https://api.myplanhub.in/v1/operator-fetch?ApiUserID=101&token=XYZ&Mobileno=9876543210
    2. Mobile Plan: https://api.myplanhub.in/v1/mobile-plan?ApiUserID=101&token=XYZ
    3. DTH Customer Info: https://api.myplanhub.in/v1/dth-customer-info?ApiUserID=101&token=XYZ
    4. DTH Plans List: https://api.myplanhub.in/v1/dth-plans?ApiUserID=101&token=XYZ
    5. DTH Heavy Refresh: https://api.myplanhub.in/v1/dth-heavy-refresh?ApiUserID=101&token=XYZ
  `;
  await handleParsePlanApiDocument({}, {}, { fileName: 'myplanhub.txt', rawText: sampleDoc });
  assert.equal(status, 200);
  assert.equal(jsonBody.parsedConfig.baseDomain, 'https://api.myplanhub.in');
  assert.ok(jsonBody.parsedConfig.authFields.some((f) => f.key === 'userId' && f.paramName === 'ApiUserID'));
  assert.ok(jsonBody.parsedConfig.authFields.some((f) => f.key === 'token' && f.paramName === 'token'));
  assert.match(jsonBody.parsedConfig.endpoints.operator_circle_fetch.url, /operator-fetch/);
  assert.match(jsonBody.parsedConfig.endpoints.dth_heavy_refresh.url, /dth-heavy-refresh/);

  // 2. Save Plan API
  await handleSavePlanApi({}, {}, {
    name: 'MyPlanHub',
    baseDomain: 'https://api.myplanhub.in',
    requestType: 'GET',
    authFields: jsonBody.parsedConfig.authFields,
    credentials: { domain: 'https://api.myplanhub.in', userId: '101', token: 'SECRET_TOK' },
    endpoints: jsonBody.parsedConfig.endpoints,
  });
  assert.equal(status, 201);

  // 3. Save Switching across all 5 services
  await handleSavePlanApiSwitching({}, {}, {
    switching: {
      operator_circle_fetch: PLAN_API_ID,
      mobile_plan: PLAN_API_ID,
      dth_customer_fetch: PLAN_API_ID,
      dth_plan_list: PLAN_API_ID,
      dth_heavy_refresh: PLAN_API_ID,
    },
  });
  assert.equal(status, 200);

  // 4. Verify resolver returns the active switched Plan API
  const resolved = await resolveSwitchedPlanApi({
    db: mockDb,
    decryptServiceConfig: (s) => JSON.parse(s),
    serviceKey: 'dth_heavy_refresh',
  });
  assert.equal(resolved.name, 'MyPlanHub');
  assert.equal(resolved.credentials.token, 'SECRET_TOK');

  // 5. Render Plan API page & check switching UI
  let pageHtml = '';
  await sendAdminPlanApiPage({ id: ADMIN_ID, name: 'Admin' }, { writeHead: () => {}, end: (o) => { pageHtml = String(o); } });
  assert.ok(pageHtml.includes('id="btnOpenAddPlanApi"') && pageHtml.includes('Add Plan API'));
  assert.ok(pageHtml.includes('Operator / Circle Fetch'));
  assert.ok(pageHtml.includes('Mobile Plan'));
  assert.ok(pageHtml.includes('DTH Customer Fetch'));
  assert.ok(pageHtml.includes('DTH Plan List'));
  assert.ok(pageHtml.includes('DTH Heavy Refresh'));
  assert.ok(pageHtml.includes('MyPlanHub'));
});
