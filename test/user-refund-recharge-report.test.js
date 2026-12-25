'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserRefundRechargeReportPage = require('../pages/user-refund-recharge-report');

describe('User Refund Recharge Report UI', () => {
  it('renders refund-only compact report with no API or User/Client filters and no API column', async () => {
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

    await createUserRefundRechargeReportPage({
      db,
      decryptMobile: (value) => String(value || ''),
      formatMinorUnits: (minor) => (Number(minor || 0) / 100).toFixed(2),
    }).sendUserRefundRechargeReportPage(
      { id: 'user-1', name: 'Prince Goyal', username: '+918840457632' },
      response,
      new URLSearchParams(),
    );

    assert.match(html, /Refund Report/);
    assert.match(html, /value="Refunded" readonly/);
    assert.match(html, /No refunded recharge transactions found/);
    assert.ok(!/name="apiName"/.test(html), 'API filter must not render');
    assert.ok(!/name="userId"/.test(html), 'User filter must not render');
    assert.ok(!/name="userSearch"/.test(html), 'User / Client filter must not render');
    assert.ok(!/<th>API<\/th>/.test(html), 'API table column must not render');
  });
});
