'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN_PANEL_MENU, renderAdminNavigation } = require('../config/admin-panel-menu');
const createAdminComplaintReportPage = require('../pages/admin-complaint-report');
const createAdminServiceSettingsPage = require('../pages/admin-service-settings');
const createUserWalletTopupPage = require('../pages/user-wallet-topup');

test('Admin Navigation Menu - Complain Report Item exists under Reports', () => {
  const reportsMenu = ADMIN_PANEL_MENU.find((m) => m.label === 'Reports');
  assert.ok(reportsMenu, 'Reports menu group should exist');

  const complaintItem = reportsMenu.items.find((s) => s.path === '/admin/reports/complain-report');
  assert.ok(complaintItem, 'Complain Report menu item should exist in Reports');
  assert.equal(complaintItem.label, 'Complain Report');

  const renderedNav = renderAdminNavigation('/admin/reports/complain-report');
  assert.ok(renderedNav.includes('/admin/reports/complain-report'), 'Rendered nav should include /admin/reports/complain-report link');
  assert.ok(renderedNav.includes('Complain Report'), 'Rendered nav should include label Complain Report');
});

test('Feature 3: Admin Complaint Report Page - Rendering, KPIs, Table & Modal', async () => {
  const mockDb = {
    query: async (sql) => {
      if (sql.includes('SELECT id, operator_name')) {
        return {
          rows: [{ id: 'op-1', operator_name: 'Airtel', service_type: 'Mobile Recharge' }],
          rowCount: 1,
        };
      }
      if (sql.includes('COUNT(*)::int AS total_complaints')) {
        return {
          rows: [{
            total_complaints: 3,
            pending_complaints: 1,
            accepted_complaints: 1,
            rejected_complaints: 1,
            total_disputed_minor: 89700,
          }],
          rowCount: 1,
        };
      }
      return {
        rows: [
          {
            order_id: 'df9959af-7ef9-4526-9045-6134179894e4',
            buyer_user_id: 'b-1',
            mobile_number: '9876543210',
            operator_name: 'Airtel',
            circle_name: 'UP East',
            amount_minor: '29900',
            recharge_status: 'success',
            idempotency_key: 'BUY-TXN-101',
            provider_reference: 'OPR-99881',
            dispute_status: 'pending',
            dispute_reason: 'Recharge not received on customer handset',
            dispute_resolution_note: null,
            dispute_created_at: new Date().toISOString(),
            dispute_resolved_at: null,
            buyer_username: 'buyer_amit',
            buyer_name: 'Amit Kumar',
            buyer_phone: null,
            buyer_email: 'amit@example.com',
            resolved_by_username: null,
            resolved_by_name: null,
            dispute_code: 'CMP-2026-001',
            dispute_id: 'disp-1',
          },
          {
            order_id: 'de017a5d-a730-43e9-93f0-8c66a7c1d907',
            buyer_user_id: 'b-2',
            mobile_number: '9415012345',
            operator_name: 'Jio',
            circle_name: 'Delhi',
            amount_minor: '19900',
            recharge_status: 'refunded',
            idempotency_key: 'BUY-TXN-102',
            provider_reference: 'OPR-99882',
            dispute_status: 'accepted',
            dispute_reason: 'Balance not received',
            dispute_resolution_note: 'Refund processed to wallet',
            dispute_created_at: new Date(Date.now() - 3600000).toISOString(),
            dispute_resolved_at: new Date().toISOString(),
            buyer_username: 'buyer_neha',
            buyer_name: 'Neha Singh',
            buyer_phone: null,
            buyer_email: 'neha@example.com',
            resolved_by_username: 'admin',
            resolved_by_name: 'Super Admin',
            dispute_code: 'CMP-2026-002',
            dispute_id: 'disp-2',
          },
        ],
        rowCount: 2,
      };
    },
  };

  const { sendAdminComplaintReportPage } = createAdminComplaintReportPage({
    db: mockDb,
    formatMinorUnits: (v) => (Number(v || 0) / 100).toFixed(2),
    decryptMobile: (m) => m,
    sendJson: () => {},
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let outputHtml = '';
  const mockRes = {
    writeHead: () => {},
    end: (html) => { outputHtml = html; },
  };

  await sendAdminComplaintReportPage({ id: 'admin-1', role: 'admin' }, mockRes, new URLSearchParams(''));

  assert.ok(outputHtml.includes('User Complaints Report'), 'Should render page title User Complaints Report');
  assert.ok(outputHtml.includes('Total Complaints'), 'Should render Total Complaints KPI');
  assert.ok(outputHtml.includes('Pending'), 'Should render Pending KPI');
  assert.ok(outputHtml.includes('Accepted &amp; Refunded'), 'Should render Accepted & Refunded KPI');
  assert.ok(outputHtml.includes('buyer_amit'), 'Should display complainant username buyer_amit');
  assert.ok(outputHtml.includes('Amit Kumar'), 'Should display complainant full name Amit Kumar');
  assert.ok(outputHtml.includes('9876543210'), 'Should display recharged mobile number');
  assert.ok(outputHtml.includes('Recharge not received on customer handset'), 'Should display complaint reason');
  assert.ok(outputHtml.includes('CMP-2026-001'), 'Should display complaint reference code');
  assert.ok(outputHtml.includes('btn-view-complaint'), 'Should have View Details button');
  assert.ok(outputHtml.includes('btn-quick-accept'), 'Should have quick accept button for pending complaints');
  assert.ok(outputHtml.includes('btn-quick-reject'), 'Should have quick reject button for pending complaints');
  assert.ok(outputHtml.includes('id="complaintModal"'), 'Should include Complaint Details Modal');
  assert.ok(outputHtml.includes('name="user"'), 'Should have User filter');
  assert.ok(outputHtml.includes('name="status"'), 'Should have Status filter');
  assert.ok(outputHtml.includes('name="search"'), 'Should have Keyword Search filter');
  assert.ok(outputHtml.includes('Export CSV'), 'Should have Export CSV button');
});

test('Feature 4: Service Settings - Fund Request Minimum Limit Persistence & Page Rendering', async () => {
  let savedCiphertext = null;
  const mockDb = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO admin_service_settings')) {
        savedCiphertext = params[0];
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('SELECT service_key')) {
        return {
          rows: savedCiphertext ? [{
            service_key: 'general',
            is_enabled: true,
            config_ciphertext: savedCiphertext,
            updated_at: new Date().toISOString(),
          }] : [],
          rowCount: savedCiphertext ? 1 : 0,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const fakeEncrypt = (obj) => JSON.stringify(obj);
  const fakeDecrypt = (str) => {
    try { return JSON.parse(str); } catch { return {}; }
  };

  let jsonResponse = null;
  const mockSendJson = (res, code, data) => { jsonResponse = { code, data }; };

  const {
    handleSaveGeneralSettings,
    handleGetServices,
    sendAdminServiceSettingsPage,
  } = createAdminServiceSettingsPage({
    db: mockDb,
    encryptServiceConfig: fakeEncrypt,
    decryptServiceConfig: fakeDecrypt,
    sendJson: mockSendJson,
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  const payload = {
    fundRequestMinAmountEnabled: true,
    fundRequestMinAmount: 500,
    instantResponseEnabled: true,
    instantResponseSeconds: 15,
  };

  await handleSaveGeneralSettings({}, {}, payload);
  assert.equal(jsonResponse.code, 200);
  assert.equal(jsonResponse.data.ok, true);
  assert.equal(jsonResponse.data.general.fundRequestMinAmountEnabled, true);
  assert.equal(jsonResponse.data.general.fundRequestMinAmount, 500);

  await handleGetServices({}, {});
  assert.equal(jsonResponse.code, 200);
  assert.equal(jsonResponse.data.general.fundRequestMinAmount, 500);

  let pageHtml = '';
  const mockRes = {
    writeHead: () => {},
    end: (html) => { pageHtml = html; },
  };
  await sendAdminServiceSettingsPage({ id: 'admin-1', role: 'admin' }, mockRes);

  assert.ok(pageHtml.includes('Fund Request Rules'), 'Section header should be present');
  assert.ok(pageHtml.includes('id="fundRequestMinAmount"'), 'Fund request min input should be rendered');
  assert.ok(!pageHtml.includes('id="payoutChargesEnabled"'), 'Removed payout settings must NOT be rendered');
});

test('Feature 6: User Wallet Topup Page - Displays Minimum Fund Request Limit', async () => {
  const mockDb = {
    query: async (sql) => {
      if (sql.includes('FROM admin_bank_accounts')) {
        return {
          rows: [
            {
              id: 'bank-1',
              bank_name: 'State Bank of India',
              branch_name: 'Main',
              account_holder: 'Exchange Services',
              account_number: '112233445566',
              ifsc_code: 'SBIN0001111',
              cash_deposit_charges: 0,
              upi_id: 'exchange@sbi',
              qr_image_url: null,
              bank_logo_url: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM wallet_fund_requests')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const mockGeneralSettings = async () => ({
    fundRequestMinAmountEnabled: true,
    fundRequestMinAmount: 500,
  });

  const { sendWalletTopupRequestPage } = createUserWalletTopupPage({
    db: mockDb,
    formatMinorUnits: (v) => (Number(v || 0) / 100).toFixed(2),
    getGeneralSettings: mockGeneralSettings,
  });

  let outputHtml = '';
  const mockRes = {
    writeHead: () => {},
    end: (html) => { outputHtml = html; },
  };

  await sendWalletTopupRequestPage({ id: 'u-1', name: 'Ravi', username: 'ravi01' }, mockRes);

  assert.ok(outputHtml.includes('Min ₹500.00'), 'Should show Min ₹500.00 badge beside amount label');
  assert.ok(outputHtml.includes('min="500"'), 'Amount input should have min="500"');
  assert.ok(outputHtml.includes('Minimum fund request limit is <strong>₹500.00</strong>'), 'Should show informative help text for min amount');
});

test('Admin Complain Report - Compact Shell, Refund Status Alias & Filters', async () => {
  const capturedQueries = [];
  const mockDb = {
    query: async (sql, values) => {
      capturedQueries.push({ sql: String(sql), values: values || [] });
      if (String(sql).includes('FROM operator_definitions')) {
        return { rows: [{ id: 'op-1', operator_name: 'Airtel', service_type: 'mobile' }] };
      }
      if (String(sql).includes('FROM recharge_orders')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const { sendAdminComplaintReportPage } = createAdminComplaintReportPage({
    db: mockDb,
    formatMinorUnits: (v) => (Number(v || 0) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await sendAdminComplaintReportPage(
    { id: 'adm-1', username: 'admin', name: 'Admin' },
    { writeHead: () => {}, end: (out) => { html = String(out); } },
    new URLSearchParams('status=refund'),
  );

  const complaintQuery = capturedQueries.find((q) => q.sql.includes('ORDER BY COALESCE(r.dispute_created_at'));
  assert.ok(complaintQuery && complaintQuery.values.includes('accepted'), 'Should alias status=refund to accepted');
  assert.ok(html.includes('id="dashSidebar"'), 'Uses compact Admin Shell left sidebar');
  assert.ok(html.includes('action="/admin/reports/complain-report"'), 'Submits filter form to /admin/reports/complain-report');
  assert.ok(html.includes('value="pending"') && html.includes('value="accepted"') && html.includes('value="rejected"'), 'Includes Pending, Refund/Accepted, and Rejected filters');
});
