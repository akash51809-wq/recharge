'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserRechargeReportPage = require('../pages/user-recharge-report');

describe('User Recharge Report UI', () => {
  it('renders admin-style report UI without API or User/Client filters and API table column', async () => {
    let html = '';
    const response = {
      writeHead(status, headers) {
        assert.equal(status, 200);
        assert.match(headers['content-type'], /text\/html/);
      },
      end(body) {
        html = body;
      },
    };

    await createUserRechargeReportPage().sendUserRechargeReportPage(
      { id: 'user-1', name: 'Prince Goyal', username: '+918840457632' },
      response,
    );

    assert.match(html, /Recharge Report/);
    assert.match(html, /List of Transactions/);
    assert.match(html, /Number \/ Ref No \/ Operator ID \/ Client ID/);
    assert.ok(!/name="apiName"/.test(html), 'API filter must not render in user report');
    assert.ok(!/name="userSearch"/.test(html), 'User / Client filter must not render in user report');
    assert.ok(!/<th>API<\/th>/.test(html), 'API table column must not render in user report');
  });
});
