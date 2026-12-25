'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserDashboardPage = require('../pages/user-dashboard');
const { clearPolicyCache } = require('../lib/wallet-helper');

describe('User Dashboard Component Tests', () => {
  it('renders top banner, running news ticker bar, unified prepaid wallet, Buyer KPI cards, and operator purchase summary', async () => {
    clearPolicyCache();
    const mockDb = {
      query: async (sql) => {
        if (sql.includes('FROM website_settings')) {
          return {
            rows: [{
              news_ticker: 'Breaking: Super fast recharge server live 24x7!',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM wallets')) {
          return {
            rows: [{
              id: 'w-1',
              balance_minor: 125000n,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('ORDER BY r.created_at DESC')) {
          return {
            rows: [{
              id: 'rec-1',
              mobile_number: '9876543210',
              operator_name: 'Jio',
              circle_name: 'Delhi',
              amount_minor: 23900n,
              status: 'successful',
              provider_reference: 'PR123',
              idempotency_key: 'IDEM1',
              created_at: new Date().toISOString(),
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM wallet_fund_requests')) {
          return {
            rows: [{ total_count: 2, total_val: 50000n, approved_count: 2, approved_val: 50000n }],
            rowCount: 1,
          };
        }
        if (sql.includes('GROUP BY') && sql.includes('user_id = $1')) {
          return {
            rows: [
              { op_name: 'Jio', txn_count: 3, amount_minor: 75000n, margin_minor: 2250n },
              { op_name: 'Vodafone', txn_count: 1, amount_minor: 25000n, margin_minor: 750n },
            ],
            rowCount: 2,
          };
        }
        if (sql.includes('user_id = $1') && sql.includes('created_at AT TIME ZONE')) {
          return {
            rows: [{ total_count: 5, total_val: 125000n, success_count: 4, success_val: 100000n }],
            rowCount: 1,
          };
        }
        if (sql.includes('user_id = $1') && sql.includes('dispute_status IN')) {
          return {
            rows: [{ count: 1, val: 29900n }],
            rowCount: 1,
          };
        }
        if (sql.includes('user_id = $1') && sql.includes("status IN ('pending', 'processing')")) {
          return {
            rows: [{ count: 3, val: 65000n }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const { sendUserDashboard } = createUserDashboardPage({ db: mockDb, adminUiRoot: '' });

    let writtenStatus = 0;
    let writtenHeaders = {};
    let writtenBody = '';

    const mockResponse = {
      writeHead: (status, headers) => {
        writtenStatus = status;
        writtenHeaders = headers;
      },
      end: (content) => {
        writtenBody = content;
      },
    };

    const testUser = {
      id: 'u-1',
      username: 'demouser',
      name: 'Demo User',
      role: 'user',
    };

    await sendUserDashboard(testUser, mockResponse);

    assert.strictEqual(writtenStatus, 200);
    assert.match(writtenHeaders['content-type'], /text\/html/);

    // 0. Top horizontal banner image & compact live news in welcome row
    assert.match(writtenBody, /class="user-dashboard-banner-container"/);
    assert.match(writtenBody, /src="\/api\/dashboard-banner"/);
    assert.match(writtenBody, /class="compact-welcome-row/);
    assert.match(writtenBody, /compact-live-news/);
    assert.match(writtenBody, /Live News/i);
    assert.match(writtenBody, /Breaking: Super fast recharge server live 24x7!/);

    // 1. Unified balance shown in the compact welcome/balance row
    assert.match(writtenBody, /Balance: ₹1250\.00/i);
    assert.match(writtenBody, /₹1250\.00/);
    assert.ok(!/Seller Wallet/i.test(writtenBody));
    assert.ok(!/Lean Balance/i.test(writtenBody));

    // 2. Buyer KPI cards
    assert.match(writtenBody, /Today Purchase/i);
    assert.match(writtenBody, /4 Orders/);
    assert.match(writtenBody, /₹1000\.00/);
    assert.match(writtenBody, /Today Purchase Dispute/i);
    assert.match(writtenBody, /1 Disputes/);
    assert.match(writtenBody, /₹299\.00/);
    assert.match(writtenBody, /Pending Purchase/i);
    assert.match(writtenBody, /3 Pending/);
    assert.match(writtenBody, /₹650\.00/);
    assert.match(writtenBody, /Today Topup/i);
    assert.match(writtenBody, /2 Approved/);
    assert.match(writtenBody, /₹500\.00/);
    assert.ok(!/Today Redeem/i.test(writtenBody));
    assert.ok(!/Today Sales/i.test(writtenBody));

    // 3. Operator Purchase Summary Table
    assert.match(writtenBody, /Today Purchase Summary \(Operator Wise\)/i);
    assert.match(writtenBody, /Vodafone/);
    assert.match(writtenBody, /₹750\.00/);
    assert.match(writtenBody, /₹250\.00/);
    assert.ok(!/Today Sales Summary/i.test(writtenBody));
  });
});
