'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const createAdminBankListPage = require('../pages/admin-bank-list');
const createAdminFundRequestsPage = require('../pages/admin-fund-requests');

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

test('Manage Bank Detail Page - Renders 3D UI, + Add Bank, Multiple Banks, QR Logo & Requested Table Columns', async () => {
  const b1 = '11111111-1111-4111-8111-111111111111';
  const b2 = '22222222-2222-4222-8222-222222222222';
  const mockDb = {
    query: async () => ({
      rowCount: 2,
      rows: [
        {
          id: b1,
          bank_name: 'HDFC BANK',
          branch_name: 'Mumbai Central',
          account_holder: 'RECHARGE SOLUTIONS',
          account_number: '50200099887766',
          ifsc_code: 'HDFC0000123',
          billing_info: '24x7 Auto Credit',
          cash_deposit_charges: '25.00',
          upi_id: 'recharge@hdfc',
          qr_image_url: '',
          has_logo_data: true,
          has_qr_data: true,
          is_active: true,
        },
        {
          id: b2,
          bank_name: 'ICICI BANK',
          branch_name: 'Delhi CP',
          account_holder: 'RECHARGE SOLUTIONS',
          account_number: '00040511223344',
          ifsc_code: 'ICIC0000004',
          billing_info: 'Zero Fee IMPS',
          cash_deposit_charges: '0.00',
          upi_id: '',
          qr_image_url: 'https://cdn.example.com/icici-qr.png',
          has_logo_data: false,
          has_qr_data: false,
          is_active: true,
        },
      ],
    }),
  };

  const { sendAdminBankListPage } = createAdminBankListPage({ db: mockDb });
  const res = makeMockResponse();
  await sendAdminBankListPage({ name: 'Admin' }, res, '/admin/payments/manage-bank-detail');

  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, /Manage Bank Detail - Admin Panel/);
  assert.match(res.body, /id="dashSidebar"/);
  assert.match(res.body, /id="btnAddBank"[^>]*>.*Add Bank/);
  for (const col of ['Sl No', 'Bank Name', 'Logo', 'Branch Name', 'Account Holder Name', 'Account Number', 'IFSC Code', 'Cash Deposit Charges', 'QR Logo', 'Status', 'Action']) {
    assert.ok(res.body.includes(`>${col}<`), `Table must include column: ${col}`);
  }
  assert.match(res.body, /HDFC BANK/);
  assert.match(res.body, /ICICI BANK/);
  assert.match(res.body, /\/api\/bank-qr\/11111111-1111-4111-8111-111111111111/);
  assert.match(res.body, /id="qrLogoFile"/);
  assert.doesNotMatch(res.body, /93849335819868|S3 SOLUTION/i);
});

test('Pending Fund Request Page - Defaults to Pending tab and shows Txn Date & User Remark', async () => {
  const mockDb = {
    query: async () => ({
      rowCount: 1,
      rows: [{
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        amount_minor: '250000',
        bank_code: 'hdfc bank',
        payment_mode: 'IMPS',
        wallet_type: 'Prepaid',
        proof_mime: 'image/png',
        source_account_ciphertext: null,
        transaction_id_ciphertext: Buffer.from('UTR77889900'),
        status: 'pending',
        review_note: null,
        txn_date: '2026-12-20',
        user_remark: 'Paid via IMPS app',
        created_at: new Date().toISOString(),
        bank_account_id: '11111111-1111-4111-8111-111111111111',
        username: '9876500001',
        name: 'Buyer Test',
        bank_display: 'HDFC BANK',
        deposit_account_num: '50200099887766',
      }],
    }),
  };

  const { sendAdminFundRequestsPage } = createAdminFundRequestsPage({
    db: mockDb,
    formatMinorUnits: (m) => `${BigInt(m) / 100n}.${String(BigInt(m) % 100n).padStart(2, '0')}`,
    decryptFundField: (b) => b.toString('utf8'),
  });

  const res = makeMockResponse();
  await sendAdminFundRequestsPage({ role: 'admin', username: 'admin' }, res, '/admin/payments/pending-fund-request');

  assert.strictEqual(res.statusCode, 200);
  assert.match(res.body, /let currentStatus = "pending"/);
  assert.match(res.body, /UTR77889900/);
  assert.match(res.body, /2026-12-20/);
  assert.match(res.body, /Paid via IMPS app/);
});

test('Index server schema no longer seeds Exchange AXIS BANK row', () => {
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.doesNotMatch(indexSrc, /93849335819868/);
  assert.doesNotMatch(indexSrc, /S3 SOLUTION & SERVICE COMPANY/);
});
