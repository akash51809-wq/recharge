'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminFundRequestsPage = require('../pages/admin-fund-requests');
const createAdminUserListPage = require('../pages/admin-user-list');

test('Admin Fund Requests Page - Renders KPI Summary Cards, colored badges, and filter tabs', async () => {
  const mockDb = {
    async query(sql) {
      return {
        rows: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            amount_minor: '500000', // ₹5,000.00
            bank_code: 'HDFC',
            payment_mode: 'UPI',
            wallet_type: 'buyer',
            proof_mime: 'image/jpeg',
            source_account_ciphertext: 'enc_acc',
            transaction_id_ciphertext: 'enc_tx',
            status: 'pending',
            review_note: null,
            created_at: new Date().toISOString(),
            bank_account_id: '22222222-2222-2222-2222-222222222222',
            username: 'buyer01',
            name: 'Buyer One',
            bank_display: 'HDFC Bank',
            deposit_account_num: '1234567890',
          },
          {
            id: '33333333-3333-3333-3333-333333333333',
            amount_minor: '1000000', // ₹10,000.00
            bank_code: 'ICICI',
            payment_mode: 'IMPS',
            wallet_type: 'seller',
            proof_mime: null,
            source_account_ciphertext: 'enc_acc2',
            transaction_id_ciphertext: 'enc_tx2',
            status: 'approved',
            review_note: 'Verified in bank statement',
            created_at: new Date().toISOString(),
            bank_account_id: null,
            username: 'seller01',
            name: 'Seller One',
            bank_display: 'ICICI Bank',
            deposit_account_num: '9876543210',
          },
        ],
        rowCount: 2,
      };
    },
  };

  const page = createAdminFundRequestsPage({
    db: mockDb,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    decryptFundField: (v, type) => (type === 'transaction' ? 'UTR123456789' : '9988776655'),
  });

  let capturedHtml = '';
  const res = {
    writeHead(code, headers) {
      assert.equal(code, 200);
      assert.equal(headers['content-type'], 'text/html; charset=utf-8');
    },
    end(html) {
      capturedHtml = html;
    },
  };

  await page.sendAdminFundRequestsPage({ role: 'admin', username: 'admin' }, res);

  // KPI cards
  assert.match(capturedHtml, /Pending Approval/);
  assert.match(capturedHtml, /Approved Requests/);
  assert.match(capturedHtml, /Rejected Requests/);
  assert.match(capturedHtml, /Total Volume/);
  assert.match(capturedHtml, /5000\.00/);
  assert.match(capturedHtml, /10000\.00/);

  // Colored badges & columns
  assert.match(capturedHtml, /UPI/);
  assert.match(capturedHtml, /IMPS/);
  assert.match(capturedHtml, /Buyer/);
  assert.match(capturedHtml, /Seller/);
  assert.match(capturedHtml, /UTR123456789/);
  assert.match(capturedHtml, /copy-btn/);
  assert.match(capturedHtml, /View Slip/);
  assert.match(capturedHtml, /Approve/);
  assert.match(capturedHtml, /Reject/);
  assert.match(capturedHtml, /Verified in bank statement/);
});

test('Admin User List Page - Uses compact top layout to free vertical space', async () => {
  const mockDb = {
    async query(sql) {
      const s = String(sql);
      if (/ALTER TABLE|CREATE INDEX/i.test(s)) return { rows: [] };
      if (/SELECT count\(\*\)/i.test(s)) return { rows: [{ total: 1 }] };
      return {
        rows: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            username: 'testuser',
            name: 'Test User',
            email: 'test@example.com',
            phone_ciphertext: null,
            status: 'active',
            created_at: new Date().toISOString(),
            address: '123 Market St',
            pincode: '110001',
            state: 'Delhi',
            city: 'New Delhi',
            callback_url: null,
            api_token: null,
            parent_id: null,
            parent_username: null,
            parent_name: null,
            balance_minor: 50000,
          },
        ],
        rowCount: 1,
      };
    },
  };

  const page = createAdminUserListPage({
    db: mockDb,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    decryptMobile: () => '9876543210',
    normalizeIndianMobile: (m) => m,
    lookupMobile: () => null,
  });

  let capturedHtml = '';
  const res = {
    writeHead(code, headers) {
      assert.equal(code, 200);
    },
    end(html) {
      capturedHtml = html;
    },
  };

  await page.sendAdminUserListPage({ role: 'admin', username: 'admin' }, res, new URLSearchParams());

  // Compact layout assertions
  assert.match(capturedHtml, /user-page\{padding:4px 8px 12px\}/);
  assert.match(capturedHtml, /Registered Users/);
  assert.match(capturedHtml, /testuser/);
  assert.match(capturedHtml, /Test User/);
  assert.match(capturedHtml, /userFiltersFormWrap/);
});

test('Admin Add Users Page - Compact Reference Layout, Validation & DB Creation Flow', async () => {
  const createAdminUserAddPage = require('../pages/admin-user-add');
  const executedSql = [];
  const mockClient = {
    query: async (sql, params) => {
      executedSql.push({ sql, params });
      if (sql.includes('SELECT id FROM users') && sql.includes('deleted_at IS NULL')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INSERT INTO users')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'aaaa1111-2222-4333-8444-555566667777',
            username: params[0],
            name: params[1],
            business_name: params[2],
            status: params[12],
            email: params[3],
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release: () => {},
  };

  const mockDb = {
    query: async (sql) => {
      if (sql.includes('FROM users')) {
        return { rowCount: 1, rows: [{ id: 'bbbb1111-2222-4333-8444-555566667777', username: '9988776655', name: 'Parent Partner', business_name: 'Parent Firm' }] };
      }
      return { rowCount: 0, rows: [] };
    },
    connect: async () => mockClient,
  };

  let jsonRes = null;
  const { sendAdminUserAddPage, handleAdminCreateUser } = createAdminUserAddPage({
    db: mockDb,
    encryptMobile: (m) => Buffer.from(m),
    normalizeIndianMobile: (m) => {
      const d = String(m || '').replace(/\D/g, '').slice(-10);
      if (d.length !== 10) throw new Error('Invalid mobile');
      return d;
    },
    lookupMobile: (m) => `hash_${m}`,
    argon2: { argon2id: 2, hash: async (p) => `hashed_${p}` },
    sendJson: (_res, code, body) => { jsonRes = { code, body }; },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let addHtml = '';
  await sendAdminUserAddPage(
    { id: 'adm-1', username: 'admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { addHtml = String(c); } },
  );

  // Verify compact theme + sections + no AEPS dual wallet
  assert.ok(addHtml.includes('id="dashSidebar"'), 'Uses Dashboard left sidebar');
  assert.ok(addHtml.includes('Company Details') && addHtml.includes('Personal Details') && addHtml.includes('Bank Details'), 'Has 3 detail cards');
  assert.ok(addHtml.includes('KYC Details') && addHtml.includes('Low Balance Alert Settings'), 'Has KYC and Alert sections');
  assert.ok(addHtml.includes('> Save</button>') && addHtml.includes('> Reset</button>'), 'Has Save and Reset buttons');
  assert.ok(!addHtml.includes('Capping Balance AEPS'), 'Omits removed dual-wallet AEPS field');

  await handleAdminCreateUser({}, {}, {
    userType: 'API',
    cappingBalance: '5000',
    accountType: 'P2P',
    status: 'active',
    firmName: 'Demo Recharge Tech',
    address: '12 MG Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    personName: 'Rahul Sharma',
    email: 'rahul@example.com',
    mobile: '9876543210',
    ifscCode: 'HDFC0001234',
    panNumber: 'ABCDE1234F',
    aadharNumber: '123456789012',
    firstAlert: '100000',
  });

  assert.strictEqual(jsonRes.code, 201);
  assert.strictEqual(jsonRes.body.ok, true);
  assert.strictEqual(jsonRes.body.user.username, '9876543210');
  assert.ok(executedSql.some((q) => q.sql.includes('INSERT INTO users')), 'Inserts user record');
  assert.ok(executedSql.some((q) => q.sql.includes('INSERT INTO wallets')), 'Creates unified INR wallet');
  assert.ok(executedSql.some((q) => q.sql.includes('INSERT INTO user_kyc')), 'Saves KYC record');
});
