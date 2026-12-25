'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createUserLedgerPage = require('../pages/user-ledger');

const formatMinorUnits = (m) => {
  const b = BigInt(m || 0);
  const abs = b < 0n ? -b : b;
  return `${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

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

test('User Ledger - Exact Opening, Add, Recharge, Margin, Refund & Closing Accounting + Chronological Running Balance', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('AS opening_minor')) {
        return { rowCount: 1, rows: [{ opening_minor: '100000' }] }; // ₹1,000.00 Cr
      }
      if (sql.includes('FROM wallet_entries')) {
        return {
          rowCount: 5,
          rows: [
            {
              id: 'e1',
              amount_minor: '50000',
              entry_type: 'credit',
              reference_type: 'fund_request',
              idempotency_key: 'FR-1',
              description: 'Wallet Topup Approved (IMPS)',
              created_at: '2026-12-21T04:00:00.000Z',
            },
            {
              id: 'e2',
              amount_minor: '19900',
              entry_type: 'debit',
              reference_type: 'recharge_order',
              idempotency_key: 'rech_deb_101',
              description: 'Recharge Debit: 9876543210',
              created_at: '2026-12-21T05:00:00.000Z',
            },
            {
              id: 'e3',
              amount_minor: '500',
              entry_type: 'credit',
              reference_type: 'buyer_margin',
              idempotency_key: 'rech_comm_101',
              description: 'buyer margin',
              created_at: '2026-12-21T05:00:02.000Z',
            },
            {
              id: 'e4',
              amount_minor: '10000',
              entry_type: 'debit',
              reference_type: 'recharge_order',
              idempotency_key: 'rech_deb_102',
              description: 'Recharge Debit: 9988776655',
              created_at: '2026-12-21T06:00:00.000Z',
            },
            {
              id: 'e5',
              amount_minor: '10000',
              entry_type: 'refund',
              reference_type: 'fail_recharge',
              idempotency_key: 'rech_ref_102',
              description: 'fail recharge refund',
              created_at: '2026-12-21T06:00:05.000Z',
            },
          ],
        };
      }
      if (sql.includes('FROM recharge_orders')) {
        return { rowCount: 1, rows: [{ cnt: 1, gross_minor: '19900', order_margin_minor: '500' }] };
      }
      if (sql.includes('FROM wallets')) {
        return { rowCount: 1, rows: [{ balance_minor: '130600' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendUserLedgerPage, computeLedgerData } = createUserLedgerPage({ db: mockDb, formatMinorUnits });

  // 1. Direct mathematical reconciliation
  const calc = await computeLedgerData(uid, '2026-12-21', '2026-12-21');
  assert.strictEqual(calc.openingMinor, 100000n);
  assert.strictEqual(calc.addedBalanceMinor, 50000n);
  assert.strictEqual(calc.successRechargeMinor, 19900n);
  assert.strictEqual(calc.refundValueMinor, 10000n);
  assert.strictEqual(calc.earnMarginMinor, 500n);
  assert.strictEqual(calc.closingMinor, 130600n);
  assert.strictEqual(calc.detailRows.length, 5);
  assert.strictEqual(calc.detailRows[0].balanceMinor, 150000n);
  assert.strictEqual(calc.detailRows[1].balanceMinor, 130100n);
  assert.strictEqual(calc.detailRows[2].balanceMinor, 130600n);
  assert.strictEqual(calc.detailRows[3].balanceMinor, 120600n);
  assert.strictEqual(calc.detailRows[4].balanceMinor, 130600n);

  // 2. Show Summary HTML
  const sumRes = makeMockResponse();
  await sendUserLedgerPage(
    { id: uid, role: 'user', name: 'Buyer Demo' },
    sumRes,
    new URLSearchParams({ fromDate: '2026-12-21', toDate: '2026-12-21', mode: 'summary' }),
  );
  assert.strictEqual(sumRes.statusCode, 200);
  assert.match(sumRes.body, /Show Summary/);
  assert.match(sumRes.body, /Show Details/);
  assert.match(sumRes.body, /Download/);
  assert.match(sumRes.body, /Opening Balance/);
  assert.match(sumRes.body, /Today Add Balance/);
  assert.match(sumRes.body, /Today Success Recharge Value/);
  assert.match(sumRes.body, /Today Refund Value/);
  assert.match(sumRes.body, /Today Earn Margin/);
  assert.match(sumRes.body, /Closing Balance/);
  assert.match(sumRes.body, /₹1000\.00 \(Cr\)/);
  assert.match(sumRes.body, /\+ ₹500\.00/);
  assert.match(sumRes.body, /- ₹199\.00/);
  assert.match(sumRes.body, /\+ ₹100\.00/);
  assert.match(sumRes.body, /\+ ₹5\.00/);
  assert.match(sumRes.body, /₹1306\.00 \(Cr\)/);

  // 3. Show Details HTML
  const detRes = makeMockResponse();
  await sendUserLedgerPage(
    { id: uid, role: 'user', name: 'Buyer Demo' },
    detRes,
    new URLSearchParams({ fromDate: '2026-12-21', toDate: '2026-12-21', mode: 'details' }),
  );
  assert.strictEqual(detRes.statusCode, 200);
  assert.match(detRes.body, /<th>Narration \/ Detail<\/th>/);
  assert.match(detRes.body, /Opening Balance \(Cr\)/);
  assert.match(detRes.body, /Wallet Topup Approved \(IMPS\)/);
  assert.match(detRes.body, /Recharge Debit: 9876543210/);
  assert.match(detRes.body, /Commission \/ Margin Earned/);
  assert.match(detRes.body, /fail recharge refund/);
  assert.match(detRes.body, /Closing Balance \(Cr\)/);

  // 4. Download CSV (details & summary)
  const csvDet = makeMockResponse();
  await sendUserLedgerPage(
    { id: uid, role: 'user' },
    csvDet,
    new URLSearchParams({ fromDate: '2026-12-21', toDate: '2026-12-21', mode: 'details', download: 'csv' }),
  );
  assert.match(csvDet.headers['content-type'], /text\/csv/);
  assert.match(csvDet.body, /"Opening Balance \(Cr\)"/);
  assert.match(csvDet.body, /"Closing Balance \(Cr\)"/);
});

test('User Ledger - Leaves empty movement amounts blank in Summary when zero data', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const emptyDb = {
    query: async (sql) => {
      if (sql.includes('AS opening_minor')) return { rowCount: 1, rows: [{ opening_minor: '50000' }] };
      if (sql.includes('FROM wallets')) return { rowCount: 1, rows: [{ balance_minor: '50000' }] };
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendUserLedgerPage } = createUserLedgerPage({ db: emptyDb, formatMinorUnits });
  const res = makeMockResponse();
  await sendUserLedgerPage({ id: uid, role: 'user' }, res, new URLSearchParams({ mode: 'summary' }));
  assert.strictEqual(res.statusCode, 200);
  // Opening and Closing balance show ₹500.00 (Cr), while zero Add/Recharge/Refund/Margin cells remain blank!
  assert.match(res.body, /₹500\.00 \(Cr\)/);
  assert.doesNotMatch(res.body, /\+ ₹0\.00|- ₹0\.00/);
});
