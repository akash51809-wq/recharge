'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const createFrontLandingPage = require('../pages/front-landing-page');
const { createMobileApi } = require('../lib/mobile-api');

describe('Landing Footer APK Link & Mobile API', () => {
  it('Renders Download Mobile App direct APK link in landing page footer', async () => {
    const fakeDb = {
      async query() {
        return { rows: [], rowCount: 0 };
      },
    };
    const { sendFrontLandingPage } = createFrontLandingPage({ db: fakeDb });
    let capturedHtml = '';
    const mockRes = {
      writeHead(status) {
        assert.strictEqual(status, 200);
      },
      end(body) {
        capturedHtml = body.toString('utf8');
      },
    };

    await sendFrontLandingPage({}, mockRes, 'home');
    assert.match(capturedHtml, /href="\/downloads\/easy-recharge-app\.apk"/);
    assert.match(capturedHtml, /download="EasyRechargeSolution\.apk"/);
    assert.match(capturedHtml, /Download Mobile App/);
  });

  it('Streams real APK file with proper Android MIME headers and handles missing APK cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ers-apk-test-'));
    const tempApkPath = path.join(tmpDir, 'test-app.apk');

    const missingApi = createMobileApi({
      db: { query: async () => ({ rows: [] }) },
      getUserWalletData: async () => ({ formatted: { totalBalance: '0.00' }, balanceMinor: 0n }),
      redisService: null,
      sendJson: (res, status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      },
      apkPath: tempApkPath,
    });

    let missingStatus = 0;
    await missingApi.serveApkDownload({ method: 'GET' }, {
      writeHead(s) { missingStatus = s; },
      end() {},
    });
    assert.strictEqual(missingStatus, 404);

    // Create dummy ZIP/APK header fixture file inside tmp
    const apkBytes = Buffer.from('PK\x03\x04test-apk-payload');
    fs.writeFileSync(tempApkPath, apkBytes);

    let okStatus = 0;
    let okHeaders = {};
    const okRes = new (require('node:stream').PassThrough)();
    okRes.writeHead = (s, h) => {
      okStatus = s;
      okHeaders = h;
    };
    const chunks = [];
    okRes.on('data', (c) => chunks.push(c));

    await missingApi.serveApkDownload({ method: 'GET' }, okRes);
    assert.strictEqual(okStatus, 200);
    assert.strictEqual(okHeaders['content-type'], 'application/vnd.android.package-archive');
    assert.strictEqual(okHeaders['content-disposition'], 'attachment; filename="EasyRechargeSolution.apk"');
    assert.deepStrictEqual(Buffer.concat(chunks), apkBytes);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Builds Mobile Dashboard payload from PostgreSQL and uses Redis cache cleanly', async () => {
    const store = new Map();
    const fakeRedis = {
      async get(k) { return store.get(k) || null; },
      async set(k, v) { store.set(k, v); },
    };
    const fakeDb = {
      async query(sql) {
        if (sql.includes('FROM users')) {
          return {
            rows: [{
              id: 7,
              username: '9876543210',
              name: 'Akash Jha',
              business_name: 'ERS Telecom',
              role: 'user',
              city: 'Prayagraj',
              state: 'Uttar Pradesh',
              kyc_status: 'approved',
            }],
          };
        }
        if (sql.includes('FROM recharge_orders') && sql.includes('success_count')) {
          return { rows: [{ success_count: 4, success_minor: '99600', pending_count: 1, margin_minor: '2400' }] };
        }
        if (sql.includes('FROM recharge_orders')) {
          return {
            rows: [{
              id: 101,
              mobile_number: '9876543210',
              operator_name: 'Airtel',
              amount_minor: '24900',
              status: 'successful',
              created_at: new Date('2026-12-25T10:00:00Z'),
            }],
          };
        }
        if (sql.includes('FROM wallet_fund_requests')) {
          return { rows: [] };
        }
        if (sql.includes('FROM user_notifications')) {
          return { rows: [{ cnt: 3 }] };
        }
        if (sql.includes('FROM website_settings')) {
          return { rows: [{ website_name: 'Easy Recharge Solution', news_ticker: 'Live', news_ticker_enabled: true }] };
        }
        return { rows: [] };
      },
    };

    const payloads = [];
    const { handleMobileDashboard } = createMobileApi({
      db: fakeDb,
      getUserWalletData: async () => ({
        balanceMinor: 1245000n,
        formatted: { totalBalance: '12450.00' },
      }),
      redisService: fakeRedis,
      sendJson: (_res, status, data) => payloads.push({ status, data }),
    });

    await handleMobileDashboard({ id: 7, username: '9876543210', name: 'Akash Jha', role: 'user' }, {});
    assert.strictEqual(payloads[0].status, 200);
    assert.strictEqual(payloads[0].data.wallet.balanceFormatted, '12450.00');
    assert.strictEqual(payloads[0].data.unreadNotifications, 3);
    assert.strictEqual(payloads[0].data.recentActivity[0].title, 'Airtel Recharge');

    // Second call should read from Redis cache
    await handleMobileDashboard({ id: 7, username: '9876543210', name: 'Akash Jha', role: 'user' }, {});
    assert.strictEqual(payloads[1].data.cached, true);
  });
});
