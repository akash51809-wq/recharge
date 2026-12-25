'use strict';

const test = require('node:test');
const assert = require('node:assert');
const createUserBuyerPurchaseTxnPage = require('../pages/user-buyer-purchase-txn');
const createAdminRechargeReportPage = require('../pages/admin-recharge-report');

test('Buyer Margin Distribution and Transaction Reports', async (t) => {
  await t.test('1. Buyer Purchase Txn page displays both % and ₹ amount in Margin column', async () => {
    const mockDb = {
      query: async (sql) => {
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel' }], rowCount: 1 };
        }
        if (sql.includes('FROM recharge_orders')) {
          return {
            rows: [{
              id: 'df629fbe-0140-4c63-bf90-5782e79bf437',
              user_id: 'buyer-1',
              mobile_number: '7872476082',
              operator_name: 'Airtel',
              circle_name: 'UP East',
              amount_minor: '2200',
              margin_minor: '46',
              cost_minor: '2154',
              buyer_margin_percent: '2.1100',
              status: 'successful',
              idempotency_key: 'REF_TEST_22',
              provider_reference: 'OPR_TXN_123',
              with_gst: false,
              created_at: new Date('2026-11-14T10:00:00Z'),
              operator_code: 'AIRTEL',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    let renderedHtml = '';
    const mockResponse = {
      writeHead: () => {},
      end: (content) => { renderedHtml = content; },
    };

    const { sendUserBuyerPurchaseTxnPage } = createUserBuyerPurchaseTxnPage({
      db: mockDb,
      formatMinorUnits: (minor) => (Number(minor) / 100).toFixed(2),
      formatDateTime: () => '14-Nov-2026 10:00 AM',
      decryptMobile: (m) => m.toString(),
      getSession: async () => ({ id: 'buyer-1', username: 'test_buyer' }),
      httpError: (msg, status = 400) => Object.assign(new Error(msg), { statusCode: status }),
    });

    await sendUserBuyerPurchaseTxnPage({ id: 'buyer-1' }, mockResponse, new URLSearchParams());

    assert.ok(renderedHtml.includes('2.11%'), 'Contains percentage 2.11%');
    assert.ok(renderedHtml.includes('₹0.46'), 'Contains formatted margin amount ₹0.46');
    assert.match(renderedHtml, /<div class="font-weight-bold text-success"[^>]*>2\.11%<\/div>\s*<div class="text-muted"[^>]*>₹0\.46<\/div>/);
  });

  await t.test('2. Buyer Purchase Txn displays actual request received time', async () => {
    const mockDb = {
      query: async (sql) => {
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel' }], rowCount: 1 };
        }
        if (sql.includes('FROM recharge_orders')) {
          return {
            rows: [{
              id: 'order-received-at-test',
              user_id: 'buyer-1',
              mobile_number: '7872476082',
              operator_name: 'Airtel',
              circle_name: 'UP East',
              amount_minor: '2200',
              margin_minor: '46',
              cost_minor: '2154',
              buyer_margin_percent: '2.1100',
              status: 'successful',
              idempotency_key: 'REF_TEST_REC',
              provider_reference: 'OPR_TXN_REC',
              with_gst: false,
              created_at: new Date('2026-11-14T10:05:00Z'),
              actual_received_at: new Date('2026-11-14T10:04:58Z'),
              operator_code: 'AIRTEL',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    let renderedHtml = '';
    const mockResponse = {
      writeHead: () => {},
      end: (content) => { renderedHtml = content; },
    };

    const { sendUserBuyerPurchaseTxnPage } = createUserBuyerPurchaseTxnPage({
      db: mockDb,
      formatMinorUnits: (minor) => (Number(minor) / 100).toFixed(2),
      decryptMobile: (m) => m.toString(),
      getSession: async () => ({ id: 'buyer-1', username: 'test_buyer' }),
      httpError: (msg, status = 400) => Object.assign(new Error(msg), { statusCode: status }),
    });

    await sendUserBuyerPurchaseTxnPage({ id: 'buyer-1' }, mockResponse, new URLSearchParams());
    assert.ok(renderedHtml.includes('34:58'), 'Renders actual received timestamp (34:58) instead of created_at (35:00)');
    assert.ok(!renderedHtml.includes('35:00'), 'Does not render created_at timestamp');
  });

  await t.test('3. Admin Recharge Report displays Buyer received margin badge without Seller column', async () => {
    const mockDb = {
      query: async (sql) => {
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel' }], rowCount: 1 };
        }
        if (sql.includes('SELECT r.id, r.user_id') && sql.includes('FROM recharge_orders r')) {
          return {
            rows: [{
              id: 'd91a92e1-4567-4890-abcd-ef0123456789',
              user_id: 'buyer-uuid',
              mobile_number: '7872476082',
              operator_name: 'Airtel',
              operator_code: 'AIRTEL',
              circle_name: 'UP East',
              amount_minor: '2200',
              margin_minor: '46',
              cost_minor: '2154',
              buyer_margin_percent: '2.1100',
              status: 'successful',
              idempotency_key: 'REF_ADMIN_REP',
              provider_reference: 'OPR_ADMIN_REP',
              response_payload: { duration_ms: 1850 },
              with_gst: false,
              created_at: new Date('2026-11-14T10:00:00Z'),
              updated_at: new Date('2026-11-14T10:00:02Z'),
              buyer_username: 'buyer_vip',
              buyer_name: 'VIP Buyer',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    let renderedHtml = '';
    const mockResponse = {
      writeHead: () => {},
      end: (content) => { renderedHtml = content; },
    };

    const { sendAdminRechargeReportPage } = createAdminRechargeReportPage({
      db: mockDb,
      formatMinorUnits: (minor) => (Number(minor) / 100).toFixed(2),
      decryptMobile: (m) => m.toString(),
      sendJson: () => {},
      httpError: (msg, status = 400) => Object.assign(new Error(msg), { statusCode: status }),
    });

    await sendAdminRechargeReportPage({ id: 'admin-1', role: 'admin' }, mockResponse, new URLSearchParams());

    assert.ok(renderedHtml.includes('Margin: 2.11% (₹0.46)'), 'Displays buyer received margin badge');
    assert.ok(!renderedHtml.includes('>Seller Name<'), 'Seller Name column must be removed');
  });
});
