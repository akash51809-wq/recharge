'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserPendingRechargeReportPage = require('../pages/user-pending-recharge-report');

describe('User Pending Recharge Report UI', () => {
  it('renders compact pending-report UI without API/User filters or API table column', async () => {
    let html = '';
    const db = {
      query: async (sql) => {
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel' }] };
        }
        return { rows: [] };
      },
    };
    const response = {
      writeHead(status, headers) {
        assert.equal(status, 200);
        assert.match(headers['content-type'], /text\/html/);
      },
      end(body) { html = body; },
    };

    await createUserPendingRechargeReportPage({
      db,
      decryptMobile: (value) => String(value || ''),
      formatMinorUnits: (minor) => (Number(minor || 0) / 100).toFixed(2),
    }).sendUserPendingRechargeReportPage(
      { id: 'user-1', name: 'Prince Goyal', username: '+918840457632' },
      response,
      new URLSearchParams('status=pending'),
    );

    assert.match(html, /Pending Recharge Report/);
    assert.match(html, /Keep Same Recharge/);
    assert.match(html, /Stop Auto Refresh/);
    assert.match(html, /title="Search"/);
    assert.ok(!/name="apiName"/.test(html), 'API filter must not render');
    assert.ok(!/name="userSearch"/.test(html), 'User / Client filter must not render');
    assert.ok(!/<th>API<\/th>/.test(html), 'API table column must not render');
  });
});
