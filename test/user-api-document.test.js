'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserApiDocumentPage = require('../pages/user-api-document');

describe('User API document page', () => {
  it('renders the supplied API sections, parameter names and operator codes', async () => {
    let html = '';
    const db = {
      query: async (sql) => {
        if (sql.includes('user_sessions')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM wallets')) return { rows: [{ balance_minor: 12345 }], rowCount: 1 };
        if (sql.includes('SELECT name, username FROM users')) return { rows: [{ name: 'API User', username: '+911234567890' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    };
    const response = {
      writeHead: (status, headers) => {
        assert.equal(status, 200);
        assert.match(headers['content-type'], /text\/html/);
      },
      end: (body) => { html = body; },
    };

    await createUserApiDocumentPage({ db }).sendUserApiDocumentPage(
      { id: 'user-id', role: 'user' },
      response,
    );

    for (const section of ['Recharge API', 'Recharge Callback URL', 'Status Check API', 'Balance API', 'Complain / Dispute API', 'Operator Codes']) {
      assert.ok(html.includes(section), `missing ${section} section`);
    }
    for (const parameter of ['username', 'api_token', 'number', 'amount', 'operator', 'ref_id', 'recharge_date', 'txn_id', 'txnId', 'refId', 'operatorId', 'operatorCode', 'balance', 'complain_id']) {
      assert.ok(html.includes(parameter), `missing ${parameter} parameter`);
    }
    for (const endpoint of ['/webservices/api/recharge?', '/webservices/api/statusByRefId?', '/webservices/api/balance?', '/webservices/api/complain?']) {
      assert.ok(html.includes(endpoint), `missing ${endpoint} endpoint`);
    }
    for (const operatorCode of ['ATDTH', 'DISHTV', 'SUNDTH', 'TATASKY', 'VDDTH']) {
      assert.ok(html.includes(operatorCode), `missing operator code ${operatorCode}`);
    }
    assert.ok(html.includes('API User Panel') || html.includes('User Navigation'));
    assert.ok(html.includes('/api/buyer/credentials'));
  });
});