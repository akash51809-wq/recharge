'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createUserRechargeLogPage = require('../pages/user-recharge-log');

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

test('User Recharge Log - Masks sensitive credentials cleanly', () => {
  const { maskSensitiveText } = createUserRechargeLogPage({ db: { query: async () => ({ rows: [] }) } });
  const maskedUrl = maskSensitiveText('https://api.vendor.example/recharge?username=buyer1&api_token=SECRET123&password=MYPASS&number=9876543210&amount=199');
  assert.doesNotMatch(maskedUrl, /SECRET123|MYPASS/);
  assert.match(maskedUrl, /api_token=\*\*\*\*/);
  assert.match(maskedUrl, /password=\*\*\*\*/);
  assert.match(maskedUrl, /number=9876543210/);
});

test('User Recharge Log - Renders Request & SupplierRequest trace rows, (+/-) toggles, Time Gap & IST Date default', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const ordId = '78263520-1111-4111-8111-111111111111';
  const captured = [];

  const mockDb = {
    query: async (sql, params = []) => {
      captured.push({ sql, params });
      if (sql.includes('FROM recharge_orders r')) {
        return {
          rowCount: 1,
          rows: [{
            id: ordId,
            mobile_number: '9384924396',
            mobile_ciphertext: null,
            resolved_operator: 'Airtel',
            operator_code: 'AT',
            circle_name: 'Delhi',
            amount_minor: '19900',
            status: 'successful',
            idempotency_key: '122584063',
            provider_reference: '616395967',
            request_received_at: '2026-12-21T13:01:24.000Z',
            response_at: '2026-12-21T13:01:33.000Z',
            duration_ms: 9000,
            created_at: '2026-12-21T13:01:24.000Z',
            updated_at: '2026-12-21T13:01:33.000Z',
            response_payload: {
              closing_balance: '46722.31',
              inbound_request: {
                url: '/webservices/api/recharge?username=buyer1&api_token=TOPSECRET&number=9384924396&amount=199&operator=AT&ref_id=122584063',
                received_at: '2026-12-21T13:01:24.000Z',
                params: { number: '9384924396', amount: '199.00', operator: 'AT', ref_id: '122584063' },
              },
              routing_attempts: [
                {
                  attempt: 1,
                  seller_api_name: 'Primary Vendor',
                  target_url: 'https://api.vendor1.example/GetMobileRecharge',
                  request_data: 'Apimember_id=3083&Api_password=PASS123&Mobile_no=9384924396&Amount=199',
                  raw_response: '{"ERROR":"9","STATUS":"3","MESSAGE":"Insufficient Balance"}',
                  status: 'FAILURE',
                  latency_ms: 1000,
                  timestamp: '2026-12-21T13:01:24.000Z',
                },
                {
                  attempt: 2,
                  seller_api_name: 'Fallback Vendor',
                  target_url: 'https://api.vendor2.example/TransactionAPI',
                  request_data: 'UserID=146&Token=TOK999&Account=9384924396&Amount=199',
                  raw_response: '{"status":2,"msg":"SUCCESS","opid":"616395967"}',
                  status: 'SUCCESS',
                  latency_ms: 5000,
                  timestamp: '2026-12-21T13:01:25.000Z',
                },
              ],
            },
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendUserRechargeLogPage, getTodayIstDate } = createUserRechargeLogPage({ db: mockDb });
  const todayIst = getTodayIstDate();

  // Default call without date uses current IST date
  const res = makeMockResponse();
  await sendUserRechargeLogPage({ id: uid, role: 'user', name: 'Test' }, res, new URLSearchParams());
  assert.strictEqual(res.statusCode, 200);
  const mainQuery = captured.find((q) => q.sql.includes('FROM recharge_orders r'));
  assert.ok(mainQuery.params.includes(todayIst), 'Defaults SQL date filter to current IST date');

  // Table headers & trace steps
  assert.match(res.body, /<th[^>]*>RECHARGE ID<\/th>/);
  assert.match(res.body, /<th>CLIENT ID<\/th>/);
  assert.match(res.body, /<th>TYPE<\/th>/);
  assert.match(res.body, /<th>REQ\. \/ RESP\. TIME<\/th>/);
  assert.match(res.body, /<th[^>]*>TIME GAP<\/th>/);
  assert.match(res.body, /122584063/);
  assert.match(res.body, /SupplierRequest \(#1\)/);
  assert.match(res.body, /SupplierRequest \(#2\)/);
  assert.match(res.body, /data-toggle-detail="rl_step_1"/);
  assert.match(res.body, /9 sec/);
  assert.match(res.body, /5 sec/);
  // Secrets masked!
  assert.doesNotMatch(res.body, /TOPSECRET|PASS123|TOK999/);
  assert.match(res.body, /Api_password=\*\*\*\*/);
  assert.match(res.body, /Token=\*\*\*\*/);

  // RequestType = supplier renders only SupplierRequest rows
  const supRes = makeMockResponse();
  await sendUserRechargeLogPage({ id: uid, role: 'user' }, supRes, new URLSearchParams({ requestType: 'supplier' }));
  assert.strictEqual(supRes.statusCode, 200);
  assert.doesNotMatch(supRes.body, />Request<\/span>/);
  assert.match(supRes.body, /SupplierRequest/);
});
