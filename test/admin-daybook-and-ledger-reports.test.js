'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN_PANEL_MENU, renderAdminMenuList } = require('../config/admin-panel-menu');
const createAdminBuyerDaybookPage = require('../pages/admin-buyer-daybook');
const createAdminBuyerLedgerPage = require('../pages/admin-buyer-ledger');

function createMockDb() {
  return {
    async query(sql, params = []) {
      const s = String(sql).trim();

      // Users dropdown query
      if (/SELECT.*FROM users/i.test(s)) {
        return {
          rows: [
            { id: 'u-1', username: 'buyer_one', name: 'Buyer One', business_name: 'Biz 1' },
            { id: 'u-2', username: 'seller_one', name: 'Seller One', business_name: 'Biz 2' },
          ],
          rowCount: 2,
        };
      }

      // Opening balance query
      if (/SELECT[\s\S]*opening_bal[\s\S]*FROM wallet_entries/i.test(s)) {
        return {
          rows: [{ opening_bal: '500000' }], // ₹5,000.00
          rowCount: 1,
        };
      }

      // Period movements query
      if (/SELECT[\s\S]*credits[\s\S]*debits[\s\S]*FROM wallet_entries/i.test(s)) {
        return {
          rows: [{ credits: '200000', debits: '300000' }],
          rowCount: 1,
        };
      }

      // Operator breakdown query (must be checked BEFORE generic purchase_val)
      if (/SELECT[\s\S]*op_name[\s\S]*FROM recharge_orders/i.test(s)) {
        return {
          rows: [
            {
              op_name: 'Jio Prepaid',
              service_type: 'Prepaid',
              total_txns: 3,
              success_txns: 3,
              failed_txns: 0,
              pending_txns: 0,
              total_val: '150000',
              purchase_val: '150000',
              sale_val: '150000',
              cost_val: '144000',
              margin_val: '6000',
            },
            {
              op_name: 'Airtel Prepaid',
              service_type: 'Prepaid',
              total_txns: 2,
              success_txns: 1,
              failed_txns: 1,
              pending_txns: 0,
              total_val: '100000',
              purchase_val: '100000',
              sale_val: '100000',
              cost_val: '96000',
              margin_val: '4000',
            },
          ],
          rowCount: 2,
        };
      }

      // Purchase KPI query
      if (/SELECT[\s\S]*purchase_val[\s\S]*FROM recharge_orders/i.test(s)) {
        return {
          rows: [
            {
              total_count: 5,
              success_count: 4,
              purchase_val: '250000', // ₹2,500.00
              cost_val: '240000',     // ₹2,400.00
              margin_val: '10000',    // ₹100.00 (4%)
            },
          ],
          rowCount: 1,
        };
      }

      // Seller sale KPI query
      if (/SELECT[\s\S]*sale_val[\s\S]*FROM recharge_orders/i.test(s)) {
        return {
          rows: [
            {
              total_count: 8,
              success_count: 7,
              sale_val: '400000',   // ₹4,000.00
              cost_val: '380000',
              margin_val: '20000',  // ₹200.00 (5%)
            },
          ],
          rowCount: 1,
        };
      }

      // Redeem KPI query
      if (/SELECT[\s\S]*redeem_cnt[\s\S]*FROM payout_requests/i.test(s)) {
        return {
          rows: [{ redeem_cnt: 1, redeem_val: '50000' }], // ₹500.00
          rowCount: 1,
        };
      }

      // Ledger summary KPI query
      if (/SELECT.*purchase_debit.*redeem_debit.*total_used.*FROM wallet_entries/i.test(s)) {
        return {
          rows: [
            {
              purchase_debit: '250000',
              redeem_debit: '50000',
              total_used: '300000',
              total_credits: '200000',
            },
          ],
          rowCount: 1,
        };
      }

      if (/SELECT.*total_sales.*FROM recharge_orders/i.test(s)) {
        return {
          rows: [{ total_sales: '400000' }],
          rowCount: 1,
        };
      }

      // Ledger table query
      if (/WITH running AS/i.test(s)) {
        return {
          rows: [
            {
              id: 'txn-1',
              wallet_id: 'w-1',
              user_id: 'u-1',
              amount_minor: '50000',
              entry_type: 'debit',
              reference_type: 'recharge_order',
              idempotency_key: 'TXN12345678901234',
              description: 'Jio ₹500 Recharge for 9876543210',
              created_at: new Date().toISOString(),
              user_name: 'Buyer One',
              user_username: 'buyer1',
              user_running_balance_minor: '450000',
              old_balance_minor: '500000',
            },
            {
              id: 'txn-2',
              wallet_id: 'w-1',
              user_id: 'u-1',
              amount_minor: '200000',
              entry_type: 'credit',
              reference_type: 'fund_request',
              idempotency_key: 'TXN98765432109876',
              description: 'Wallet Topup via Bank Transfer',
              created_at: new Date().toISOString(),
              user_name: 'Buyer One',
              user_username: 'buyer1',
              user_running_balance_minor: '650000',
              old_balance_minor: '450000',
            },
          ],
          rowCount: 2,
        };
      }

      return { rows: [], rowCount: 0 };
    },
  };
}

test('Feature: Admin Menu includes new Accounts menu with Payment Report, Ledger, and Admin Profit items', () => {
  const accountsGroup = ADMIN_PANEL_MENU.find((g) => g.label === 'Accounts');
  assert.ok(accountsGroup, 'Accounts menu group should exist');
  assert.equal(accountsGroup.icon, 'fa fa-book', 'Accounts menu item has fa-book icon');

  const paymentReport = accountsGroup.items.find((i) => i.path === '/admin/accounts/payment-report');
  const ledger = accountsGroup.items.find((i) => i.path === '/admin/accounts/ledger');
  const sellerDaybook = accountsGroup.items.find((i) => i.path === '/admin/reports/seller-daybook');
  const sellerLedger = accountsGroup.items.find((i) => i.path === '/admin/reports/seller-ledger');
  const adminProfit = accountsGroup.items.find((i) => i.path === '/admin/accounts/admin-profit');

  assert.ok(paymentReport, 'Payment Report menu item should exist under Accounts');
  assert.ok(ledger, 'Ledger menu item should exist under Accounts');
  assert.equal(sellerDaybook, undefined, 'Seller Daybook menu item should be removed');
  assert.equal(sellerLedger, undefined, 'Seller Ledger menu item should be removed');
  assert.ok(adminProfit, 'Admin Profit menu item should exist under Accounts');

  const renderedList = renderAdminMenuList('/admin/accounts/ledger');
  assert.match(renderedList, /Accounts/);
  assert.match(renderedList, /href="\/admin\/accounts\/payment-report"/);
  assert.match(renderedList, /href="\/admin\/accounts\/ledger"/);
  assert.ok(!renderedList.includes('/admin/reports/seller-daybook'));
  assert.ok(!renderedList.includes('/admin/reports/seller-ledger'));
  assert.match(renderedList, /href="\/admin\/accounts\/admin-profit"/);
});

test('Feature: Buyer Daybook Page - Top summary metrics & operator breakdown table', async () => {
  const db = createMockDb();
  const page = createAdminBuyerDaybookPage({
    db,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => new Error(`${c}: ${m}`),
  });

  let capturedHtml = '';
  const res = {
    writeHead() {},
    end(html) { capturedHtml = html; },
  };

  const params = new URLSearchParams('fromDate=2026-11-03&toDate=2026-11-03&userId=all');
  await page.sendAdminBuyerDaybookPage({ role: 'admin', username: 'admin' }, res, params);

  // 1. Title and header
  assert.match(capturedHtml, /Buyer Daybook/i);
  assert.match(capturedHtml, /Opening Balance/i);
  assert.match(capturedHtml, /Purchase Balance/i);
  assert.ok(!/Redeem Balance/i.test(capturedHtml));
  assert.match(capturedHtml, /Buyer Margin \(Get Margin\)/i);
  assert.match(capturedHtml, /Closing Balance/i);

  // 2. Values in summary cards
  assert.match(capturedHtml, /₹5,000\.00/); // Opening balance
  assert.match(capturedHtml, /₹2,500\.00/); // Purchase balance
  assert.match(capturedHtml, /₹100\.00/);   // Margin in Rs
  assert.match(capturedHtml, /4\.00%/);     // Margin %

  // 3. Operator table
  assert.match(capturedHtml, /Operator-Wise Purchase Summary/i);
  assert.match(capturedHtml, /Jio Prepaid/);
  assert.match(capturedHtml, /Airtel Prepaid/);
  assert.match(capturedHtml, /Grand Total:/);
});

test('Feature: Buyer Ledger Page - Top summary metrics & detailed transaction table', async () => {
  const db = createMockDb();
  const page = createAdminBuyerLedgerPage({
    db,
    formatMinorUnits: (v) => (Number(v) / 100).toFixed(2),
    sendJson: () => {},
    httpError: (m, c) => new Error(`${c}: ${m}`),
  });

  let capturedHtml = '';
  const res = {
    writeHead() {},
    end(html) { capturedHtml = html; },
  };

  const params = new URLSearchParams('fromDate=2026-11-03&toDate=2026-11-03&userId=all');
  await page.sendAdminBuyerLedgerPage({ role: 'admin', username: 'admin' }, res, params);

  // 1. Title and summary
  assert.match(capturedHtml, /Buyer Ledger/i);
  assert.match(capturedHtml, /Opening Balance/i);
  assert.match(capturedHtml, /Purchase \(Buy\)/i);
  assert.ok(!/Redeem \(Payout\)/i.test(capturedHtml));
  assert.match(capturedHtml, /Total Used Balance/i);
  assert.match(capturedHtml, /Closing Balance/i);

  // 2. Full transaction ledger table
  assert.match(capturedHtml, /Transaction Statement &amp; Ledger Table/i);
  assert.match(capturedHtml, /TXN1234567890/);
  assert.match(capturedHtml, /Buy Recharge/);
  assert.match(capturedHtml, /Topup Deposit/);
  assert.match(capturedHtml, /Buyer One/);
});

test('Feature: Admin and User menus render complete structure with bold typography and icons', async () => {
  const { renderAdminMenuList, renderAdminNavigation, ADMIN_PANEL_MENU } = require('../config/admin-panel-menu');
  const { renderUserMenuList, renderUserNavigation, getUserPanelMenu } = require('../config/user-panel-menu');
  const { addPanelChrome } = require('../lib/panel-chrome');

  // 1. Admin Menu checks (all 11 groups)
  assert.deepStrictEqual(
    ADMIN_PANEL_MENU.map((m) => m.label),
    ['Dashboard', 'Reports', 'Routings', 'Users', 'Payments', 'Accounts', 'Credit', 'APIS', 'Operator', 'Extra', 'Settings'],
  );

  const adminMenuHtml = renderAdminMenuList('/admin/reports/recharge-report');
  assert.match(adminMenuHtml, /fa fa-tachometer.*Dashboard/i, 'Admin Dashboard has icon');
  assert.match(adminMenuHtml, /fa fa-bar-chart.*Reports/i, 'Admin Reports has icon');
  assert.match(adminMenuHtml, /fa fa-random.*Routings/i, 'Admin Routings has icon');
  assert.match(adminMenuHtml, /fa fa-users.*Users/i, 'Admin Users has icon');
  assert.match(adminMenuHtml, /fa fa-credit-card.*Payments/i, 'Admin Payments has icon');
  assert.match(adminMenuHtml, /fa fa-book.*Accounts/i, 'Admin Accounts has icon');
  assert.match(adminMenuHtml, /fa fa-university.*Credit/i, 'Admin Credit has icon');
  assert.match(adminMenuHtml, /fa fa-plug.*APIS/i, 'Admin APIS has icon');
  assert.match(adminMenuHtml, /fa fa-mobile.*Operator/i, 'Admin Operator has icon');
  assert.match(adminMenuHtml, /fa fa-sliders.*Extra/i, 'Admin Extra has icon');
  assert.match(adminMenuHtml, /fa fa-cogs.*Settings/i, 'Admin Settings has icon');
  assert.match(adminMenuHtml, /font-weight:700/i, 'Admin menu links have font-weight:700');

  const adminNavHtml = renderAdminNavigation('/admin/');
  assert.match(adminNavHtml, /\.horizontalMenu-list > li > a/i, 'Admin Navigation includes bold styles');

  // 2. User Menu checks (all 5 groups, no Payments or Seller)
  const userMenu = getUserPanelMenu('single');
  assert.deepStrictEqual(
    userMenu.map((m) => m.label),
    ['Dashboard', 'Reports', 'Accounts', 'Khata', 'Extra'],
  );

  const userMenuHtml = renderUserMenuList('single', '/dashboard');
  assert.match(userMenuHtml, /fa fa-tachometer.*Dashboard/i, 'User Dashboard has icon');
  assert.match(userMenuHtml, /fa fa-bar-chart.*Reports/i, 'User Reports has icon');
  assert.match(userMenuHtml, /fa fa-book.*Accounts/i, 'User Accounts has icon');
  assert.doesNotMatch(userMenuHtml, />Payments</i, 'User Payments menu is removed');
  assert.match(userMenuHtml, /fa fa-file-text-o.*Khata/i, 'User Khata has icon');
  assert.match(userMenuHtml, /fa fa-cogs.*Extra/i, 'User Extra has icon');
  assert.doesNotMatch(userMenuHtml, /fa-shopping-bag.*Seller/i, 'User Seller menu is removed');
  assert.match(userMenuHtml, /font-weight:700/i, 'User menu links have font-weight:700');

  const userNavHtml = renderUserNavigation('single', '/dashboard');
  assert.match(userNavHtml, /\.horizontalMenu-list > li > a/i, 'User Navigation includes bold styles');

  // 3. Panel Chrome injection checks (no Exchange text or logo)
  const sampleAdminHtml = '<html><head></head><body><div class="page-main"><nav class="horizontalMenu"></nav></div></body></html>';
  const injectedAdminHtml = await addPanelChrome(sampleAdminHtml, { role: 'admin' });
  assert.ok(!injectedAdminHtml.includes('>Exchange<'), 'Top strip must not render Exchange text');
  assert.ok(!injectedAdminHtml.includes('exchange-brand-img'), 'Top strip must not render Exchange logo');
  assert.match(injectedAdminHtml, /font-weight:\s*700\s*!important/i, 'addPanelChrome injects font-weight bold styles');

  // Verify submenus render bold links
  assert.match(adminMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>Recharge Report<\/a>/i);
  assert.match(adminMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>General Routing<\/a>/i);
  assert.match(adminMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>Manage Bank Detail<\/a>/i);
  assert.match(adminMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>General Setting<\/a>/i);

  assert.match(userMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>Fund Request<\/a>/i);
  assert.match(userMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>My Margin<\/a>/i);
  assert.doesNotMatch(userMenuHtml, /Sales Margin/i);
  assert.match(userMenuHtml, /<a class="font-weight-bold[^"]*" style="font-weight:700"[^>]*>API Configurations<\/a>/i);
});
