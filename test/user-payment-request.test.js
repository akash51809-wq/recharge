'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { USER_PANEL_MENU, USER_PANEL_PAGES } = require('../config/user-panel-menu');
const createUserPaymentRequestPage = require('../pages/user-payment-request');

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

test('User Panel Menu renames List Payment Request to Payment Request at /accounts/list-payment-request', () => {
  const accountsMenu = USER_PANEL_MENU.find((m) => m.label === 'Accounts');
  assert.ok(accountsMenu, 'Accounts menu exists');
  const prItem = accountsMenu.items.find((i) => i.path === '/accounts/list-payment-request');
  assert.ok(prItem, '/accounts/list-payment-request menu item exists');
  assert.strictEqual(prItem.label, 'Payment Request');

  const pageDef = USER_PANEL_PAGES.get('/accounts/list-payment-request');
  assert.ok(pageDef);
  assert.strictEqual(pageDef.title, 'Payment Request');
});

test('Payment Request Page renders Fund Request Details form, Admin banks, live Amount in Words, default IST Txn Date, UTR, Screenshot & Remark', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const bankId = '22222222-2222-4222-8222-222222222222';
  const reqId = '33333333-3333-4333-8333-333333333333';

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('FROM wallets')) {
        return { rowCount: 1, rows: [{ balance_minor: '125050' }] };
      }
      if (sql.includes('FROM admin_bank_accounts')) {
        return {
          rowCount: 1,
          rows: [{
            id: bankId,
            bank_name: 'HDFC BANK',
            branch_name: 'Mumbai Main',
            account_holder: 'EASY RECHARGE PVT LTD',
            account_number: '50200012345678',
            ifsc_code: 'HDFC0000001',
            billing_info: '24x7 Auto Credit',
            cash_deposit_charges: '0.00',
            upi_id: 'easy@hdfcbank',
            qr_image_url: null,
            bank_logo_url: null,
          }],
        };
      }
      if (sql.includes('FROM wallet_fund_requests')) {
        return {
          rowCount: 1,
          rows: [{
            id: reqId,
            amount_minor: '500000',
            bank_code: 'hdfc bank',
            bank_account_id: bankId,
            payment_mode: 'IMPS',
            status: 'pending',
            review_note: null,
            txn_date: '2026-12-20',
            user_remark: 'Evening settlement',
            proof_mime: 'image/png',
            transaction_id_ciphertext: Buffer.from('UTR987654321'),
            created_at: new Date().toISOString(),
            display_bank: 'HDFC BANK',
            display_account: '50200012345678',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendUserPaymentRequestPage, getTodayIstDate } = createUserPaymentRequestPage({
    db: mockDb,
    formatMinorUnits: (m) => `${BigInt(m) / 100n}.${String(BigInt(m) % 100n).padStart(2, '0')}`,
    decryptFundField: (buf) => buf.toString('utf8'),
    getGeneralSettings: async () => ({ fundRequestMinAmountEnabled: true, fundRequestMinAmount: 100 }),
  });

  const todayIst = getTodayIstDate();
  const res = makeMockResponse();
  await sendUserPaymentRequestPage(
    { id: userId, name: 'Buyer Demo', username: '9876543210', role: 'user' },
    res,
    new URLSearchParams(),
  );

  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, /<title>Payment Request - API User Panel<\/title>/);
  assert.match(res.body, /Fund Request Details/);
  assert.match(res.body, /id="prBankId"[^>]*required/);
  assert.match(res.body, /HDFC BANK \(Mumbai Main\) — 50200012345678/);
  assert.match(res.body, /id="prPaymentMode"[^>]*required/);
  assert.match(res.body, /id="prAmount"[^>]*required/);
  assert.match(res.body, /bindAmountWordsDisplay\('prAmount', 'prAmountWords'\)/);
  assert.match(res.body, new RegExp(`id="prTxnDate"[^>]*type="date"[^>]*value="${todayIst}"[^>]*max="${todayIst}"`));
  assert.match(res.body, /id="prUtr"[^>]*required/);
  assert.match(res.body, /id="prProof"[^>]*type="file"/);
  assert.match(res.body, /id="prRemark"[^>]*required/);
  assert.match(res.body, /50200012345678/);
  assert.match(res.body, /UTR987654321/);
  assert.match(res.body, /Evening settlement/);
  assert.match(res.body, /\/api\/fund-requests\/proof\/33333333-3333-4333-8333-333333333333/);
});
