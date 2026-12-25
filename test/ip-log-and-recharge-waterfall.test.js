'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createUserIpLogPage = require('../pages/user-ip-log');
const createAdminRechargeReportPage = require('../pages/admin-recharge-report');
const createAdminRechargeLogPage = require('../pages/admin-recharge-log');
const createAdminUserLoginHistoryPage = require('../pages/admin-user-login-history');

test('User IP Log Page - Component Rendering & Elements', async (t) => {
  const mockDb = {
    query: async (sql, values) => {
      return {
        rowCount: 1,
        rows: [
          {
            id: 'd92a0123-1111-2222-3333-444455556666',
            user_id: 'u-123',
            username: 'demouser',
            name: 'Demo User',
            role: 'user',
            ip_address: '103.24.55.12',
            user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0',
            device_type: 'Desktop',
            device_name: 'Windows PC',
            os_name: 'Windows 11',
            browser_name: 'Google Chrome',
            browser_version: '122.0.0',
            location: 'Lucknow, Uttar Pradesh, India',
            status: 'success',
            session_token_hash: Buffer.from('tokenhash'),
            login_at: new Date().toISOString(),
            logout_at: null,
            expires_at: new Date(Date.now() + 86400000).toISOString(),
            revoked_at: null,
          },
        ],
      };
    },
  };

  const { sendUserIpLogPage } = createUserIpLogPage({
    db: mockDb,
    sendJson: () => {},
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let outputHtml = '';
  const mockResponse = {
    writeHead: () => {},
    end: (content) => {
      outputHtml = String(content);
    },
  };

  const mockUser = { id: 'u-123', username: 'demouser', name: 'Demo User', role: 'user' };
  const searchParams = new URLSearchParams('');

  await sendUserIpLogPage(mockUser, mockResponse, searchParams);

  // 1. Title and Header
  assert.ok(outputHtml.includes('Login &amp; IP Access Log') || outputHtml.includes('Login & IP Access Log'), 'Header includes Login & IP Access Log');
  assert.ok(outputHtml.includes('Total Logins'), 'Has Total Logins KPI card');
  assert.ok(outputHtml.includes('Active Sessions'), 'Has Active Sessions KPI card');

  // 2. Filter Form Inputs
  assert.ok(outputHtml.includes('name="fromDate"'), 'Has fromDate input');
  assert.ok(outputHtml.includes('name="toDate"'), 'Has toDate input');
  assert.ok(outputHtml.includes('name="ip"'), 'Has IP address input');
  assert.ok(outputHtml.includes('name="device"'), 'Has device type filter');
  assert.ok(outputHtml.includes('name="status"'), 'Has status filter');

  // 3. Table Columns & Row Values
  assert.ok(outputHtml.includes('103.24.55.12'), 'Displays IP address in table');
  assert.ok(outputHtml.includes('Lucknow, Uttar Pradesh, India'), 'Displays location');
  assert.ok(outputHtml.includes('Windows PC'), 'Displays device name');
  assert.ok(outputHtml.includes('Google Chrome'), 'Displays browser name');
  assert.ok(outputHtml.includes('Active Now'), 'Displays active session badge');
  assert.ok(outputHtml.includes('btn-inspect-log'), 'Has inspect detail modal button');
  assert.ok(outputHtml.includes('modalInspectLog'), 'Contains modal inspect log');
});

test('Admin User Login History - IP Search Filter Support', async (t) => {
  let capturedSql = '';
  let capturedValues = [];

  const mockDb = {
    query: async (sql, values) => {
      capturedSql = sql;
      capturedValues = values;
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendAdminUserLoginHistoryPage } = createAdminUserLoginHistoryPage({
    db: mockDb,
    sendJson: () => {},
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let outputHtml = '';
  const mockResponse = {
    writeHead: () => {},
    end: (content) => {
      outputHtml = String(content);
    },
  };

  const mockAdmin = { id: 'adm-1', username: 'admin', role: 'admin' };
  const searchParams = new URLSearchParams('ip=49.36.12.8');

  await sendAdminUserLoginHistoryPage(mockAdmin, mockResponse, searchParams);

  assert.ok(capturedSql.includes('l.ip_address ILIKE'), 'SQL query filters by ip_address');
  assert.ok(capturedValues.some(v => v.includes('49.36.12.8')), 'Passes IP address value to query');
  assert.ok(outputHtml.includes('name="ip"'), 'Form contains IP address input field');
});

test('Admin Recharge Report - Compact Layout & 5 Colored Action Buttons', async (t) => {
  const mockDb = {
    query: async (sql) => {
      if (sql.includes('operator_definitions')) {
        return { rowCount: 1, rows: [{ id: 'op-1', operator_name: 'Airtel', operator_code: 'AT', service_type: 'Prepaid' }] };
      }
      return {
        rowCount: 1,
        rows: [
          {
            id: '99998888-7777-6666-5555-444433332222',
            user_id: 'b-1',
            seller_user_id: 's-1',
            mobile_number: '9889433917',
            operator_name: 'Airtel',
            operator_code: 'AT',
            circle_name: 'Delhi NCR',
            amount_minor: '19900',
            status: 'successful',
            idempotency_key: 'TXN20261030161730LYSA4C',
            provider_reference: '7798134',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            buyer_username: 'testbuyer',
            buyer_name: 'Test Buyer',
            seller_username: 'testseller',
            seller_name: 'Test Seller',
            response_payload: { duration_ms: 1200 },
          },
        ],
      };
    },
  };

  const { sendAdminRechargeReportPage } = createAdminRechargeReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let outputHtml = '';
  const mockResponse = {
    writeHead: () => {},
    end: (content) => {
      outputHtml = String(content);
    },
  };

  const mockAdmin = { id: 'adm-1', username: 'admin', role: 'admin' };
  const searchParams = new URLSearchParams('');

  await sendAdminRechargeReportPage(mockAdmin, mockResponse, searchParams);

  // 1. Table Headers & 3D Card Layout - compact columns matching reference design
  assert.ok(outputHtml.includes('>OPERATOR<'), 'Header has OPERATOR column');
  assert.ok(outputHtml.includes('>CIRCLE<'), 'Header has CIRCLE column');
  assert.ok(outputHtml.includes('OPT ID') && outputHtml.includes('SUPPLIER ID') && outputHtml.includes('CLIENT ID'), 'Header has OPT ID / SUPPLIER ID / CLIENT ID column');
  assert.ok(outputHtml.includes('List of Transactions'), 'Has List of Transactions 3D card header');

  // 2. 5 Distinct Action Icon Buttons
  assert.ok(outputHtml.includes('btn-action-icon btn-act-fail'), 'Has Fail action icon button');
  assert.ok(outputHtml.includes('btn-action-icon btn-act-dispute'), 'Has Dispute action icon button');
  assert.ok(outputHtml.includes('btn-action-icon btn-act-cb'), 'Has Callback action icon button');
  assert.ok(outputHtml.includes('btn-action-icon btn-act-log'), 'Has Log action icon button');
  assert.ok(outputHtml.includes('btn-action-icon btn-act-ope'), 'Has Ope ID action icon button');

  // 3. Button Tooltips on Hover
  assert.ok(outputHtml.includes('title="Mark as Fail &amp; Refund Buyer"'), 'Fail button has tooltip title');
  assert.ok(outputHtml.includes('title="Dispute Management / Fake Complaint"'), 'Dispute button has tooltip title');
  assert.ok(outputHtml.includes('title="Resend Webhook Callback to Buyer"'), 'Callback button has tooltip title');
  assert.ok(outputHtml.includes('title="View Complete Recharge Waterfall Log"'), 'Log button has tooltip title');
  assert.ok(outputHtml.includes('title="Update Operator Txn Ref ID"'), 'Ope ID button has tooltip title');

  // 4. Modal XL for Waterfall Log
  assert.ok(outputHtml.includes('modal-dialog modal-xl modal-dialog-centered'), 'Recharge Log modal uses modal-xl for comfortable waterfall reading');
});

test('Admin Recharge Report - Waterfall Log Handler Structure', async (t) => {
  const mockDb = {
    query: async (sql, values) => {
      if (sql.includes('FROM recharge_orders')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: '11112222-3333-4444-5555-666677778888',
              mobile_number: '9889433917',
              operator_name: 'Airtel',
              operator_code: 'AT',
              circle_name: 'Delhi',
              amount_minor: '19900',
              status: 'successful',
              idempotency_key: 'TXN20261030161730LYSA4C',
              provider_reference: '7798134',
              created_at: new Date('2026-10-30T16:17:45Z').toISOString(),
              updated_at: new Date('2026-10-30T16:17:50Z').toISOString(),
              buyer_username: 'buyer1',
              buyer_name: 'Buyer One',
              seller_username: 'seller1',
              seller_name: 'Seller One',
              response_payload: {
                inbound_request: {
                  url: '/webservices/api/recharge?number=9889433917&operator=AT&amount=199',
                  params: { number: '9889433917', operator: 'AT', amount: '199', ref_id: 'TXN20261030161730LYSA4C' },
                },
                routing_attempts: [
                  {
                    attempt: 1,
                    target_url: 'https://api.roboticexchange.in/Robotics/webservice/GetMobileRecharge',
                    status: 'FAILURE',
                    latency_ms: 4000,
                    raw_response: '{"ERROR":5,"STATUS":3,"MESSAGE":"Invalid Operator!"}',
                  },
                  {
                    attempt: 2,
                    target_url: 'http://amrecharge.com/API/TransactionAPI',
                    status: 'SUCCESS',
                    latency_ms: 1000,
                    raw_response: '{"status":1,"rpid":"7798134","msg":"Success"}',
                  },
                ],
              },
            },
          ],
        };
      }
      if (sql.includes('recharge_order_logs')) {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { handleGetLog } = createAdminRechargeReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    sendJson: (res, code, data) => {
      res.statusCode = code;
      res.body = data;
    },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  const mockResponse = {};
  const mockUrl = new URL('http://localhost/api/admin/recharge-report/log?orderId=11112222-3333-4444-5555-666677778888');

  await handleGetLog({}, mockResponse, mockUrl);

  assert.strictEqual(mockResponse.statusCode, 200);
  assert.ok(mockResponse.body.ok, 'Response is ok');
  assert.ok(Array.isArray(mockResponse.body.waterfall), 'Waterfall is an array');
  assert.strictEqual(mockResponse.body.waterfall.length, 3, 'Contains 3 waterfall hops (1 Inbound Request + 2 Supplier Requests)');

  // Hop 1: Request
  assert.strictEqual(mockResponse.body.waterfall[0].log_type, 'Request');
  assert.strictEqual(mockResponse.body.waterfall[0].client_id, 'TXN20261030161730LYSA4C');
  assert.ok(mockResponse.body.waterfall[0].request_data.includes('9889433917'), 'Request data includes mobile');

  // Hop 2: SupplierRequest Attempt 1
  assert.strictEqual(mockResponse.body.waterfall[1].log_type, 'SupplierRequest');
  assert.strictEqual(mockResponse.body.waterfall[1].url, 'https://api.roboticexchange.in/Robotics/webservice/GetMobileRecharge');

  // Hop 3: SupplierRequest Attempt 2 / Rehit
  assert.ok(mockResponse.body.waterfall[2].log_type.includes('Rehit'), 'Hop 3 is marked as Rehit');
  assert.strictEqual(mockResponse.body.waterfall[2].url, 'http://amrecharge.com/API/TransactionAPI');
});

test('Admin Pending Recharge Report - Standalone New-Tab Table Without Menus & Dashboard Sidebar Link Target Blank', async () => {
  const { renderCompactHoverSidebar } = require('../lib/admin-dashboard-ui');
  const sidebarHtml = renderCompactHoverSidebar('Easy Recharge', '/admin/');
  assert.ok(
    sidebarHtml.includes('href="/admin/reports/pending-recharge" class="sb-sublink" target="_blank" rel="noopener noreferrer"'),
    'Sidebar Pending Recharge Report link opens in a new tab',
  );

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('FROM operator_definitions')) {
        return { rowCount: 1, rows: [{ id: '11111111-1111-4111-8111-111111111111', operator_name: 'Airtel' }] };
      }
      if (sql.includes('FROM users')) {
        return { rowCount: 1, rows: [{ id: 'user-1', username: '133', name: 'PDRSnew', business_name: 'PDRSnew (API)' }] };
      }
      return {
        rowCount: 1,
        rows: [
          {
            id: '11112222-3333-4444-8555-666677778888',
            user_id: 'user-1',
            buyer_username: '133',
            buyer_name: 'PDRSnew',
            buyer_business_name: 'PDRSnew (API)',
            operator_name: 'Airtel',
            operator_code: 'AT',
            circle_name: 'Uttar Pradesh (East)',
            mobile_number: '8115944121',
            amount_minor: '89900',
            margin_minor: '0',
            buyer_margin_percent: '0',
            status: 'pending',
            idempotency_key: 'TXN20261216174530ER9UUJ',
            provider_reference: '1918783511',
            response_payload: {
              api_name: 'proapi',
              supplierTxnId: 'S261216174532923F0DDF',
              supplier_balance: '95584.49',
              rfr: 0,
              rehit_count: 1,
              closing_balance: '3286943.00',
              duration_ms: 5000,
              mode: 'API',
            },
            created_at: new Date('2026-12-16T12:15:31Z').toISOString(),
            updated_at: new Date('2026-12-16T12:15:36Z').toISOString(),
          },
        ],
      };
    },
  };

  let capturedJson = null;
  const { sendAdminPendingRechargeReportPage, handleGetPendingRechargeData } = createAdminRechargeReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    sendJson: (_res, code, data) => {
      capturedJson = { code, data };
    },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let html = '';
  await sendAdminPendingRechargeReportPage(
    { id: 'adm-1', username: 'admin', role: 'admin' },
    { writeHead: () => {}, end: (content) => { html = String(content); } },
    new URLSearchParams(''),
  );

  // Zero sidebar or navigation chrome on pending report page
  assert.ok(!html.includes('id="dashSidebar"'), 'No left sidebar rendered on Pending Recharge Report');
  assert.ok(!html.includes('horizontalMenu'), 'No top menu bar rendered on Pending Recharge Report');
  assert.ok(!html.includes('Pending Recharge Report</h'), 'No banner/heading chrome rendered above table');

  // Exact filter strip & checkboxes from reference
  assert.ok(html.includes('name="apiName"') && html.includes('name="userSearch"'), 'Has API and User/Client filters');
  assert.ok(html.includes('name="operatorId"') && html.includes('name="circle"'), 'Has Operator and Circle filters');
  assert.ok(html.includes('name="status"') && html.includes('name="amount"'), 'Has Status and Amount filters');
  assert.ok(html.includes('Keep Same Recharge'), 'Has Keep Same Recharge checkbox');
  assert.ok(html.includes('Stop Auto Refresh'), 'Has Stop Auto Refresh checkbox');

  // Exact 11 columns & data matter without Action buttons column
  assert.ok(html.includes('<th>Recharge ID</th>') && html.includes('<th>Date &amp; Time</th>'), 'Has Recharge ID & Date columns');
  assert.ok(html.includes('Opt ID /') && html.includes('Supplier ID') && html.includes('Client ID'), 'Has Opt/Supplier/Client ID header');
  assert.ok(html.includes('Bal : 95584.49') && html.includes('RFR : 0'), 'Renders supplier balance and RFR lines');
  assert.ok(html.includes('Rehit : 1'), 'Renders Rehit badge');
  assert.ok(!html.includes('class="btn-action-icon') && !html.includes('>ACTION<'), 'Does not include Action icon buttons column');

  // Verify JSON live polling endpoint
  await handleGetPendingRechargeData(
    {},
    {},
    new URLSearchParams('keepSame=1&seenIds=11112222-3333-4444-8555-666677778888'),
  );
  assert.strictEqual(capturedJson.code, 200);
  assert.ok(capturedJson.data.ok && capturedJson.data.tableRows.includes('8115944121'));
});

test('Admin Recharge Log Page - Direct rechargeId Filter, Compact Sidebar & Waterfall Trace', async () => {
  const queries = [];
  const sampleOrder = {
    id: '11112222-3333-4444-8555-666677778888',
    user_id: 'u-1',
    mobile_number: '9876543210',
    operator_name: 'Airtel',
    operator_code: 'AT',
    circle_name: 'Delhi',
    amount_minor: 19900,
    margin_minor: 398,
    cost_minor: 19502,
    status: 'successful',
    idempotency_key: 'REF-LOG-7788',
    provider_reference: 'OPT-998877',
    with_gst: false,
    created_at: new Date('2026-12-22T10:00:00Z').toISOString(),
    updated_at: new Date('2026-12-22T10:00:02Z').toISOString(),
    dispute_status: 'none',
    buyer_username: 'apibuyer',
    buyer_name: 'API Buyer One',
    dispute_code: null,
    response_payload: {
      api_name: 'SmartRoute API',
      duration_ms: 1450,
      inbound_request: {
        url: '/webservices/api/recharge?number=9876543210&amount=199',
        method: 'GET',
        ip: '103.10.20.30',
        params: { number: '9876543210', amount: '199', operator: 'AT' },
      },
      routing_attempts: [
        {
          attempt: 1,
          provider_name: 'Backup Gateway',
          target_url: 'https://vendor1.example/api?num=9876543210',
          status: 'FAILED',
          latency_ms: 420,
          raw_response: { status: 'FAILED', message: 'Low balance' },
        },
        {
          attempt: 2,
          provider_name: 'SmartRoute API',
          target_url: 'https://vendor2.example/api?num=9876543210',
          status: 'SUCCESS',
          latency_ms: 1030,
          operator_txnid: 'OPT-998877',
          raw_response: { status: 'SUCCESS', opt_id: 'OPT-998877' },
        },
      ],
      outgoing_response: {
        payload: { status: 'SUCCESS', txnid: 'RCH-11112222', opt_id: 'OPT-998877' },
      },
    },
  };

  const mockDb = {
    query: async (sql, values) => {
      queries.push({ sql: String(sql), values: values || [] });
      if (String(sql).includes('FROM operator_definitions')) {
        return { rows: [{ id: 'op-1', operator_name: 'Airtel', service_type: 'mobile', operator_code: 'AT' }] };
      }
      if (String(sql).includes('FROM recharge_orders')) {
        return { rows: [sampleOrder] };
      }
      return { rows: [] };
    },
  };

  const { sendAdminRechargeLogPage } = createAdminRechargeLogPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    decryptMobile: () => '',
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await sendAdminRechargeLogPage(
    { id: 'adm-1', username: 'admin', name: 'Admin' },
    { writeHead: () => {}, end: (content) => { html = String(content); } },
    new URLSearchParams('rechargeId=11112222-3333-4444-8555-666677778888'),
  );

  const orderQuery = queries.find((q) => q.sql.includes('FROM recharge_orders'));
  assert.ok(orderQuery && orderQuery.values.includes('%11112222-3333-4444-8555-666677778888%'), 'Should pass rechargeId to DB filter');
  assert.ok(html.includes('id="dashSidebar"'), 'Uses compact left sidebar shell');
  assert.ok(html.includes('display:table-row;'), 'Auto-expands waterfall detail row on direct rechargeId');
  assert.ok(html.includes('Request</span>') && html.includes('SupplierRequest #1') && html.includes('SupplierRequest #2'), 'Renders Request & SupplierRequest waterfall steps');
  assert.ok(html.includes('<strong>URL:</strong>') && html.includes('<strong>RequestData:</strong>') && html.includes('<strong>Response:</strong>'), 'Renders URL, RequestData, Response fields');
  assert.ok(html.includes('id="modalTraceDetail"') && html.includes('btn-view-trace'), 'Preserves Full Log modal inspection');

  // Verify CSV export endpoint
  let csvHeaders = null;
  let csvBody = '';
  await sendAdminRechargeLogPage(
    { id: 'adm-1', username: 'admin', name: 'Admin' },
    {
      writeHead: (_code, headers) => { csvHeaders = headers; },
      end: (content) => { csvBody = String(content); },
    },
    new URLSearchParams('download=csv'),
  );
  assert.ok(csvHeaders['content-type'].includes('text/csv'), 'Exports CSV content-type');
  assert.ok(csvBody.includes('REF-LOG-7788') && csvBody.includes('OPT-998877'), 'CSV includes order ref and operator ref');
});

test('Admin Recharge Report Page - L Log button links to Admin Recharge Log with rechargeId', async () => {
  const mockDb = {
    query: async (sql) => {
      if (String(sql).includes('FROM operator_definitions')) {
        return { rows: [] };
      }
      if (String(sql).includes('FROM recharge_orders')) {
        return {
          rows: [{
            id: 'aaaa1111-2222-4333-8444-555566667777',
            mobile_number: '9988776655',
            operator_name: 'Jio',
            operator_code: 'JIO',
            amount_minor: 29900,
            margin_minor: 500,
            cost_minor: 29400,
            status: 'successful',
            idempotency_key: 'CLIENT-REF-1',
            provider_reference: 'OP-5566',
            created_at: new Date('2026-12-22T09:00:00Z').toISOString(),
            updated_at: new Date('2026-12-22T09:00:02Z').toISOString(),
          }],
        };
      }
      return { rows: [] };
    },
  };

  const { sendAdminRechargeReportPage } = createAdminRechargeReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await sendAdminRechargeReportPage(
    { id: 'adm-1', username: 'admin', name: 'Admin' },
    { writeHead: () => {}, end: (content) => { html = String(content); } },
    new URLSearchParams(''),
  );

  assert.ok(html.includes('btn-action-log'), 'Has L log button');
  assert.ok(html.includes('/admin/reports/recharge-log?rechargeId='), 'L log button navigates to /admin/reports/recharge-log?rechargeId=');
});

test('Admin Live Recharge Page - Matches Recharge Report Table Only, Zero Filters, Configurable Auto-Refresh', async () => {
  const mockDb = {
    query: async (sql) => {
      if (String(sql).includes('FROM recharge_orders')) {
        return {
          rows: [{
            id: 'bbbb1111-2222-4333-8444-555566667777',
            mobile_number: '9123456789',
            operator_name: 'Airtel',
            operator_code: 'AT',
            circle_name: 'Delhi',
            amount_minor: 14900,
            margin_minor: 300,
            cost_minor: 14600,
            status: 'successful',
            idempotency_key: 'LIVE-CLI-1',
            provider_reference: 'OP-LIVE-1',
            created_at: new Date('2026-12-25T09:00:00Z').toISOString(),
            updated_at: new Date('2026-12-25T09:00:01Z').toISOString(),
            buyer_username: 'buyer01',
            buyer_name: 'Buyer One',
          }],
        };
      }
      return { rows: [] };
    },
  };

  let jsonRes = null;
  const { sendAdminLiveRechargeReportPage, handleGetLiveRechargeData } = createAdminRechargeReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    sendJson: (_res, code, data) => { jsonRes = { code, data }; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
    getGeneralSettings: async () => ({ liveRechargeRefreshSeconds: 7 }),
  });

  let html = '';
  await sendAdminLiveRechargeReportPage(
    { id: 'adm-1', username: 'admin', name: 'Admin' },
    { writeHead: () => {}, end: (content) => { html = String(content); } },
  );

  assert.ok(html.includes('id="dashSidebar"'), 'Uses Admin Shell left sidebar matching Recharge Report');
  assert.ok(!html.includes('id="filterForm"'), 'No filter card rendered above live table');
  assert.ok(!html.includes('class="live-top-banner"'), 'No top banner above live table');
  assert.ok(!html.includes('<div class="rr-pills-row"'), 'No summary pill bar above live table');
  assert.ok(html.includes('table-recharge') && html.includes('9123456789'), 'Direct recharge table renders at top with data');
  assert.ok(html.includes('btn-action-log') && html.includes('/admin/reports/recharge-log?rechargeId='), 'Same action buttons as Recharge Report');
  assert.ok(html.includes('let refreshIntervalSec = 7;'), 'Uses configured liveRechargeRefreshSeconds (7s) for auto-refresh');

  await handleGetLiveRechargeData({}, {});
  assert.equal(jsonRes.code, 200);
  assert.equal(jsonRes.data.ok, true);
  assert.equal(jsonRes.data.refreshSeconds, 7);
  assert.ok(jsonRes.data.tableRows.includes('9123456789'));
});
