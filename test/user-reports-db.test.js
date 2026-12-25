'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createUserRechargeReportPage = require('../pages/user-recharge-report');
const createUserPendingRechargeReportPage = require('../pages/user-pending-recharge-report');
const createUserRefundRechargeReportPage = require('../pages/user-refund-recharge-report');
const createUserComplaintReportPage = require('../pages/user-complaint-report');

const formatMinorUnits = (m) => {
  const b = BigInt(m || 0);
  return `${b / 100n}.${String(b % 100n).padStart(2, '0')}`;
};
const decryptMobile = () => '9876543210';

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

test('User Recharge Report - Queries live DB, computes 4 status pills, renders rows & exports CSV', async () => {
  const u1 = '11111111-1111-4111-8111-111111111111';
  const op1 = '22222222-2222-4222-8222-222222222222';
  const ord1 = '33333333-3333-4333-8333-333333333333';
  const capturedQueries = [];

  const mockDb = {
    query: async (sql, params = []) => {
      capturedQueries.push({ sql, params });
      if (sql.includes('FROM operator_definitions')) {
        return { rowCount: 1, rows: [{ id: op1, operator_name: 'Airtel', service_type: 'Mobile Recharge' }] };
      }
      if (sql.includes('GROUP BY LOWER(r.status)')) {
        return {
          rowCount: 2,
          rows: [
            { status: 'successful', cnt: 2, total_minor: '59800' },
            { status: 'failed', cnt: 1, total_minor: '19900' },
          ],
        };
      }
      if (sql.includes('FROM recharge_orders r')) {
        return {
          rowCount: 1,
          rows: [{
            id: ord1,
            mobile_number: '9911223344',
            mobile_ciphertext: null,
            resolved_operator: 'Airtel',
            operator_code: 'AT',
            circle_name: 'Delhi',
            amount_minor: '29900',
            margin_minor: '600',
            buyer_margin_percent: '2.00',
            status: 'successful',
            idempotency_key: 'CLI-1001',
            provider_reference: 'OP-888',
            dispute_status: 'none',
            request_received_at: new Date().toISOString(),
            response_at: new Date().toISOString(),
            duration_ms: 850,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            response_payload: { supplierTxnId: 'SUP-777', closing_balance: '1200.00', mode: 'API' },
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendUserRechargeReportPage } = createUserRechargeReportPage({ db: mockDb, decryptMobile, formatMinorUnits });
  const res = makeMockResponse();
  await sendUserRechargeReportPage(
    { id: u1, name: 'Buyer Demo', username: '101', role: 'user' },
    res,
    new URLSearchParams({ amount: '299', operatorId: op1 }),
  );

  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, /Success : ₹598\.00 \(2\)/);
  assert.match(res.body, /Failure : ₹199\.00 \(1\)/);
  assert.match(res.body, /Showing 1 record\(s\)/);
  assert.match(res.body, /9911223344/);
  assert.match(res.body, /SUP-777/);
  assert.match(res.body, /CLI-1001/);
  // Ensure BigInt was never passed raw to pg
  for (const q of capturedQueries) {
    for (const p of q.params) {
      assert.notStrictEqual(typeof p, 'bigint', 'SQL params must serialize BigInt as string');
    }
  }

  // CSV Download check
  const csvRes = makeMockResponse();
  await sendUserRechargeReportPage({ id: u1, role: 'user' }, csvRes, new URLSearchParams({ download: 'csv' }));
  assert.strictEqual(csvRes.statusCode, 200);
  assert.match(csvRes.headers['content-type'], /text\/csv/);
  assert.match(csvRes.body, /"9911223344"/);
});

test('Pending, Refund & Complaint Reports - Query DB cleanly, filter safely & export CSV', async () => {
  const u1 = '11111111-1111-4111-8111-111111111111';
  const op1 = '22222222-2222-4222-8222-222222222222';
  const ord1 = '33333333-3333-4333-8333-333333333333';

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('FROM operator_definitions')) {
        return { rowCount: 1, rows: [{ id: op1, operator_name: 'Jio', service_type: 'Mobile Recharge' }] };
      }
      if (sql.includes('FROM recharge_orders r')) {
        return {
          rowCount: 1,
          rows: [{
            id: ord1,
            order_id: ord1,
            mobile_number: '9876500000',
            resolved_operator: 'Jio',
            operator_code: 'JIO',
            circle_name: 'Mumbai',
            amount_minor: '23900',
            margin_minor: '400',
            cost_minor: '23500',
            buyer_margin_percent: '1.67',
            status: 'refunded',
            recharge_status: 'refunded',
            idempotency_key: 'CLI-REF-1',
            provider_reference: 'OP-999',
            dispute_status: 'accepted',
            dispute_reason: 'Not received',
            dispute_resolution_note: 'Refund credited',
            dispute_code: 'CMP-1001',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            response_payload: { supplierTxnId: 'SUP-99' },
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  // Pending Report
  const { sendUserPendingRechargeReportPage } = createUserPendingRechargeReportPage({ db: mockDb, decryptMobile, formatMinorUnits });
  const pRes = makeMockResponse();
  await sendUserPendingRechargeReportPage({ id: u1, role: 'user' }, pRes, new URLSearchParams({ amount: '239' }));
  assert.strictEqual(pRes.statusCode, 200);
  assert.match(pRes.body, /9876500000/);
  assert.match(pRes.body, /CLI-REF-1/);

  // Refund Report HTML & CSV
  const { sendUserRefundRechargeReportPage } = createUserRefundRechargeReportPage({ db: mockDb, decryptMobile, formatMinorUnits });
  const rRes = makeMockResponse();
  await sendUserRefundRechargeReportPage({ id: u1, role: 'user' }, rRes, new URLSearchParams());
  assert.strictEqual(rRes.statusCode, 200);
  assert.match(rRes.body, /Dispute Accepted &amp; Refunded/);
  assert.match(rRes.body, /₹235\.00/);

  const rCsv = makeMockResponse();
  await sendUserRefundRechargeReportPage({ id: u1, role: 'user' }, rCsv, new URLSearchParams({ download: 'csv' }));
  assert.match(rCsv.headers['content-type'], /text\/csv/);
  assert.match(rCsv.body, /"9876500000"/);

  // Complaint Report HTML & CSV
  const { sendUserComplaintReportPage } = createUserComplaintReportPage({ db: mockDb, decryptMobile, formatMinorUnits });
  const cRes = makeMockResponse();
  await sendUserComplaintReportPage({ id: u1, role: 'user' }, cRes, new URLSearchParams());
  assert.strictEqual(cRes.statusCode, 200);
  assert.match(cRes.body, /CMP-1001/);
  assert.match(cRes.body, /Refund credited/);

  const cCsv = makeMockResponse();
  await sendUserComplaintReportPage({ id: u1, role: 'user' }, cCsv, new URLSearchParams({ download: 'csv' }));
  assert.match(cCsv.headers['content-type'], /text\/csv/);
  assert.match(cCsv.body, /"CMP-1001"/);
});
