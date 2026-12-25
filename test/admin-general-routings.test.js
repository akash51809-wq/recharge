'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createAdminGeneralRoutingsPage = require('../pages/admin-general-routings');
const {
  parseAndValidateAmountsSpec,
  doesAmountMatchSpec,
  buildExecutionSequenceFromRule,
} = createAdminGeneralRoutingsPage;

test('General Routing - Amounts Parsing & Matching Rules (Blank, Single, Range, Multi-Range)', () => {
  assert.strictEqual(parseAndValidateAmountsSpec(''), '');
  assert.strictEqual(parseAndValidateAmountsSpec('199'), '199');
  assert.strictEqual(parseAndValidateAmountsSpec('1 - 50'), '1-50');
  assert.strictEqual(parseAndValidateAmountsSpec('10,20,50'), '10, 20, 50');
  assert.strictEqual(parseAndValidateAmountsSpec('1-50, 100-150'), '1-50, 100-150');

  assert.throws(() => parseAndValidateAmountsSpec('100-50'), /Max must be >= Min/);
  assert.throws(() => parseAndValidateAmountsSpec('abc'), /Invalid amount format/);

  assert.strictEqual(doesAmountMatchSpec(349, ''), true, 'Blank matches any amount');
  assert.strictEqual(doesAmountMatchSpec(199, '199'), true);
  assert.strictEqual(doesAmountMatchSpec(200, '199'), false);
  assert.strictEqual(doesAmountMatchSpec(25, '1-50, 100-150'), true);
  assert.strictEqual(doesAmountMatchSpec(75, '1-50, 100-150'), false);
  assert.strictEqual(doesAmountMatchSpec(125, '1-50, 100-150'), true);
});

test('General Routing - Failover vs 1-by-1 Round-Robin Execution Sequences', () => {
  const failRule = {
    routing_type: 'fail',
    primary_api_ids: ['api-1', 'api-2', 'api-3'],
    rehit_api_id: 'api-rehit',
  };
  assert.deepStrictEqual(
    buildExecutionSequenceFromRule(failRule, 0),
    ['api-1', 'api-2', 'api-3', 'api-rehit'],
    'Failover tries Primary 1 -> Primary 2 -> Primary 3 -> Rehit API',
  );

  const rotateRule = {
    routing_type: 'one_by_one',
    primary_api_ids: ['api-1', 'api-2', 'api-3'],
    rehit_api_id: 'api-rehit',
  };
  assert.deepStrictEqual(buildExecutionSequenceFromRule(rotateRule, 0), ['api-1', 'api-rehit']);
  assert.deepStrictEqual(buildExecutionSequenceFromRule(rotateRule, 1), ['api-2', 'api-rehit']);
  assert.deepStrictEqual(buildExecutionSequenceFromRule(rotateRule, 2), ['api-3', 'api-rehit']);
  assert.deepStrictEqual(buildExecutionSequenceFromRule(rotateRule, 3), ['api-1', 'api-rehit']);
});

test('Admin General Routings Page - UI Structure, Removed Legacy Boxes & DB Save Flow', async () => {
  const inserted = [];
  const u1 = '11111111-1111-4111-8111-111111111111';
  const o1 = '22222222-2222-4222-8222-222222222222';
  const a1 = '33333333-3333-4333-8333-333333333333';
  const a2 = '44444444-4444-4444-8444-444444444444';
  const r1 = '55555555-5555-4555-8555-555555555555';

  const mockDb = {
    query: async (sql, params) => {
      if (sql.includes('FROM users WHERE role')) {
        return { rowCount: 1, rows: [{ id: u1, username: '133', name: 'PDRS', business_name: 'PDRS API', user_type: 'API' }] };
      }
      if (sql.includes('FROM operator_definitions')) {
        return { rowCount: 1, rows: [{ id: o1, operator_name: 'Airtel', operator_code: 'AT', service_type: 'Mobile Recharge' }] };
      }
      if (sql.includes('FROM admin_api_connections')) {
        return { rowCount: 2, rows: [{ id: a1, name: 'Robotic Exchange', is_active: true }, { id: a2, name: 'Roundpay', is_active: true }] };
      }
      if (sql.includes('FROM admin_general_routings')) {
        return {
          rowCount: 1,
          rows: [{
            id: r1,
            user_ids: [u1],
            operator_ids: [o1],
            circles: ['Delhi'],
            amounts_spec: '1-50, 100-150',
            routing_type: 'one_by_one',
            primary_api_ids: [a1, a2],
            rehit_api_id: a2,
            status: 'active',
            created_at: new Date().toISOString(),
          }],
        };
      }
      if (sql.includes('INSERT INTO admin_general_routings')) {
        inserted.push(params);
        return { rowCount: 1, rows: [{ id: r1 }] };
      }
      if (sql.includes('UPDATE admin_general_routings SET status')) {
        return { rowCount: 1, rows: [{ id: r1, status: params[1] }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  let lastJson = null;
  const page = createAdminGeneralRoutingsPage({
    db: mockDb,
    sendJson: (_res, code, body) => { lastJson = { code, body }; },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let html = '';
  await page.sendAdminGeneralRoutingsPage(
    { id: 'adm-1', username: 'admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { html = String(c); } },
    new URLSearchParams(''),
  );

  assert.ok(html.includes('id="dashSidebar"'), 'Uses Dashboard compact left sidebar');
  assert.ok(html.includes('Add Routing'), 'Includes + Add Routing button');
  assert.ok(html.includes('id="msUsers"') && html.includes('id="msOperators"') && html.includes('id="msCircles"'), 'Has multi-select boxes');
  assert.ok(html.includes('>Pending<') && html.includes('>1 by 1<'), 'Has Pending and 1 by 1 Routing Type options');
  assert.ok(html.includes('Primary API 1') && html.includes('Primary API 6') && html.includes('id="rtPriLim1"') && html.includes('id="rtPriLim6"'), 'Has Primary 1..6 and Pending Limit inputs');
  assert.ok(html.includes('Rehit API') && html.includes('After Pending API'), 'Has Rehit API and After Pending API dropdowns');
  assert.ok(html.includes('Instant Fail') && html.includes('Manual'), 'Has Instant Fail and Manual in API options');
  assert.ok(!html.includes('Tick to apply for selected user only'), 'Removes selected-user-only checkbox');
  assert.ok(!html.includes('No Priority'), 'Removes Priority table/dropdown');
  assert.ok(!html.includes('Primary Rehit'), 'Removes Primary Rehit dropdown');
  assert.ok(html.includes('1-50, 100-150') && html.includes('Robotic Exchange') && html.includes('Roundpay'), 'Displays saved routing row in table');

  await page.handleSaveGeneralRouting({}, {}, {
    userIds: [],
    operatorIds: [o1],
    circles: [],
    amountsSpec: '10,20,50',
    routingType: 'one_by_one',
    primarySlots: [
      { apiId: a1, pendingLimit: 5 },
      { apiId: a2, pendingLimit: null },
    ],
    rehitApiId: a2,
    afterPendingApiId: createAdminGeneralRoutingsPage.SPECIAL_API_MANUAL,
  }, { id: 'adm-1' });

  assert.strictEqual(lastJson.code, 201);
  assert.strictEqual(inserted.length, 1);
  assert.strictEqual(inserted[0][3], '10, 20, 50');
  assert.strictEqual(inserted[0][4], 'one_by_one');
  assert.strictEqual(JSON.parse(inserted[0][6])[0].pendingLimit, 5);
  assert.strictEqual(inserted[0][9], '__MANUAL__');
});

test('General Routing - Pending Limit skipping & After Pending API fallback in Pending and 1-by-1 modes', () => {
  const pendingMap = new Map([
    ['api-1', 5], // Full (limit 5)
    ['api-2', 2], // Not full (limit 5)
    ['api-3', 0], // Unlimited
  ]);

  const ruleOneByOne = {
    routing_type: 'one_by_one',
    primary_api_configs: [
      { apiId: 'api-1', pendingLimit: 5 },
      { apiId: 'api-2', pendingLimit: 5 },
      { apiId: 'api-3', pendingLimit: null },
    ],
    rehit_api_target: 'api-rehit',
    after_pending_api_target: '__MANUAL__',
  };

  // Since api-1 is full (5 >= 5), rotation ignores api-1 and alternates between api-2 & api-3!
  const plan0 = createAdminGeneralRoutingsPage.buildExecutionPlanFromRule(ruleOneByOne, 0, pendingMap);
  assert.deepStrictEqual(plan0.sequence, ['api-2', 'api-rehit']);
  assert.strictEqual(plan0.allPrimariesFull, false);

  const plan1 = createAdminGeneralRoutingsPage.buildExecutionPlanFromRule(ruleOneByOne, 1, pendingMap);
  assert.deepStrictEqual(plan1.sequence, ['api-3', 'api-rehit']);

  // Once api-1 pending clears (< 5), api-1 automatically re-enters 1-by-1 rotation!
  pendingMap.set('api-1', 1);
  const planCleared = createAdminGeneralRoutingsPage.buildExecutionPlanFromRule(ruleOneByOne, 0, pendingMap);
  assert.deepStrictEqual(planCleared.sequence, ['api-1', 'api-rehit']);

  // When ALL Primary APIs hit their pending limit -> routes to After Pending API!
  const allFullMap = new Map([['api-1', 5], ['api-2', 5]]);
  const allLimitedRule = {
    routing_type: 'pending',
    primary_api_configs: [
      { apiId: 'api-1', pendingLimit: 5 },
      { apiId: 'api-2', pendingLimit: 5 },
    ],
    rehit_api_target: 'api-rehit',
    after_pending_api_target: '__MANUAL__',
  };
  const fullPlan = createAdminGeneralRoutingsPage.buildExecutionPlanFromRule(allLimitedRule, 0, allFullMap);
  assert.strictEqual(fullPlan.allPrimariesFull, true);
  assert.deepStrictEqual(fullPlan.sequence, ['__MANUAL__']);
});
