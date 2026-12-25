'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { getClientIp, verifyIpWhitelisted } = require('../lib/client-ip');
const createBuyerApiService = require('../lib/buyer-api-service');
const createUserApiConfigurationsPage = require('../pages/user-api-configurations');

function httpError(msg, statusCode = 400) {
  const err = new Error(msg);
  err.statusCode = statusCode;
  return err;
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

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

test('Security: Anti-Spoofing X-Forwarded-For cannot bypass IP whitelist', () => {
  // Leftmost IP is attacker-injected spoof; real client is 198.51.100.77 before proxy 10.0.0.2
  const req = {
    socket: { remoteAddress: '10.0.0.2' },
    headers: { 'x-forwarded-for': '203.0.113.50, 198.51.100.77, 10.0.0.2' },
  };
  const resolved = getClientIp(req);
  assert.strictEqual(resolved, '198.51.100.77');
  assert.strictEqual(verifyIpWhitelisted(resolved, ['203.0.113.50']), false);

  // Direct untrusted client spoofing header
  const directReq = {
    socket: { remoteAddress: '198.51.100.88' },
    headers: { 'x-forwarded-for': '203.0.113.50', 'cf-connecting-ip': '203.0.113.50' },
  };
  assert.strictEqual(getClientIp(directReq), '198.51.100.88');
  assert.strictEqual(verifyIpWhitelisted(getClientIp(directReq), ['203.0.113.50']), false);
});

test('API Configurations Page: Save Callback URL, IPs & Regenerated Token invalidates Old Token & enforces Strict IP across Balance/Complain/Recharge', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const userState = {
    id: uid,
    username: 'buyer_api_1',
    name: 'Buyer API',
    role: 'user',
    status: 'active',
    callback_url: null,
    api_token: 'tok_initial_1234567890abcdef',
    wallet_id: 'w-1',
    balance_minor: '50000',
  };
  let ipStore = [];

  const runSql = async (sql, params = []) => {
    if (sql.includes('SELECT id, username, name, callback_url, api_token')) {
      return { rowCount: 1, rows: [userState] };
    }
    if (sql.includes('FROM users u')) {
      const tokenHashParam = params.length >= 2 ? (params.length === 3 ? params[1] : params[0]) : '';
      const rawTokenParam = params.length >= 2 ? (params.length === 3 ? params[2] : params[1]) : params[0];
      if (tokenHashParam === userState.api_token_hash || (userState.api_token && rawTokenParam === userState.api_token)) {
        return { rowCount: 1, rows: [userState] };
      }
      return { rowCount: 0, rows: [] };
    }
    if (sql.includes('SELECT id FROM users WHERE (api_token_hash')) {
      return { rowCount: 0, rows: [] };
    }
    if (sql.includes('UPDATE users SET callback_url')) {
      userState.callback_url = params[0];
      userState.api_token = null;
      userState.api_token_hash = params[1];
      userState.api_token_preview = params[2];
      return { rowCount: 1, rows: [{ api_token_preview: params[2] }] };
    }
    if (sql.includes('DELETE FROM user_whitelisted_ips')) {
      ipStore = [];
      return { rowCount: 0, rows: [] };
    }
    if (sql.includes('INSERT INTO user_whitelisted_ips')) {
      ipStore.push({ id: `ip-${ipStore.length + 1}`, ip_address: params[1], status: 'approved', created_at: new Date().toISOString() });
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes('FROM user_whitelisted_ips')) {
      return { rowCount: ipStore.length, rows: ipStore };
    }
    if (sql.includes('FROM wallets')) {
      return { rowCount: 1, rows: [{ balance_minor: userState.balance_minor, currency: 'INR' }] };
    }
    return { rowCount: 0, rows: [] };
  };

  const mockDb = {
    query: runSql,
    connect: async () => ({ query: runSql, release: () => {} }),
  };

  const pageMod = createUserApiConfigurationsPage({
    db: mockDb,
    assertSafePublicUrl: async (raw) => {
      const u = new URL(raw);
      if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') throw new Error('Private IP blocked');
      return u;
    },
    sendJson,
    httpError,
  });

  // 1. UI Renders cleanly
  const uiRes = makeMockResponse();
  await pageMod.sendUserApiConfigurationsPage(
    { headers: {}, socket: { remoteAddress: '203.0.113.50' } },
    { id: uid, username: 'buyer_api_1', name: 'Buyer API' },
    uiRes,
  );
  assert.strictEqual(uiRes.statusCode, 200);
  assert.match(uiRes.body, /id="acCallbackUrl"/);
  assert.match(uiRes.body, /id="acIpInput"/);
  assert.match(uiRes.body, /id="btnGenToken"/);
  assert.match(uiRes.body, /id="btnSaveApiConfig"/);

  // 2. Reject SSRF private callback URL
  await assert.rejects(
    () => pageMod.handleSaveUserApiConfigurations({}, makeMockResponse(), { id: uid }, {
      callbackUrl: 'http://127.0.0.1:8080/cb',
      whitelistedIps: ['203.0.113.50'],
      apiToken: userState.api_token,
    }),
    /Private IP blocked/,
  );

  // 3. Reject invalid IP format (wildcard / non-IP)
  await assert.rejects(
    () => pageMod.handleSaveUserApiConfigurations({}, makeMockResponse(), { id: uid }, {
      callbackUrl: 'https://client.example.com/webhook',
      whitelistedIps: ['*'],
      apiToken: userState.api_token,
    }),
    /Invalid IP address/,
  );

  // 4. Generate new token & save Callback + IP
  const freshToken = pageMod.generateFreshApiToken();
  assert.notStrictEqual(freshToken, userState.api_token);
  const saveRes = makeMockResponse();
  await pageMod.handleSaveUserApiConfigurations({}, saveRes, { id: uid }, {
    callbackUrl: 'https://client.example.com/webhook',
    whitelistedIps: ['203.0.113.50'],
    apiToken: freshToken,
  });
  assert.strictEqual(saveRes.statusCode, 200);
  assert.strictEqual(userState.callback_url, 'https://client.example.com/webhook');
  assert.strictEqual(userState.api_token, null);
  assert.ok(userState.api_token_hash && userState.api_token_hash.length === 64, 'Token must be stored as HMAC-SHA-256 hash');
  assert.ok(userState.api_token_preview && userState.api_token_preview.includes('••••'), 'Preview must be masked');

  // 5. Enforce Token & IP on Buyer API Service (Recharge, Balance, Complain)
  const buyerService = createBuyerApiService({
    db: mockDb,
    sendJson: (r, code, payload) => {
      r.statusCode = code;
      r.payload = payload;
    },
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    decryptMobile: () => '9876543210',
  });

  // 5a. Old token MUST fail with 401 Invalid API token even from whitelisted IP
  const oldTokRes = {};
  await buyerService.handleBuyerBalance(
    { method: 'GET', headers: {}, socket: { remoteAddress: '203.0.113.50' } },
    oldTokRes,
    new URL('http://localhost/webservices/api/balance?api_token=tok_initial_1234567890abcdef'),
  );
  assert.strictEqual(oldTokRes.statusCode, 401);
  assert.strictEqual(oldTokRes.payload.errorcode, '145');
  assert.match(oldTokRes.payload.message, /Invalid API token/i);

  // 5b. New token from NON-whitelisted IP MUST fail with 403 Invalid IP across Balance, Complain & Recharge
  for (const [fn, path] of [
    ['handleBuyerBalance', '/webservices/api/balance'],
    ['handleBuyerDispute', '/webservices/api/complain'],
    ['handleBuyerRecharge', '/webservices/api/recharge'],
  ]) {
    const blockedRes = {};
    await buyerService[fn](
      {
        method: 'GET',
        headers: { 'x-forwarded-for': '203.0.113.50' }, // spoofed on untrusted direct socket!
        socket: { remoteAddress: '198.51.100.99' },
      },
      blockedRes,
      new URL(`http://localhost${path}?api_token=${freshToken}&number=9876543210&amount=10&operator=AT&ref_id=R1`),
    );
    assert.strictEqual(blockedRes.statusCode, 403, `${fn} must return 403 from unauthorized IP`);
    assert.strictEqual(blockedRes.payload.errorcode, '107');
    assert.match(blockedRes.payload.message, /Invalid IP/i);
  }

  // 5c. New token from exact whitelisted IP succeeds on Balance check
  const okRes = {};
  await buyerService.handleBuyerBalance(
    { method: 'GET', headers: {}, socket: { remoteAddress: '203.0.113.50' } },
    okRes,
    new URL(`http://localhost/webservices/api/balance?api_token=${freshToken}`),
  );
  assert.strictEqual(okRes.statusCode, 200);
  assert.strictEqual(okRes.payload.status, 'SUCCESS');
  assert.strictEqual(okRes.payload.balance, '500.00');
});
