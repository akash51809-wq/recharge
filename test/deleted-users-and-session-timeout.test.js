'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const createAdminUserListPage = require('../pages/admin-user-list');
const createAdminUserLoginHistoryPage = require('../pages/admin-user-login-history');

test('Deleted Users List (/admin/users/deleted) mirrors Users List layout and shows soft-deleted users', async () => {
  const capturedQueries = [];
  const uId = '11111111-1111-4111-8111-111111111111';
  const mockDb = {
    query: async (sql, params = []) => {
      const q = String(sql);
      capturedQueries.push({ q, params });
      if (q.includes('SELECT count(*)::int AS total')) {
        return { rowCount: 1, rows: [{ total: 1 }] };
      }
      if (q.includes('FROM users u LEFT JOIN wallets w')) {
        return {
          rowCount: 1,
          rows: [{
            id: uId,
            username: '9988776655',
            name: 'Ramesh Sharma',
            business_name: 'Sharma Telecom',
            email: 'ramesh@example.com',
            phone_ciphertext: Buffer.from('9988776655'),
            status: 'blocked',
            created_at: new Date('2026-12-01T10:00:00Z'),
            deleted_at: new Date('2026-12-20T12:00:00Z'),
            address: 'MG Road',
            pincode: '110001',
            state: 'Delhi',
            city: 'New Delhi',
            callback_url: 'https://cb.example.com/hook',
            api_token: 'tok-123',
            parent_id: null,
            parent_username: null,
            parent_name: null,
            balance_minor: '25000',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendAdminDeletedUsersPage } = createAdminUserListPage({
    db: mockDb,
    formatMinorUnits: (m) => (Number(m || 0) / 100).toFixed(2),
    decryptMobile: (buf) => (buf ? String(buf) : ''),
    normalizeIndianMobile: (v) => v,
    lookupMobile: () => null,
  });

  let html = '';
  await sendAdminDeletedUsersPage(
    { id: 'adm-1', name: 'Demo Admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { html = String(c); } },
    new URLSearchParams(''),
  );

  assert.ok(capturedQueries.some((c) => c.q.includes('u.deleted_at IS NOT NULL')), 'Must query deleted_at IS NOT NULL');
  assert.ok(html.includes('Deleted Users List'), 'Has Deleted Users List title');
  assert.ok(html.includes('Sharma Telecom'), 'Shows deleted user firm details');
  assert.ok(html.includes('9988776655'), 'Shows deleted user mobile');
  assert.ok(html.includes('250.00'), 'Shows archived wallet balance');
  assert.ok(html.includes('data-view-deleted='), 'Has View Archived Details button');
  assert.ok(html.includes('data-restore='), 'Has Restore User button');
});

test('Login History (/admin/users/login-history) provides For User & For Admin tabs with separate filtering and logout reasons', async () => {
  const queries = [];
  const makeDb = (rows) => ({
    query: async (sql, values = []) => {
      const q = String(sql);
      queries.push({ q, values });
      if (q.includes('COUNT(*) FILTER')) {
        return { rowCount: 1, rows: [{ user_total: 4, admin_total: 2 }] };
      }
      if (q.includes('FROM user_login_logs l')) {
        return { rowCount: rows.length, rows };
      }
      return { rowCount: 0, rows: [] };
    },
  });

  const sampleAdminRow = {
    id: 'aaaa1111-1111-4111-8111-111111111111',
    user_id: 'adm-1',
    username: 'admin',
    name: 'Super Admin',
    role: 'admin',
    ip_address: '49.36.10.22',
    user_agent: 'Chrome',
    device_type: 'Desktop',
    device_name: 'Windows PC',
    os_name: 'Windows 11',
    browser_name: 'Google Chrome',
    browser_version: '122',
    location: 'Delhi, India',
    status: 'success',
    logout_reason: 'inactivity_30m',
    login_at: new Date('2026-12-22T09:00:00Z'),
    last_activity_at: new Date('2026-12-22T09:15:00Z'),
    logout_at: new Date('2026-12-22T09:45:00Z'),
    expires_at: new Date('2026-12-22T21:00:00Z'),
    revoked_at: new Date('2026-12-22T09:45:00Z'),
  };

  // Check For Admin tab
  const adminPage = createAdminUserLoginHistoryPage({ db: makeDb([sampleAdminRow]), sendJson: () => {}, httpError: (m) => new Error(m) });
  let adminHtml = '';
  await adminPage.sendAdminUserLoginHistoryPage(
    { id: 'adm-1', name: 'Super Admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { adminHtml = String(c); } },
    new URLSearchParams('tab=admin'),
  );
  assert.ok(queries.some((x) => x.q.includes("LOWER(COALESCE(l.role, 'user')) = 'admin'")), 'For Admin tab filters role=admin');
  assert.ok(adminHtml.includes('For User') && adminHtml.includes('For Admin'), 'Renders both For User and For Admin tabs');
  assert.ok(adminHtml.includes('Idle Timeout (30m)'), 'Displays 30m inactivity timeout badge');
  assert.ok(adminHtml.includes('Super Admin'), 'Displays admin login record');

  // Check For User tab + Browser Closed badge
  queries.length = 0;
  const userRow = { ...sampleAdminRow, role: 'user', name: 'Buyer One', username: 'B101', logout_reason: 'browser_closed' };
  const userPage = createAdminUserLoginHistoryPage({ db: makeDb([userRow]), sendJson: () => {}, httpError: (m) => new Error(m) });
  let userHtml = '';
  await userPage.sendAdminUserLoginHistoryPage(
    { id: 'adm-1', name: 'Super Admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { userHtml = String(c); } },
    new URLSearchParams('tab=user'),
  );
  assert.ok(queries.some((x) => x.q.includes("LOWER(COALESCE(l.role, 'user')) <> 'admin'")), 'For User tab separates non-admin records');
  assert.ok(userHtml.includes('Browser Closed'), 'Displays Browser Closed badge');
});

test('Session Auto-Logout Security: Session cookies omit Max-Age, 30m idle & window-closing hooks exist in index.js', () => {
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const chromeSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'panel-chrome.js'), 'utf8');

  assert.ok(indexSrc.includes('const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000'), '30-minute inactivity timeout constant defined');
  assert.ok(indexSrc.includes("logout_reason = 'inactivity_30m'"), 'Server revokes idle sessions after 30 minutes');
  assert.ok(indexSrc.includes('/api/auth/window-closing') && indexSrc.includes("logout_reason = 'browser_closed'"), 'Browser close beacon revokes session');
  assert.ok(indexSrc.includes('/api/auth/keepalive'), 'Keepalive endpoint exists');
  assert.ok(indexSrc.includes('Number(maxAge) === 0 ? \'; Max-Age=0\' : \'\''), 'Login cookies are session-only (no Max-Age)');
  assert.ok(chromeSrc.includes('<script src="/auth-client.js"></script>'), 'Both Admin & User shells include /auth-client.js guard');
});
