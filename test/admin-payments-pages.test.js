'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminFundTransferReportPage = require('../pages/admin-fund-transfer-report');
const createAdminCreditDebitNotePage = require('../pages/admin-credit-debit-note');

const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';

test('Fund Transfer Report defaults to current IST date, renders requested columns & total, and exports CSV', async () => {
  const queries = [];
  const sampleRows = [
    {
      id: 'fr-1',
      user_id: USER_ID,
      amount_minor: '150000',
      payment_mode: 'IMPS',
      transaction_id_ciphertext: Buffer.from('UTR111222'),
      user_remark: 'Topup 1',
      created_at: new Date('2026-12-25T08:30:00Z').toISOString(),
      bank_display: 'HDFC Bank',
      username: 'ravi01',
      name: 'Ravi Sharma',
      business_name: 'Ravi Telecom',
    },
    {
      id: 'fr-2',
      user_id: USER_ID,
      amount_minor: '50000',
      payment_mode: 'UPI',
      transaction_id_ciphertext: Buffer.from('UTR333444'),
      user_remark: 'Topup 2',
      created_at: new Date('2026-12-25T09:15:00Z').toISOString(),
      bank_display: 'ICICI Bank',
      username: 'ravi01',
      name: 'Ravi Sharma',
      business_name: 'Ravi Telecom',
    },
  ];

  const mockDb = {
    query: async (sql, values = []) => {
      const q = String(sql);
      queries.push({ q, values });
      if (q.includes('FROM users')) {
        return { rows: [{ id: USER_ID, username: 'ravi01', name: 'Ravi Sharma', business_name: 'Ravi Telecom' }] };
      }
      if (q.includes('FROM wallet_fund_requests r')) {
        return { rows: sampleRows };
      }
      return { rows: [] };
    },
  };

  const { sendAdminFundTransferReportPage } = createAdminFundTransferReportPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
    decryptFundField: (b) => b.toString('utf8'),
  });

  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  let html = '';
  await sendAdminFundTransferReportPage(
    { id: ADMIN_ID, name: 'Admin' },
    { writeHead: () => {}, end: (out) => { html = String(out); } },
    new URLSearchParams(''),
  );

  const reportQ = queries.find((x) => x.q.includes('FROM wallet_fund_requests r'));
  assert.ok(reportQ && reportQ.values.includes(todayIst), 'Defaults fromDate/toDate to current IST date');
  assert.ok(html.includes('id="dashSidebar"'), 'Uses Admin Shell left sidebar');
  assert.ok(html.includes('name="fromDate"') && html.includes('name="toDate"') && html.includes('name="userId"') && html.includes('name="paymentMode"'));
  assert.ok(html.includes('<th>SL No</th>') || html.includes('>SL No<'));
  assert.ok(html.includes('User Name') && html.includes('Date with Time') && html.includes('Payment Mode') && html.includes('Amount') && html.includes('UTR No'));
  assert.ok(html.includes('UTR111222') && html.includes('UTR333444'));
  assert.ok(html.includes('id="ftrTotalAmount">₹2000.00<'), 'Displays exact sum total under Amount column');

  // Verify CSV download
  let csvHeaders = null;
  let csvBody = '';
  await sendAdminFundTransferReportPage(
    { id: ADMIN_ID, name: 'Admin' },
    {
      writeHead: (_c, h) => { csvHeaders = h; },
      end: (out) => { csvBody = String(out); },
    },
    new URLSearchParams('download=csv'),
  );
  assert.ok(csvHeaders['content-type'].includes('text/csv'));
  assert.ok(csvBody.includes('UTR111222') && csvBody.includes('TOTAL') && csvBody.includes('2000.00'));
});

test('Credit/Debit Note page renders form and executes atomic Debit and Credit into wallets & wallet_entries', async () => {
  const state = {
    walletBalanceMinor: 100000n, // ₹1000.00
    ledger: [],
    audits: [],
  };
  const notifications = [];

  const mockClient = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (q.startsWith('INSERT INTO wallets')) return { rowCount: 0, rows: [] };
      if (q.includes('SELECT id, balance_minor FROM wallets') && q.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [{ id: 'w-1', balance_minor: state.walletBalanceMinor.toString() }] };
      }
      if (q.startsWith('UPDATE wallets')) {
        state.walletBalanceMinor += BigInt(params[0]);
        return { rowCount: 1, rows: [{ balance_minor: state.walletBalanceMinor.toString() }] };
      }
      if (q.startsWith('INSERT INTO wallet_entries')) {
        state.ledger.push({
          walletId: params[0],
          userId: params[1],
          amountMinor: params[2],
          entryType: params[3],
          referenceId: params[4],
          idempotencyKey: params[5],
          description: params[6],
        });
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith('INSERT INTO admin_audit_logs')) {
        state.audits.push(params);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
    release: () => {},
  };

  const mockDb = {
    connect: async () => mockClient,
    query: async (sql) => {
      const q = String(sql);
      if (q.includes('FROM users')) {
        return {
          rowCount: 1,
          rows: [{
            id: USER_ID,
            username: 'ravi01',
            name: 'Ravi Sharma',
            business_name: 'Ravi Telecom',
            email: 'ravi@example.com',
            status: 'active',
            balance_minor: state.walletBalanceMinor.toString(),
            phone_ciphertext: '',
          }],
        };
      }
      return { rows: [] };
    },
  };

  let resStatus = 0;
  let resPayload = null;
  const { sendAdminCreditDebitNotePage, handleAdminCreditDebitNote } = createAdminCreditDebitNotePage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
    sendNotificationEvent: async (ev) => { notifications.push(ev); },
    sendJson: (_res, s, p) => { resStatus = s; resPayload = p; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  // 1. Render page
  let html = '';
  await sendAdminCreditDebitNotePage(
    { id: ADMIN_ID, name: 'Admin' },
    { writeHead: () => {}, end: (out) => { html = String(out); } },
    new URLSearchParams(`userId=${USER_ID}`),
  );
  assert.ok(html.includes('id="cdnUserId"') && html.includes('Current Wallet Balance: ₹1000.00'));
  assert.ok(html.includes('id="cdnAmount"') && html.includes('id="cdnType"') && html.includes('id="cdnRemark"') && html.includes('id="btnCdnSave"'));

  // 2. Debit ₹350.00 -> Wallet becomes ₹650.00 and ledger shows Debit + Wallet Debit
  await handleAdminCreditDebitNote(
    {},
    {},
    { id: ADMIN_ID, username: 'admin' },
    { userId: USER_ID, amount: '350', type: 'debit', remark: 'Penalty correction' },
  );
  assert.equal(resStatus, 200);
  assert.equal(resPayload.type, 'debit');
  assert.equal(resPayload.newBalance, '650.00');
  assert.equal(state.walletBalanceMinor, 65000n);
  assert.equal(state.ledger[0].entryType, 'debit');
  assert.match(state.ledger[0].description, /^Wallet Debit — Penalty correction$/);
  assert.equal(notifications[0].eventKey, 'debit_note');

  // 3. Credit ₹200.00 -> Wallet becomes ₹850.00 and ledger shows Credit + Wallet Credit
  await handleAdminCreditDebitNote(
    {},
    {},
    { id: ADMIN_ID, username: 'admin' },
    { userId: USER_ID, amount: '200', type: 'credit', remark: 'Bonus incentive' },
  );
  assert.equal(resPayload.type, 'credit');
  assert.equal(resPayload.newBalance, '850.00');
  assert.equal(state.walletBalanceMinor, 85000n);
  assert.equal(state.ledger[1].entryType, 'credit');
  assert.match(state.ledger[1].description, /^Wallet Credit — Bonus incentive$/);
  assert.equal(notifications[1].eventKey, 'credit_note');

  // 4. Attempting to debit more than balance (₹900 > ₹850) must reject with 400
  await assert.rejects(
    () => handleAdminCreditDebitNote(
      {},
      {},
      { id: ADMIN_ID, username: 'admin' },
      { userId: USER_ID, amount: '900', type: 'debit', remark: 'Excessive debit' },
    ),
    (err) => err && err.statusCode === 400,
  );
});
