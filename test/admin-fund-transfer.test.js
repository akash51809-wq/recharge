'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminFundTransferPage = require('../pages/admin-fund-transfer');

const BANK_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';

test('Admin Fund Transfer Page renders user selector, balance hint, words converter, payment mode, admin banks, and manual UTR', async () => {
  const mockDb = {
    query: async (sql) => {
      const q = String(sql);
      if (q.includes('FROM users u') && q.includes('LEFT JOIN wallets w')) {
        return {
          rows: [
            {
              id: USER_ID,
              username: 'ravi01',
              name: 'Ravi Sharma',
              business_name: 'Ravi Telecom',
              email: 'ravi@example.com',
              status: 'active',
              balance_minor: '50000',
            },
          ],
        };
      }
      if (q.includes('FROM admin_bank_accounts')) {
        return {
          rows: [
            {
              id: BANK_ID,
              bank_name: 'HDFC Bank',
              branch_name: 'Main Branch',
              account_holder: 'Easy Recharge Pvt Ltd',
              account_number: '50200012345678',
              ifsc_code: 'HDFC0000123',
            },
          ],
        };
      }
      if (q.includes('FROM wallet_fund_requests r')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const { sendAdminFundTransferPage } = createAdminFundTransferPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
    encryptFundField: (v) => Buffer.from(String(v)),
    decryptFundField: (b) => String(b),
    fundFieldHash: (_f, v) => `hash:${v}`,
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await sendAdminFundTransferPage(
    { id: ADMIN_ID, username: 'admin', name: 'Admin' },
    { writeHead: () => {}, end: (out) => { html = String(out); } },
    new URLSearchParams(`userId=${USER_ID}`),
  );

  assert.ok(html.includes('id="dashSidebar"'), 'Uses Admin Shell left sidebar');
  assert.ok(html.includes('id="ftUserId"') && html.includes('Ravi Telecom'), 'Renders user dropdown with DB users');
  assert.ok(html.includes('data-balance="500.00"'), 'Stores user wallet balance on option');
  assert.ok(html.includes('Current Wallet Balance: ₹500.00'), 'Shows selected user wallet balance below dropdown');
  assert.ok(html.includes('id="ftAmount"') && html.includes('id="ftAmountWords"'), 'Renders amount box and words container');
  assert.ok(html.includes('convertRupeesToWords'), 'Includes Rupees in Words converter script');
  assert.ok(html.includes('id="ftPaymentMode"') && html.includes('value="IMPS"'), 'Renders payment mode dropdown');
  assert.ok(html.includes('id="ftBankId"') && html.includes('HDFC Bank (Main Branch)'), 'Renders admin banks dropdown');
  assert.ok(html.includes('id="ftUtr"') && html.includes('id="btnFundTransferSubmit"'), 'Renders manual UTR input and Submit button');
});

test('handleAdminFundTransfer atomically credits user wallet, creates approved fund request & credit ledger entry, and blocks duplicate UTR', async () => {
  const state = {
    walletBalanceMinor: 50000n,
    usedHashes: new Set(),
    ledgerEntries: [],
    fundRequests: [],
    auditLogs: [],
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
      if (q.startsWith('INSERT INTO wallet_fund_requests')) {
        const hash = params[8];
        if (state.usedHashes.has(hash)) {
          throw Object.assign(new Error('duplicate key'), { code: '23505' });
        }
        state.usedHashes.add(hash);
        const rec = { id: '44444444-4444-4444-8444-444444444444', status: 'approved', amountMinor: params[1], utrHash: hash };
        state.fundRequests.push(rec);
        return { rowCount: 1, rows: [rec] };
      }
      if (q.startsWith('INSERT INTO wallet_entries')) {
        state.ledgerEntries.push({
          walletId: params[0],
          userId: params[1],
          amountMinor: params[2],
          referenceId: params[3],
          idempotencyKey: params[4],
          description: params[5],
        });
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith('INSERT INTO admin_audit_logs')) {
        state.auditLogs.push(params);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
    release: () => {},
  };

  const mockDb = {
    connect: async () => mockClient,
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_bank_accounts')) {
        return {
          rowCount: 1,
          rows: [{ id: BANK_ID, bank_name: 'HDFC Bank', account_number: '50200012345678' }],
        };
      }
      if (q.includes('FROM users')) {
        return {
          rowCount: 1,
          rows: [{
            id: USER_ID,
            username: 'ravi01',
            name: 'Ravi Sharma',
            business_name: 'Ravi Telecom',
            email: 'ravi@example.com',
            phone_ciphertext: '',
          }],
        };
      }
      if (q.includes('FROM wallet_fund_requests WHERE transaction_id_hash')) {
        return state.usedHashes.has(params[0]) ? { rowCount: 1, rows: [{ id: 'dup' }] } : { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  let resStatus = 0;
  let resPayload = null;
  const { handleAdminFundTransfer } = createAdminFundTransferPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(BigInt(m || 0)) / 100).toFixed(2),
    encryptFundField: (v) => Buffer.from(String(v)),
    decryptFundField: (b) => String(b),
    fundFieldHash: (_f, v) => `hash:${v}`,
    sendNotificationEvent: async (ev) => { notifications.push(ev); },
    sendJson: (_res, status, payload) => { resStatus = status; resPayload = payload; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  await handleAdminFundTransfer(
    {},
    {},
    { id: ADMIN_ID, username: 'admin' },
    {
      userId: USER_ID,
      amount: '2500.50',
      paymentMode: 'IMPS',
      bankId: BANK_ID,
      utrNumber: 'utr99887766',
      remark: 'Direct settlement',
    },
  );

  assert.equal(resStatus, 200);
  assert.equal(resPayload.ok, true);
  assert.equal(resPayload.prevBalance, '500.00');
  assert.equal(resPayload.newBalance, '3000.50');
  assert.equal(resPayload.utrNumber, 'UTR99887766');
  assert.equal(state.walletBalanceMinor, 300050n);
  assert.equal(state.fundRequests.length, 1);
  assert.equal(state.ledgerEntries.length, 1);
  assert.match(state.ledgerEntries[0].description, /UTR99887766/);
  assert.equal(state.auditLogs.length, 1);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].eventKey, 'credit_note');

  // Duplicate UTR check must reject with 409
  await assert.rejects(
    () => handleAdminFundTransfer(
      {},
      {},
      { id: ADMIN_ID, username: 'admin' },
      {
        userId: USER_ID,
        amount: '100',
        paymentMode: 'UPI',
        bankId: BANK_ID,
        utrNumber: 'UTR99887766',
      },
    ),
    (err) => err && err.statusCode === 409,
  );

  // Invalid negative/zero amount must reject with 400
  await assert.rejects(
    () => handleAdminFundTransfer(
      {},
      {},
      { id: ADMIN_ID, username: 'admin' },
      {
        userId: USER_ID,
        amount: '0',
        paymentMode: 'UPI',
        bankId: BANK_ID,
        utrNumber: 'UTRNEW1122',
      },
    ),
    (err) => err && err.statusCode === 400,
  );
});
