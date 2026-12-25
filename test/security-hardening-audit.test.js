'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SafeRedisClient } = require('../lib/redis-service');
const { hashApiToken, maskApiToken, generateRawApiToken } = require('../lib/api-token-utils');
const baileysWhatsappService = require('../lib/baileys-whatsapp-service');
const createAdminApiAddPage = require('../pages/admin-api-add');

test('Security #1 & #2: sp_recharge_pre_debit checks idempotency before debiting & revokes PUBLIC execution', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'db', 'migrations', '20261030_recharge_stored_procedures.sql'),
    'utf8',
  );
  const idxInsertEntry = sql.indexOf('INSERT INTO wallet_entries');
  const idxUpdateWallet = sql.indexOf('UPDATE wallets');
  assert.ok(idxInsertEntry > -1 && idxUpdateWallet > -1);
  assert.ok(idxInsertEntry < idxUpdateWallet, 'wallet_entries idempotency reservation MUST precede UPDATE wallets');
  assert.match(sql, /IF v_entry_id IS NULL THEN/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION sp_recharge_pre_debit\(uuid, bigint, text, text, boolean\) FROM PUBLIC;/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION sp_recharge_settle_order\(/i);

  const indexJs = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(indexJs, /REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM PUBLIC;/);
});

test('Security #3: Dual-mode Supplier Callback auth enforces secret, HMAC, and IP whitelist cleanly', async () => {
  const savedSecret = 'cbsec_super_secret_key_99887766';
  let orderQueryCount = 0;

  const buildPage = (cfg) => createAdminApiAddPage({
    db: {
      query: async (sql, params = []) => {
        if (sql.includes('FROM admin_api_connections WHERE lower(callback_slug)')) {
          return {
            rowCount: 1,
            rows: [{
              id: 'api-1',
              name: 'RoundPay Live',
              callback_slug: 'roundpay-live',
              last_balance_value: '500',
              config: cfg,
            }],
          };
        }
        if (sql.includes('UPDATE recharge_orders')) {
          orderQueryCount += 1;
          assert.match(sql, /status IN \('pending', 'processing'\)/i);
          return { rowCount: 1, rows: [{ id: 'ord-1' }] };
        }
        return { rowCount: 0, rows: [] };
      },
    },
    encryptServiceConfig: (d) => Buffer.from(JSON.stringify(d)),
    executeStockApiCall: async () => ({}),
    assertSafePublicUrl: async () => {},
    applyTemplateCredentials: () => ({}),
    DEFAULT_DEVELOPER_APIS: [],
    sendJson: (res, code, data) => { res.statusCode = code; res.data = data; },
    httpError: (msg, code) => { const e = new Error(msg); e.statusCode = code; return e; },
  });

  // Strict mode rejects missing secret (401)
  const strictPage = buildPage({ callbackSecret: savedSecret, requireCallbackAuth: true, allowedCallbackIps: [] });
  await assert.rejects(
    () => strictPage.handleSupplierCallbackWebhook({ headers: {}, socket: { remoteAddress: '203.0.113.5' } }, {}, 'roundpay-live', new URLSearchParams('refId=R1&status=SUCCESS'), {}),
    /authentication secret/i,
  );

  // Rejects mismatched secret even if requireCallbackAuth is false (401)
  const dualPage = buildPage({ callbackSecret: savedSecret, requireCallbackAuth: false, allowedCallbackIps: ['203.0.113.5'] });
  await assert.rejects(
    () => dualPage.handleSupplierCallbackWebhook({ headers: {}, socket: { remoteAddress: '203.0.113.5' } }, {}, 'roundpay-live', new URLSearchParams('refId=R1&status=SUCCESS&secret=wrong'), {}),
    /Invalid callback authentication secret/i,
  );

  // Rejects non-whitelisted IP (403)
  await assert.rejects(
    () => dualPage.handleSupplierCallbackWebhook({ headers: {}, socket: { remoteAddress: '198.51.100.77' } }, {}, 'roundpay-live', new URLSearchParams(`refId=R1&status=SUCCESS&secret=${savedSecret}`), {}),
    /Callback IP is not authorized/i,
  );

  // Valid HMAC signature passes strict mode
  const body = { refId: 'R1', status: 'SUCCESS', operatorId: 'OP999' };
  const sig = crypto.createHmac('sha256', savedSecret).update(`roundpay-live:${JSON.stringify(body)}`).digest('hex');
  const okRes = {};
  await strictPage.handleSupplierCallbackWebhook(
    { headers: { 'x-signature': `sha256=${sig}` }, socket: { remoteAddress: '203.0.113.5' } },
    okRes,
    'roundpay-live',
    new URLSearchParams(),
    body,
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.data.orderUpdated, true);
  assert.equal(orderQueryCount, 1);
});

test('Security #4: No exposed PlanAPI hardcoded credentials remain in application source', () => {
  for (const rel of ['index.js', 'lib/plan-api-service.js', 'pages/admin-plan-api.js', 'pages/admin-service-settings.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.equal(text.includes('amart@74'), false, `${rel} must not contain exposed PlanAPI password`);
  }
});

test('Security #5: API token utility hashes cleanly and hides raw token in preview', () => {
  const tok = generateRawApiToken();
  assert.match(tok, /^tok_/);
  const h1 = hashApiToken(tok, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  const h2 = hashApiToken(tok, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  const preview = maskApiToken(tok);
  assert.ok(preview.includes('••••'));
  assert.equal(preview.endsWith(tok.slice(-4)), true);
  assert.notEqual(preview, tok);
});

test('Security #6: Baileys encrypts session files in DB & blocks path traversal file names', async () => {
  const store = new Map();
  const mockDb = {
    query: async (sql, params) => {
      if (sql.includes('SELECT file_name, file_data FROM whatsapp_session_store')) {
        return {
          rowCount: store.size,
          rows: Array.from(store.entries()).map(([file_name, file_data]) => ({ file_name, file_data })),
        };
      }
      if (sql.includes('INSERT INTO whatsapp_session_store')) {
        store.set(params[0], params[1]);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const origDir = baileysWhatsappService.authDir;
  const origDb = baileysWhatsappService.db;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baileys-sec-test-'));

  try {
    baileysWhatsappService.authDir = tmpDir;
    baileysWhatsappService.setDb(mockDb);
    baileysWhatsappService._syncedFileHashes.clear();
    baileysWhatsappService._syncedFileStats.clear();

    fs.writeFileSync(path.join(tmpDir, 'creds.json'), '{"noiseKey":{"private":"supersecret"}}');
    await baileysWhatsappService.syncSessionToDb();

    const stored = store.get('creds.json');
    assert.ok(stored && stored.startsWith('enc:v1:'), 'Session payload in DB must be AES-256-GCM encrypted');
    assert.equal(stored.includes('supersecret'), false, 'Ciphertext must not leak plaintext secrets');

    // Inject unsafe path-traversal entry into DB mock and verify restore ignores it
    store.set('../pwned.json', baileysWhatsappService.encryptSessionPayload('{"bad":true}'));
    fs.rmSync(path.join(tmpDir, 'creds.json'));

    await baileysWhatsappService.restoreSessionFromDb();
    assert.equal(fs.existsSync(path.join(tmpDir, 'creds.json')), true);
    assert.equal(fs.existsSync(path.resolve(tmpDir, '..', 'pwned.json')), false, 'Path traversal file must NEVER be written');
  } finally {
    baileysWhatsappService.authDir = origDir;
    baileysWhatsappService.setDb(origDb);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Security #7: RedisService allowRate supports atomic Redis Lua eval and in-memory fallback', async () => {
  const memClient = new SafeRedisClient();
  assert.equal(await memClient.allowRate('login:1.2.3.4', 2, 60_000), true);
  assert.equal(await memClient.allowRate('login:1.2.3.4', 2, 60_000), true);
  assert.equal(await memClient.allowRate('login:1.2.3.4', 2, 60_000), false);

  let count = 0;
  memClient.isConnected = true;
  memClient.client = {
    async eval(_script, _n, key, windowMs) {
      assert.equal(key, 'ratelimit:otp:999');
      assert.equal(windowMs, '30000');
      count += 1;
      return count;
    },
  };
  assert.equal(await memClient.allowRate('otp:999', 1, 30_000), true);
  assert.equal(await memClient.allowRate('otp:999', 1, 30_000), false);
});
