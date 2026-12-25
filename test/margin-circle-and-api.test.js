'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createBuyerApiService = require('../lib/buyer-api-service');

test('Buyer Margin - Circle Routing Tests', async (t) => {
  const mockWalletRow = { id: 'w1', balance_minor: 100000n };

  await t.test('Buyer margin: rejects with errorcode 161 "invalid circle" when buyer configured specific circle and recharge circle differs', async () => {
    let sentStatusCode = 0;
    let sentPayload = null;

    const mockClient = {
      query: async (sql) => {
        if (sql.includes('FROM wallets')) {
          return { rows: [mockWalletRow], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => {},
    };

    const mockDb = {
      connect: async () => mockClient,
      query: async (sql, params) => {
        if (sql.includes('SELECT u.id, u.username')) {
          return { rows: [{ id: 'buyer-u1', username: 'buyer_test', status: 'active' }], rowCount: 1 };
        }
        if (sql.includes('FROM user_whitelisted_ips')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM recharge_orders WHERE idempotency_key')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM recharge_orders WHERE (mobile_number')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM admin_service_settings')) {
          return { rows: [{ service_key: 'general', is_enabled: true, config_ciphertext: 'mock' }], rowCount: 1 };
        }
        if (sql.includes('FROM operator_definitions')) {
          return {
            rows: [{
              id: 'op-jio',
              operator_name: 'Jio',
              operator_code: 'JIO',
              minimum_amount_minor: 1000n,
              maximum_amount_minor: 1000000n,
              stop_amounts_minor: [],
              operator_number_length: 10,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM wallets')) {
          return { rows: [mockWalletRow], rowCount: 1 };
        }
        // Buyer margin query in Step 3 - returns 0 rows because circle 'UP East' doesn't match 'Delhi'
        if (sql.includes('FROM buyer_margin_settings') && sql.includes('LOWER(circle_name) = LOWER($3)')) {
          return { rows: [], rowCount: 0 };
        }
        // checkCircles query in Step 3 - buyer only configured 'Delhi'
        if (sql.includes('SELECT DISTINCT') && sql.includes('buyer_margin_settings')) {
          return { rows: [{ circle_name: 'delhi' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const service = createBuyerApiService({
      db: mockDb,
      formatMinorUnits: () => '0.00',
      encryptMobile: (m) => Buffer.from(m),
      decryptMobile: (b) => b.toString(),
      decryptSellerApiConfig: () => ({ apiUrl: 'https://api.example.com', method: 'GET' }),
      decryptServiceConfig: () => ({}),
      fetchOperatorLookup: async () => ({
        ok: true,
        brand: 'ezytm plan API',
        operator: 'Jio',
        circle: 'UP East',
        operatorCode: 'JIO',
      }),
      sendJson: (_res, code, payload) => {
        sentStatusCode = code;
        sentPayload = payload;
      },
      httpError: (msg, status = 400) => Object.assign(new Error(msg), { statusCode: status }),
      forwardRechargeToSeller: async () => ({ ok: true, status: 'SUCCESS' }),
    });

    const mockReq = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } };
    const mockRes = {};
    const mockUrl = new URL('http://localhost/webservices/api/recharge?username=buyer_test&token=tok&number=9876543210&amount=100&operator=JIO&ref_id=REF_CIRCLE_TEST_1');

    await service.handleBuyerRecharge(mockReq, mockRes, mockUrl);

    assert.strictEqual(sentStatusCode, 400);
    assert.strictEqual(sentPayload?.status, 'FAILURE');
    assert.strictEqual(sentPayload?.errorcode, '161');
    assert.strictEqual(sentPayload?.message, 'invalid circle');
  });

  await t.test('Buyer margin: accepts recharge when buyer configured "All" circle', async () => {
    let sentStatusCode = 0;
    let sentPayload = null;
    let attemptedForward = false;

    const mockClient = {
      query: async (sql) => {
        if (sql.includes('FROM wallets')) {
          return { rows: [mockWalletRow], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => {},
    };

    const mockDb = {
      connect: async () => mockClient,
      query: async (sql, params) => {
        if (sql.includes('SELECT u.id, u.username')) {
          return { rows: [{ id: 'buyer-u1', username: 'buyer_test', status: 'active' }], rowCount: 1 };
        }
        if (sql.includes('FROM user_whitelisted_ips')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM recharge_orders WHERE idempotency_key')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM recharge_orders WHERE (mobile_number')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM admin_service_settings')) {
          return { rows: [{ service_key: 'general', is_enabled: true, config_ciphertext: 'mock' }], rowCount: 1 };
        }
        if (sql.includes('FROM operator_definitions')) {
          return {
            rows: [{
              id: 'op-jio',
              operator_name: 'Jio',
              operator_code: 'JIO',
              minimum_amount_minor: 1000n,
              maximum_amount_minor: 1000000n,
              stop_amounts_minor: [],
              operator_number_length: 10,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM wallets')) {
          return { rows: [mockWalletRow], rowCount: 1 };
        }
        // Buyer margin matches because circle is All
        if (sql.includes('FROM buyer_margin_settings')) {
          return {
            rows: [{
              id: 'bm-all',
              commission_percent: '2.00',
              circle_name: 'All',
              with_gst: false,
              limit_minor: null,
              limit_used_minor: 0n,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM seller_margin_settings')) {
          return {
            rows: [{
              seller_margin_id: 'sm-1',
              user_id: 'seller-u1',
              commission_percent: '3.00',
              seller_api_id: 'api-1',
              seller_api_name: 'AirtelSellerAPI',
              config_ciphertext: 'enc',
              is_active: true,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('INSERT INTO recharge_orders')) {
          return { rows: [{ id: 'order-123' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const service = createBuyerApiService({
      db: mockDb,
      formatMinorUnits: () => '0.00',
      encryptMobile: (m) => Buffer.from(m),
      decryptMobile: (b) => b.toString(),
      decryptSellerApiConfig: () => ({ apiUrl: 'https://api.example.com', method: 'GET' }),
      decryptServiceConfig: () => ({}),
      fetchOperatorLookup: async () => ({
        ok: true,
        brand: 'ezytm plan API',
        operator: 'Jio',
        circle: 'UP East',
        operatorCode: 'JIO',
      }),
      sendJson: (_res, code, payload) => {
        sentStatusCode = code;
        sentPayload = payload;
      },
      httpError: (msg, status = 400) => Object.assign(new Error(msg), { statusCode: status }),
      forwardRechargeToAdmin: async () => {
        attemptedForward = true;
        return { ok: true, status: 'SUCCESS', supplierTxnId: 'TXN999', operatorTxnId: 'OP999' };
      },
    });

    const mockReq = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } };
    const mockRes = {};
    const mockUrl = new URL('http://localhost/webservices/api/recharge?username=buyer_test&token=tok&number=9876543210&amount=100&operator=JIO&ref_id=REF_CIRCLE_ALL_1');

    await service.handleBuyerRecharge(mockReq, mockRes, mockUrl);

    assert.strictEqual(sentStatusCode, 200);
    assert.strictEqual(sentPayload?.status, 'SUCCESS');
    assert.strictEqual(attemptedForward, true);
  });
});
