'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminDashboardPage = require('../pages/admin-dashboard');

function createMockDb(customQueries = {}) {
  return {
    async query(sql, params = []) {
      const s = String(sql).trim();

      // Allow override per test
      for (const [pattern, handler] of Object.entries(customQueries)) {
        if (new RegExp(pattern, 'i').test(s)) {
          return handler(s, params);
        }
      }

      // 7. Today Recharge Transactions & Purchase (Check FIRST before other recharge_orders queries)
      if (/total_txns/i.test(s)) {
        return {
          rows: [{
            total_txns: 120,
            total_volume_minor: '15000000', // ₹150,000.00
            success_txns: 110,
            success_volume_minor: '14200000', // ₹142,000.00
            pending_txns: 7,
            pending_volume_minor: '600000',   // ₹6,000.00
            failed_txns: 3,
            failed_volume_minor: '200000',    // ₹2,000.00
            purchase_cost_minor: '13632000',  // ₹136,320.00
            purchase_margin_minor: '568000',  // ₹5,680.00 (4.0%)
            active_buyers: 28,
          }],
          rowCount: 1,
        };
      }

      // 9. Today Operator-wise Summary
      if (/GROUP BY 1, 2/i.test(s)) {
        return {
          rows: [
            {
              op_name: 'Jio Prepaid',
              service_type: 'Prepaid',
              total_count: 60,
              total_val: '8000000', // ₹80,000.00
              success_count: 58,
              success_val: '7800000',
              failed_count: 1,
              pending_count: 1,
              margin_val: '312000', // ₹3,120.00 (4.0%)
            },
            {
              op_name: 'Airtel Prepaid',
              service_type: 'Prepaid',
              total_count: 40,
              total_val: '5000000', // ₹50,000.00
              success_count: 37,
              success_val: '4700000',
              failed_count: 2,
              pending_count: 1,
              margin_val: '188000', // ₹1,880.00 (4.0%)
            },
            {
              op_name: 'VI Prepaid',
              service_type: 'Prepaid',
              total_count: 20,
              total_val: '2000000', // ₹20,000.00
              success_count: 15,
              success_val: '1700000',
              failed_count: 0,
              pending_count: 5,
              margin_val: '68000',  // ₹680.00 (4.0%)
            },
          ],
          rowCount: 3,
        };
      }

      // 1. Pending Recharge
      if (/WHERE UPPER\(status\) IN \('PENDING'/i.test(s)) {
        return {
          rows: [{ count: 7, amount_minor: '185000' }], // ₹1,850.00
          rowCount: 1,
        };
      }

      // 2. Pending Complaint / Dispute
      if (/FROM recharge_orders r[\s\S]*recharge_disputes d/i.test(s)) {
        return {
          rows: [{ count: 3, amount_minor: '74900' }], // ₹749.00
          rowCount: 1,
        };
      }

      // 3. Pending Payment (Fund Requests)
      if (/FROM wallet_fund_requests/i.test(s)) {
        return {
          rows: [{ count: 5, amount_minor: '2500000' }], // ₹25,000.00
          rowCount: 1,
        };
      }

      // 8. Today Redeem (Payout Requests - check FIRST)
      if (/total_requests/i.test(s)) {
        return {
          rows: [{
            total_requests: 10,
            total_volume_minor: '5000000', // ₹50,000.00
            processed_count: 6,
            processed_volume_minor: '3800000', // ₹38,000.00
            pending_count: 4,
            pending_volume_minor: '1200000',   // ₹12,000.00
            rejected_count: 0,
            rejected_volume_minor: '0',
          }],
          rowCount: 1,
        };
      }

      // 4. Pending Payout Requests
      if (/FROM payout_requests/i.test(s)) {
        return {
          rows: [{ count: 4, amount_minor: '1200000' }], // ₹12,000.00
          rowCount: 1,
        };
      }

      // 5. Pending KYC
      if (/FROM user_kyc/i.test(s)) {
        return {
          rows: [{ count: 2 }],
          rowCount: 1,
        };
      }

      // 6. Pending Bank Approval
      if (/FROM user_bank_accounts/i.test(s)) {
        return {
          rows: [{ count: 6 }],
          rowCount: 1,
        };
      }

      // 10 & 11. Seller API requests
      if (/FROM seller_api_integration_requests ir/i.test(s)) {
        return {
          rows: [
            {
              id: '11111111-1111-1111-1111-111111111111',
              user_id: '22222222-2222-2222-2222-222222222222',
              api_website: 'api.rechargepartner.com',
              api_username: 'partner_api',
              status: 'pending',
              created_at: new Date().toISOString(),
              user_name: 'Test Seller Partner',
              user_username: 'seller99',
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM seller_api_integration_requests/i.test(s)) {
        return {
          rows: [{ count: 3, pending_count: 2, in_progress_count: 1 }],
          rowCount: 1,
        };
      }

      return { rows: [], rowCount: 0 };
    },
  };
}

test('Feature: Admin Dashboard - Renders Pending metrics, Today Core Highlights, and Operator-wise Breakdown', async () => {
  const db = createMockDb();
  const page = createAdminDashboardPage({
    db,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => new Error(`${c}: ${m}`),
  });

  let capturedHtml = '';
  const res = {
    writeHead(code, headers) {
      assert.equal(code, 200);
      assert.equal(headers['content-type'], 'text/html; charset=utf-8');
    },
    end(html) { capturedHtml = html; },
  };

  await page.sendAdminDashboardPage({ role: 'admin', username: 'admin' }, res);

  // 1. Header Command Bar
  assert.match(capturedHtml, /Admin Dashboard &amp; Live Command Center/i);
  assert.match(capturedHtml, /LIVE IST/);
  assert.match(capturedHtml, /id="liveClock"/);
  assert.match(capturedHtml, /Refresh/);

  // 2. Pending Row (4 Cards: Recharge, Complain, Payment, KYC)
  assert.match(capturedHtml, /Pending Recharge/i);
  assert.match(capturedHtml, /\/admin\/reports\/pending-recharge/);
  assert.match(capturedHtml, />7</); // count 7
  assert.match(capturedHtml, /1850\.00/); // ₹1,850.00

  assert.match(capturedHtml, /Pending Complain/i);
  assert.match(capturedHtml, /\/admin\/reports\/complaint\?status=pending/);
  assert.match(capturedHtml, />3</); // count 3
  assert.match(capturedHtml, /749\.00/); // ₹749.00

  assert.match(capturedHtml, /Pending Payment/i);
  assert.match(capturedHtml, /\/admin\/payment\/fund-request/);
  assert.match(capturedHtml, />5</); // count 5
  assert.match(capturedHtml, /25000\.00/); // ₹25,000.00

  assert.match(capturedHtml, /Pending KYC/i);
  assert.match(capturedHtml, /\/admin\/users\/pending-kyc/);
  assert.match(capturedHtml, />2</); // count 2

  // Removed Seller/Payout/Bank Approval cards
  assert.ok(!/Pending Payout/i.test(capturedHtml));
  assert.ok(!/Pending Bank Approval/i.test(capturedHtml));
  assert.ok(!/Seller API Integration Requests/i.test(capturedHtml));

  // 3. Today Core Metrics (Transaction + Purchase)
  assert.match(capturedHtml, /Today Transaction/i);
  assert.match(capturedHtml, /150000\.00/);
  assert.match(capturedHtml, /120 Orders/);
  assert.match(capturedHtml, /Success: <b>110<\/b>/);
  assert.match(capturedHtml, /Pending: <b>7<\/b>/);
  assert.match(capturedHtml, /Failed: <b>3<\/b>/);

  assert.match(capturedHtml, /Today Purchase/i);
  assert.match(capturedHtml, /142000\.00/);
  assert.match(capturedHtml, /110 Executed/);
  assert.match(capturedHtml, /Purchase Cost: <b>₹136320\.00<\/b>/);
  assert.match(capturedHtml, /Margin: ₹5680\.00 \(4\.00%\)/);
  assert.match(capturedHtml, /28 Active/);
  assert.ok(!/Today Redeem/i.test(capturedHtml));

  // 4. Today Operator-Wise Summary Table
  assert.match(capturedHtml, /Today Operator-Wise Summary &amp; Percentage Breakdown/i);
  assert.match(capturedHtml, /Jio Prepaid/);
  assert.match(capturedHtml, /Airtel Prepaid/);
  assert.match(capturedHtml, /VI Prepaid/);
  assert.match(capturedHtml, /TOTAL SUMMARY:/);
  assert.match(capturedHtml, /Share \(% Vol\)/);
  assert.match(capturedHtml, /Avg Ticket \(₹\)/);
  assert.match(capturedHtml, /Success \/ Rate/);
});

test('Feature: Admin Dashboard - Handles Empty DB Gracefully Without Error', async () => {
  const emptyDb = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  };

  const page = createAdminDashboardPage({
    db: emptyDb,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => new Error(`${c}: ${m}`),
  });

  let capturedHtml = '';
  const res = {
    writeHead(code) { assert.equal(code, 200); },
    end(html) { capturedHtml = html; },
  };

  await page.sendAdminDashboardPage({ role: 'admin', username: 'admin' }, res);

  assert.match(capturedHtml, /Admin Dashboard &amp; Live Command Center/i);
  assert.match(capturedHtml, /Pending Recharge/i);
  assert.match(capturedHtml, /Pending Complain/i);
  assert.match(capturedHtml, /Pending Payment/i);
  assert.match(capturedHtml, /Pending KYC/i);
  assert.match(capturedHtml, /No transactions recorded yet for today/i);
});

test('Feature: Admin Dashboard 3D Layout - Compact Hover Sidebar, No Top Search Bar, 3D Stats & Donut, Segment Tables', async () => {
  const db = createMockDb({
    'service_bucket': () => ({
      rows: [
        { service_bucket: 'Mobile', ok_cnt: 443, ok_minor: '14275500', wait_cnt: 0, wait_minor: '0', fail_cnt: 44, fail_minor: '2151200', all_cnt: 511, all_minor: '16378700' },
        { service_bucket: 'DTH', ok_cnt: 5, ok_minor: '250000', wait_cnt: 0, wait_minor: '0', fail_cnt: 0, fail_minor: '0', all_cnt: 5, all_minor: '250000' },
      ],
    }),
    'user_segments': () => ({
      rows: [
        { user_segment: 'Distributors', user_count: 3, kyc_approved_count: 3, balance_sum_minor: '5000000' },
        { user_segment: 'Buyers / Retailers', user_count: 12, kyc_approved_count: 8, balance_sum_minor: '2500000' },
        { user_segment: 'Admin', user_count: 1, kyc_approved_count: 1, balance_sum_minor: '0' },
      ],
    }),
    'success_stat_minor': () => ({
      rows: [{
        success_stat_minor: '14200000',
        pending_stat_minor: '600000',
        failed_stat_minor: '200000',
        total_stat_minor: '15000000',
        margin_stat_minor: '568000',
      }],
    }),
    'display_name': () => ({
      rows: [{ id: 'u1', display_name: 'Alpha Buyer', username: 'alpha01', txn_count: 42, vol_minor: '8400000' }],
    }),
    'FROM public.website_settings': () => ({
      rows: [{ website_name: 'Recharge Live' }],
    }),
  });

  const page = createAdminDashboardPage({
    db,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let capturedHtml = '';
  let capturedHeaders = {};
  const res = {
    writeHead(code, headers) {
      assert.equal(code, 200);
      capturedHeaders = headers;
    },
    end(html) { capturedHtml = html; },
  };

  await page.sendAdminDashboardPage({ role: 'admin', name: 'Super Admin', username: 'admin' }, res);

  // Strict security headers
  assert.equal(capturedHeaders['x-content-type-options'], 'nosniff');
  assert.equal(capturedHeaders['x-frame-options'], 'DENY');
  assert.match(capturedHeaders['content-security-policy'], /default-src 'self'/);

  // Left compact-to-expand hover sidebar without top search bar
  assert.match(capturedHtml, /class="dash-sidebar" id="dashSidebar"/);
  assert.match(capturedHtml, /--sidebar-collapsed-w:\s*78px/);
  assert.match(capturedHtml, /--sidebar-expanded-w:\s*248px/);
  assert.match(capturedHtml, /\.dash-sidebar:hover/);
  assert.ok(!/placeholder="Search"/i.test(capturedHtml), 'Top search bar must NOT exist on dashboard');
  assert.ok(!/Fintrent/i.test(capturedHtml), 'Demo search filter pill must NOT exist');

  // Top utility controls
  assert.match(capturedHtml, /Hi! Super Admin/);
  assert.match(capturedHtml, /id="exchange-global-excel-download"/);
  assert.match(capturedHtml, /id="logout-button"/);

  // Today's Statistics + Contribution 3D Donut
  assert.match(capturedHtml, /TODAY'S STATISTICS/);
  assert.match(capturedHtml, /data-period="daily"/);
  assert.match(capturedHtml, /data-period="weekly"/);
  assert.match(capturedHtml, /data-period="live"/);
  assert.match(capturedHtml, /1,42,755 \(443\)/);
  assert.match(capturedHtml, /TODAY'S CONTRIBUTION/);
  assert.match(capturedHtml, /id="contributionDonutSvg"/);

  // Balance, Account & Recharge Statistics + Top Performers (Single Wallet)
  assert.match(capturedHtml, /Balance Statistics/);
  assert.ok(!/data-bal-tab="buyer"/i.test(capturedHtml));
  assert.match(capturedHtml, /Account Statistics/);
  assert.match(capturedHtml, /Recharge Statistics/);
  assert.match(capturedHtml, /Top Operators/);
  assert.match(capturedHtml, /Top Buyers \(Recharge\)/);
  assert.ok(!/Top API Users \(Recharge\)/i.test(capturedHtml));
  assert.match(capturedHtml, /Alpha Buyer/);
});

test('Security & API: Admin Dashboard JSON endpoint enforces admin role and escapes XSS in HTML', async () => {
  const db = createMockDb({
    'GROUP BY 1, 2': () => ({
      rows: [{
        op_name: '<script>alert(1)</script>Jio',
        service_type: 'Mobile Recharge',
        total_count: 1,
        total_val: '10000',
        success_count: 1,
        success_val: '10000',
        failed_count: 0,
        pending_count: 0,
        margin_val: '200',
      }],
    }),
  });

  let jsonStatus = 0;
  let jsonBody = null;
  const page = createAdminDashboardPage({
    db,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: (res, status, payload) => { jsonStatus = status; jsonBody = payload; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  // 1. Rejects non-admin users
  await assert.rejects(
    () => page.sendAdminDashboardPage({ role: 'user', username: 'u1' }, { writeHead() {}, end() {} }),
    (err) => err.statusCode === 403
  );

  // 2. JSON format works for period=weekly
  await page.sendAdminDashboardPage(
    { role: 'admin', username: 'admin' },
    { writeHead() {}, end() {} },
    new URLSearchParams('format=json&period=weekly')
  );
  assert.equal(jsonStatus, 200);
  assert.equal(jsonBody.period, 'weekly');
  assert.ok(Array.isArray(jsonBody.serviceRows));
  assert.ok(Array.isArray(jsonBody.contributionSlices));

  // 3. Escapes untrusted HTML in rendered page
  let xssHtml = '';
  await page.sendAdminDashboardPage(
    { role: 'admin', name: '<img src=x onerror=alert(1)>', username: 'admin' },
    { writeHead() {}, end(h) { xssHtml = h; } }
  );
  assert.ok(!xssHtml.includes('<script>alert(1)</script>'), 'Must escape script tags in operator name');
  assert.ok(!xssHtml.includes('<img src=x onerror=alert(1)>'), 'Must escape HTML in admin name');
  assert.ok(xssHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;Jio'));
});
