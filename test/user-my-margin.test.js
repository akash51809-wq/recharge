'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createUserMyMarginPage = require('../pages/user-my-margin');

describe('User My Margin Report UI', () => {
  it('renders service/operator/circle filters and reference table columns', async () => {
    let html = '';
    const db = {
      query: async (sql) => {
        if (sql.includes('DISTINCT circle_name')) {
          return { rows: [{ circle_name: 'Mumbai' }, { circle_name: 'Delhi' }] };
        }
        if (sql.includes('FROM operator_definitions')) {
          return { rows: [{ id: 'op-1', operator_name: 'Airtel', service_type: 'Mobile' }, { id: 'op-2', operator_name: 'Airtel DTH', service_type: 'DTH' }] };
        }
        if (sql.includes('FROM buyer_margin_settings')) {
          return { rows: [{ id: 'm-1', operator_id: 'op-1', operator_name: 'Airtel', service_type: 'Mobile', circle_name: 'Mumbai', commission_percent: '1.4', required_min_roffer_minor: '0' }] };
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

    await createUserMyMarginPage({
      db,
      formatMinorUnits: (minor) => (Number(minor || 0) / 100).toFixed(2),
    }).sendUserMyMarginPage(
      { id: 'user-1', name: 'Prince Goyal', username: '+918840457632' },
      response,
      new URLSearchParams('service=Mobile'),
    );

    assert.match(html, /My Margin Filters/);
    assert.match(html, /name="service"/);
    assert.match(html, /name="operatorId"/);
    assert.match(html, /name="circle"/);
    assert.match(html, /Sr No/);
    assert.match(html, /Operator Name/);
    assert.match(html, /Service Type/);
    assert.match(html, /Margin/);
    assert.match(html, /Surcharge/);
  });
});
