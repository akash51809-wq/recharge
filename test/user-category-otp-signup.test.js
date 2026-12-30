'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const { createUserOtpAuth } = require('../lib/user-otp-auth');
const createUserRechargePage = require('../pages/user-recharge');
const { renderUserSignupPageHtml } = require('../pages/user-signup-page');
const createBuyerApiService = require('../lib/buyer-api-service');
const createAdminUserAddPage = require('../pages/admin-user-add');
const createAdminUserListPage = require('../pages/admin-user-list');
const { fetchBrowsePlans, loadCopiedMobilePlansDataset, seedDefaultRechargePlans } = require('../lib/plan-api-service');

function createMockRequest(method, url, bodyObj = null, headers = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { host: '127.0.0.1:3000', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  process.nextTick(() => {
    if (bodyObj !== null) {
      req.emit('data', Buffer.from(JSON.stringify(bodyObj), 'utf8'));
    }
    req.emit('end');
  });
  return req;
}

function createMockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = { ...hdrs };
      this.headersSent = true;
    },
    end(chunk = '') {
      this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
    },
  };
}

function buildTestDeps({ initialUser = null } = {}) {
  const otpChallenges = new Map();
  const usersByUsername = new Map();
  const wallets = new Set();
  const sessions = [];

  if (initialUser) {
    usersByUsername.set(initialUser.username, { ...initialUser });
  }

  function handleQuery(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('BEGIN') || q.startsWith('COMMIT') || q.startsWith('ROLLBACK') || q.startsWith('ALTER TABLE')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM users WHERE phone_lookup_hash')) {
      const targetUser = [...usersByUsername.values()].find(
        (u) => u.phone_lookup_hash === params[0] || u.username.toLowerCase() === String(params[1] || '').toLowerCase(),
      );
      return targetUser ? { rowCount: 1, rows: [targetUser] } : { rowCount: 0, rows: [] };
    }
    if (q.startsWith('INSERT INTO otp_challenges')) {
      const [hashKey, otpHash, purpose] = params;
      otpChallenges.set(hashKey, {
        phone_lookup_hash: hashKey,
        otp_hash: otpHash,
        purpose,
        expires_at: new Date(Date.now() + 5 * 60_000),
        attempts: 0,
        consumed_at: null,
      });
      return { rowCount: 1, rows: [{ phone_lookup_hash: hashKey }] };
    }
    if (q.includes('FROM otp_challenges WHERE phone_lookup_hash = $1')) {
      const row = otpChallenges.get(params[0]);
      return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
    }
    if (q.startsWith('UPDATE otp_challenges SET attempts = attempts + 1')) {
      const row = otpChallenges.get(params[0]);
      if (row) row.attempts += 1;
      return { rowCount: row ? 1 : 0, rows: [] };
    }
    if (q.startsWith('UPDATE otp_challenges SET consumed_at = now()')) {
      const row = otpChallenges.get(params[0]);
      if (row) row.consumed_at = new Date();
      return { rowCount: row ? 1 : 0, rows: [] };
    }
    if (q.startsWith('DELETE FROM otp_challenges')) {
      otpChallenges.delete(params[0]);
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('INSERT INTO users')) {
      const [username, name, phoneCiphertext, phoneHash, passwordHash] = params;
      const newUser = {
        id: '11111111-1111-4111-8111-111111111111',
        username,
        name,
        phone_ciphertext: phoneCiphertext,
        phone_lookup_hash: phoneHash,
        password_hash: passwordHash,
        role: 'user',
        user_type: 'USER',
        status: 'active',
        deleted_at: null,
      };
      usersByUsername.set(username, newUser);
      return { rowCount: 1, rows: [newUser] };
    }
    if (q.startsWith('INSERT INTO wallets')) {
      wallets.add(params[0]);
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('INSERT INTO user_sessions')) {
      sessions.push({ userId: params[0], tokenHash: params[1] });
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  }

  const db = {
    async query(sql, params) {
      return handleQuery(sql, params);
    },
    async connect() {
      return {
        async query(sql, params) {
          return handleQuery(sql, params);
        },
        release() {},
      };
    },
  };

  const sentWhatsApp = [];

  const deps = {
    db,
    otpChallenges,
    usersByUsername,
    wallets,
    sessions,
    sentWhatsApp,
    normalizeIndianMobile(val) {
      const digits = String(val || '').replace(/[\s()-]/g, '');
      const normalized = /^\d{10}$/.test(digits) ? `+91${digits}` : digits;
      if (!/^\+91[6-9]\d{9}$/.test(normalized)) {
        throw Object.assign(new Error('Invalid mobile'), { statusCode: 400 });
      }
      return normalized;
    },
    lookupMobile(mobile) {
      return crypto.createHmac('sha256', 'test-mobile-key').update(mobile).digest('hex');
    },
    encryptMobile(mobile) {
      return Buffer.from(mobile, 'utf8');
    },
    otpDigest(phoneHash, otp, purpose) {
      return crypto.createHmac('sha256', 'test-otp-key').update(`${purpose}:${phoneHash}:${otp}`).digest();
    },
    constantTimeEqual(a, b) {
      const ba = Buffer.from(a);
      const bb = Buffer.from(b);
      return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
    },
    async allowRate() {
      return true;
    },
    clientAddress() {
      return '127.0.0.1';
    },
    checkSameOrigin() {},
    async readJson(req) {
      return await new Promise((resolve) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(text ? JSON.parse(text) : {});
        });
      });
    },
    sendJson(res, status, payload, headers = {}) {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(payload));
    },
    httpError(msg, statusCode) {
      return Object.assign(new Error(msg), { statusCode });
    },
    argon2: {
      argon2id: 2,
      async hash(val) {
        return `hash:${val}`;
      },
    },
    crypto,
    SESSION_DURATION_SECONDS: 43200,
    sessionCookie(tok) {
      return `exchange_session=${tok}; Path=/; HttpOnly`;
    },
    async sendNotificationEvent({ params, recipientMobile }) {
      sentWhatsApp.push({ mobile: recipientMobile, otp: params.otp });
      return { whatsapp: { sent: true } };
    },
    async sendWhatsappNotification({ toNumber, message }) {
      sentWhatsApp.push({ mobile: toNumber, message });
      return { sent: true };
    },
    decryptServiceConfig: () => ({}),
    baileysWhatsappService: { getStatus: () => ({ isConnected: true }) },
    getClientIp: () => '127.0.0.1',
    parseUserAgent: () => ({ deviceType: 'Desktop', deviceName: 'PC', osName: 'Windows', browserName: 'Chrome' }),
    resolveLocationAsync: async () => 'Localhost',
  };

  return deps;
}

test('USER WhatsApp OTP signup creates strict USER category, wallet, session cookie & redirects to /recharge', async () => {
  const deps = buildTestDeps();
  const { sendUserWhatsappOtp, verifyUserWhatsappOtp } = createUserOtpAuth(deps);

  const sendReq = createMockRequest('POST', '/api/auth/user-otp/send', { mobile: '9876543210' });
  const sendRes = createMockResponse();
  await sendUserWhatsappOtp(sendReq, sendRes);

  assert.equal(sendRes.statusCode, 200);
  const sendBody = JSON.parse(sendRes.body);
  assert.equal(sendBody.ok, true);
  assert.equal(deps.sentWhatsApp.length, 1);
  assert.equal(deps.sentWhatsApp[0].mobile, '+919876543210');

  const otp = deps.sentWhatsApp[0].otp;
  assert.match(otp, /^\d{6}$/);

  const verifyReq = createMockRequest('POST', '/api/auth/user-otp/verify', {
    mobile: '9876543210',
    otp,
    portal: 'web',
    service: 'dth',
  });
  const verifyRes = createMockResponse();
  await verifyUserWhatsappOtp(verifyReq, verifyRes);

  assert.equal(verifyRes.statusCode, 201);
  const verifyBody = JSON.parse(verifyRes.body);
  assert.equal(verifyBody.ok, true);
  assert.equal(verifyBody.isNewUser, true);
  assert.equal(verifyBody.redirect, '/?service=dth');
  assert.equal(verifyBody.user.userType, 'USER');
  assert.equal(verifyBody.user.role, 'user');
  assert.ok(String(verifyRes.headers['set-cookie']).includes('exchange_session='));
  assert.equal(deps.wallets.size, 1);
  assert.equal(deps.sessions.length, 1);
});

test('USER WhatsApp OTP logs in existing USER cleanly for mobile portal and issues bearer token', async () => {
  const deps = buildTestDeps({
    initialUser: {
      id: '22222222-2222-4222-8222-222222222222',
      username: '9876543211',
      name: 'User 9876543211',
      role: 'user',
      user_type: 'USER',
      status: 'active',
      deleted_at: null,
      phone_lookup_hash: crypto.createHmac('sha256', 'test-mobile-key').update('+919876543211').digest('hex'),
    },
  });
  const { sendUserWhatsappOtp, verifyUserWhatsappOtp } = createUserOtpAuth(deps);

  await sendUserWhatsappOtp(createMockRequest('POST', '/api/auth/user-otp/send', { mobile: '9876543211' }), createMockResponse());
  const otp = deps.sentWhatsApp[0].otp;

  const verifyRes = createMockResponse();
  await verifyUserWhatsappOtp(
    createMockRequest('POST', '/api/auth/user-otp/verify', { mobile: '9876543211', otp, portal: 'mobile' }),
    verifyRes,
  );

  assert.equal(verifyRes.statusCode, 200);
  const body = JSON.parse(verifyRes.body);
  assert.equal(body.isNewUser, false);
  assert.equal(body.redirect, '/recharge');
  assert.equal(body.user.userType, 'USER');
  assert.ok(typeof body.token === 'string' && body.token.length > 20);
});

test('USER WhatsApp OTP blocks API User and Admin numbers from hijacking via USER OTP', async () => {
  const deps = buildTestDeps({
    initialUser: {
      id: '33333333-3333-4333-8333-333333333333',
      username: '9876543212',
      name: 'API Partner',
      role: 'user',
      user_type: 'API',
      status: 'active',
      deleted_at: null,
      phone_lookup_hash: crypto.createHmac('sha256', 'test-mobile-key').update('+919876543212').digest('hex'),
    },
  });
  const { sendUserWhatsappOtp } = createUserOtpAuth(deps);

  await assert.rejects(
    () => sendUserWhatsappOtp(createMockRequest('POST', '/api/auth/user-otp/send', { mobile: '9876543212' }), createMockResponse()),
    (err) => err.statusCode === 403 && /Admin or API User/i.test(err.message),
  );
});

test('Buyer WebService API blocks category USER from calling B2B API endpoints', async () => {
  const mockDb = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          id: '44444444-4444-4444-8444-444444444444',
          username: '9876543210',
          name: 'Consumer User',
          role: 'user',
          user_type: 'USER',
          status: 'active',
        }],
      };
    },
  };
  const service = createBuyerApiService({
    db: mockDb,
    formatMinorUnits: (v) => String(v),
    encryptMobile: (v) => Buffer.from(v),
    decryptMobile: (b) => b.toString('utf8'),
    decryptServiceConfig: () => ({}),
    fetchOperatorLookup: async () => null,
    sendJson(res, status, data) {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
    forwardRechargeToAdmin: async () => ({ status: 'PENDING' }),
  });

  const res = createMockResponse();
  await service.handleBuyerBalance(
    createMockRequest('GET', '/webservices/api/balance?username=9876543210&api_token=tok_fake'),
    res,
    new URL('http://127.0.0.1:3000/webservices/api/balance?username=9876543210&api_token=tok_fake'),
  );
  assert.equal(res.statusCode, 403);
  const body = JSON.parse(res.body);
  assert.match(body.message || body.error || '', /API User/i);
});

test('Website quick signup HTML and Recharge shell HTML render cleanly with no recharge code', async () => {
  const signupHtml = renderUserSignupPageHtml({ websiteName: 'Easy Recharge Solution' });
  assert.match(signupHtml, /\/api\/auth\/user-otp\/send/);
  assert.match(signupHtml, /\/api\/auth\/user-otp\/verify/);
  assert.match(signupHtml, /WhatsApp Instant Signup \(USER\)/);

  const mockDb = {
    async query(sql) {
      if (sql.includes('website_settings')) return { rows: [{ website_name: 'Easy Recharge Solution' }] };
      if (sql.includes('wallets')) return { rows: [{ balance_minor: '0' }] };
      return { rows: [] };
    },
  };
  const { sendUserRechargePage } = createUserRechargePage({ db: mockDb });
  const res = createMockResponse();
  await sendUserRechargePage({ id: 'u1', username: '9876543210', name: 'User 9876543210' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Recharge Option/);
  assert.match(res.body, /CATEGORY: USER/);
  assert.doesNotMatch(res.body, /\/webservices\/api\/recharge/);
});

test('Admin Add User & Users List expose USER category option and filter cleanly', async () => {
  const addMockDb = { async query() { return { rows: [] }; } };
  const { sendAdminUserAddPage } = createAdminUserAddPage({
    db: addMockDb,
    encryptMobile: (m) => Buffer.from(m),
    normalizeIndianMobile: (m) => m,
    lookupMobile: (m) => m,
    argon2: { argon2id: 2, async hash(v) { return v; } },
    sendNotificationEvent: async () => {},
    decryptServiceConfig: () => ({}),
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });
  const addRes = createMockResponse();
  await sendAdminUserAddPage({ name: 'Admin', username: 'admin' }, addRes);
  assert.equal(addRes.statusCode, 200);
  assert.match(addRes.body, /<option value="USER">USER<\/option>/);

  const listMockDb = {
    async query(sql) {
      if (sql.includes('SELECT count')) return { rows: [{ total: 1 }] };
      if (sql.includes('FROM users u')) {
        return {
          rows: [{
            id: '55555555-5555-4555-8555-555555555555',
            username: '9876543210',
            name: 'User 9876543210',
            business_name: '',
            user_type: 'USER',
            account_type: 'P2P',
            email: '',
            phone_ciphertext: Buffer.from('+919876543210'),
            status: 'active',
            created_at: new Date(),
            deleted_at: null,
            balance_minor: '0',
          }],
        };
      }
      return { rows: [] };
    },
  };
  const { sendAdminUserListPage } = createAdminUserListPage({
    db: listMockDb,
    formatMinorUnits: () => '0.00',
    decryptMobile: () => '+919876543210',
    normalizeIndianMobile: (m) => m,
    lookupMobile: (m) => m,
  });
  const listRes = createMockResponse();
  await sendAdminUserListPage({ name: 'Admin', username: 'admin' }, listRes, new URLSearchParams('userType=USER'));
  assert.equal(listRes.statusCode, 200);
  assert.match(listRes.body, /USER \(Signup\)/);
  assert.match(listRes.body, /<option value="USER" selected>USER<\/option>/);
});

test('fetchBrowsePlans loads plans from recharge_plans DB cleanly for selected operator & circle', async () => {
  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM recharge_plans')) {
        return {
          rowCount: 2,
          rows: [
            { operator_name: 'Airtel', category: 'Unlimited', amount_minor: '29900', validity: '28 Days', data_benefit: '1.5GB/Day', description: 'Unlimited Calls + 1.5GB/day', circle_name: 'UP East' },
            { operator_name: 'Airtel', category: 'Data', amount_minor: '9900', validity: '2 Days', data_benefit: 'Unlimited', description: 'Data Pack 99', circle_name: 'All' },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const result = await fetchBrowsePlans({
    db: mockDb,
    decryptServiceConfig: () => ({}),
    operatorName: 'Airtel',
    circleName: 'UP East',
  });
  assert.equal(result.ok, true);
  assert.equal(result.plans.length, 2);
  assert.deepEqual(result.categories, ['Data', 'Unlimited']);
  assert.equal(result.plans[0].amount, 99);
  assert.equal(result.plans[1].amount, 299);
});

test('Landing page enforces 15m inactivity logout guard and masks upstream IP errors cleanly', async () => {
  const fs = require('fs');
  const path = require('path');
  const landingSrc = fs.readFileSync(path.join(__dirname, '..', 'pages', 'front-landing-page.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

  assert.match(landingSrc, /USER_IDLE_LIMIT_MS = 15 \* 60 \* 1000/);
  assert.match(landingSrc, /reason:\s*'inactivity_15m'/);
  assert.match(landingSrc, /invalid ip\|whitelist/i);
  assert.match(indexSrc, /USER_INACTIVITY_TIMEOUT_MS = 15 \* 60 \* 1000/);
  assert.match(indexSrc, /interval '15 minutes'/);
  assert.match(indexSrc, /inactivity_15m/);
  assert.match(indexSrc, /handlePublicOperatorLookup/);
});

test('Copied mobile_plans.json dataset has all operators and seedDefaultRechargePlans + fetchBrowsePlans serve any circle', async () => {
  const dataset = loadCopiedMobilePlansDataset();
  assert.equal(dataset.length, 112);
  const ops = new Set(dataset.map((d) => d.operatorName));
  assert.deepEqual([...ops].sort(), ['Airtel', 'BSNL', 'Jio', 'VI']);

  const insertedRows = [];
  const mockDb = {
    async query(sql, params) {
      if (sql.includes('SELECT lower(operator_name)')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO recharge_plans')) {
        insertedRows.push({
          operator_name: params[0],
          operator_code: params[1],
          circle_name: params[2],
          category: params[3],
          amount_minor: params[4],
          validity: params[5],
          data_benefit: params[6],
          description: params[7],
        });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('FROM recharge_plans')) {
        const op1 = String(params[0] || '').toLowerCase();
        const op4 = String(params[3] || '').toLowerCase();
        const filtered = insertedRows.filter((r) => !op1 || r.operator_name.toLowerCase() === op1 || r.operator_name.toLowerCase() === op4);
        return { rowCount: filtered.length, rows: filtered };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const seedRes = await seedDefaultRechargePlans(mockDb);
  assert.equal(seedRes.inserted, 112);

  const jioUpEast = await fetchBrowsePlans({ db: mockDb, decryptServiceConfig: () => ({}), operatorName: 'JIO', circleName: 'UP East' });
  assert.equal(jioUpEast.ok, true);
  assert.equal(jioUpEast.plans.length, 29);

  const airtelDelhi = await fetchBrowsePlans({ db: mockDb, decryptServiceConfig: () => ({}), operatorName: 'Airtel', circleName: 'Delhi' });
  assert.equal(airtelDelhi.ok, true);
  assert.equal(airtelDelhi.plans.length, 37);
});
