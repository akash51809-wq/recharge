'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserComplaintReportPage = require('../pages/user-complaint-report');

describe('User Complain Report UI', () => {
  it('renders recharge-style complaint report filters and read-only table', async () => {
    let html = '';
    const db = {
      query: async (sql) => {
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel', service_type: 'Mobile' }] };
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

    await createUserComplaintReportPage({
      db,
      formatMinorUnits: (minor) => (Number(minor || 0) / 100).toFixed(2),
      decryptMobile: (value) => String(value || ''),
    }).sendUserComplaintReportPage(
      { id: 'user-1', name: 'Prince Goyal', username: '+918840457632' },
      response,
      new URLSearchParams('status=pending'),
    );

    assert.match(html, /Complaint Report Filters/);
    assert.match(html, /name="fromDate"/);
    assert.match(html, /name="toDate"/);
    assert.match(html, /name="operatorId"/);
    assert.match(html, /name="status"/);
    assert.match(html, />Search</);
    assert.match(html, />Download</);
    assert.match(html, /Pending Complaints/);
    assert.match(html, /Accepted \/ Refunded/);
    assert.match(html, /Rejected/);
    assert.ok(!/<th[^>]*>Actions<\/th>/.test(html), 'Action column must not render');
  });
});
