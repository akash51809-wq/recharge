'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const {
  extractTextFromDocumentBuffer,
  parseApiDocumentationText,
  matchDocumentAgainstTemplates,
} = require('../lib/api-doc-parser');
const createAdminApiAddPage = require('../pages/admin-api-add');
const { DEFAULT_DEVELOPER_APIS, applyTemplateCredentials } = require('../lib/developer-api-presets');

function buildMinimalDocxBuffer(xmlBody) {
  const fileName = Buffer.from('word/document.xml', 'utf8');
  const rawXml = Buffer.from(`<w:document><w:body><w:p>${xmlBody}</w:p></w:body></w:document>`, 'utf8');
  const compressed = zlib.deflateRawSync(rawXml);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(rawXml.length, 22);
  header.writeUInt16LE(fileName.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, fileName, compressed]);
}

function buildMinimalPdfBuffer(textOperators) {
  const streamData = zlib.deflateSync(Buffer.from(textOperators, 'utf8'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
    streamData,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
}

test('API Doc Parser - Reads TXT, DOCX, PDF, Matches Templates & Detects Dynamic Fields', () => {
  const txtDoc = `
    Balance API: https://api.myvendor.in/v1/balance?uid=101&token=SECRET123
    Recharge API: https://api.myvendor.in/v1/recharge?uid=101&token=SECRET123&mobile=[MOBILE]&amount=[AMOUNT]&op=[OPCODE]&refid=[TXNID]
    Status Check: https://api.myvendor.in/v1/status?uid=101&refid=[TXNID]
    Complaint URL: https://api.myvendor.in/v1/dispute?uid=101&refid=[TXNID]
    Sample Response: {"status":"SUCCESS","balance":"14250.50","txnid":"TXN9988","opid":"OP5544"}
  `;
  const txtExtracted = extractTextFromDocumentBuffer(Buffer.from(txtDoc, 'utf8'), 'vendor-api.txt', 'text/plain');
  const parsedTxt = parseApiDocumentationText(txtExtracted, 'vendor-api.txt');
  assert.strictEqual(parsedTxt.extractedUrlsCount, 4);
  assert.strictEqual(parsedTxt.balance.url, 'https://api.myvendor.in/v1/balance');
  assert.strictEqual(parsedTxt.recharge.url, 'https://api.myvendor.in/v1/recharge');
  assert.strictEqual(parsedTxt.statusCheck.url, 'https://api.myvendor.in/v1/status');
  assert.strictEqual(parsedTxt.dispute.url, 'https://api.myvendor.in/v1/dispute');

  // Dynamic required fields for strictly new document (baseUrl + uid + token)
  const keys = parsedTxt.requiredFields.map((f) => f.key);
  assert.ok(keys.includes('baseUrl') && keys.includes('uid') && keys.includes('token'), 'Detects domain, uid, and token fields');
  assert.strictEqual(matchDocumentAgainstTemplates(txtExtracted, parsedTxt, DEFAULT_DEVELOPER_APIS), null, 'Does not false-match brand new provider');

  // Known preconfigured template document must match Robotic Exchange
  const roboDoc = 'Balance: https://api.roboticexchange.in/Robotics/webservice/GetWalletBalance?Apimember_id=123&Api_password=xyz';
  const parsedRobo = parseApiDocumentationText(roboDoc, 'robo.txt');
  const roboMatch = matchDocumentAgainstTemplates(roboDoc, parsedRobo, DEFAULT_DEVELOPER_APIS);
  assert.ok(roboMatch && roboMatch.name === 'Robotic Exchange', 'Detects preconfigured Robotic Exchange template match');

  // DOCX test
  const docxBuf = buildMinimalDocxBuffer('Balance: https://api.wordprovider.com/api/getbal?key=ABC &amp; Recharge: https://api.wordprovider.com/api/txn?num=999');
  const docxText = extractTextFromDocumentBuffer(docxBuf, 'provider.docx');
  const parsedDocx = parseApiDocumentationText(docxText, 'provider.docx');
  assert.strictEqual(parsedDocx.balance.url, 'https://api.wordprovider.com/api/getbal');

  // Compressed PDF test
  const pdfBuf = buildMinimalPdfBuffer('BT (Balance: https://api.pdfprovider.net/wallet/balance?user=demo) Tj (Recharge: https://api.pdfprovider.net/recharge?user=demo) Tj ET');
  const pdfText = extractTextFromDocumentBuffer(pdfBuf, 'manual.pdf', 'application/pdf');
  const parsedPdf = parseApiDocumentationText(pdfText, 'manual.pdf');
  assert.strictEqual(parsedPdf.balance.url, 'https://api.pdfprovider.net/wallet/balance');
});

test('Admin Add API Page - Manual API Name, No Short Name, Per-API Callback URL, Template Match Popup & Callback Webhook', async () => {
  const insertedCalls = [];
  const updatedBalanceCalls = [];
  const updatedOrderCalls = [];

  const mockDb = {
    query: async (sql, params) => {
      if (sql.includes('FROM developer_api_templates')) {
        if (sql.includes('WHERE id = $1')) {
          return { rowCount: 1, rows: [{ ...DEFAULT_DEVELOPER_APIS[0], id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }] };
        }
        return {
          rowCount: DEFAULT_DEVELOPER_APIS.length,
          rows: DEFAULT_DEVELOPER_APIS.map((t, i) => ({ ...t, id: `aaaaaaaa-bbbb-4ccc-8ddd-00000000000${i + 1}` })),
        };
      }
      if (sql.includes('FROM admin_api_connections WHERE lower(callback_slug)')) {
        if (sql.includes('is_active = true')) {
          return {
            rowCount: 1,
            rows: [{ id: '11111111-2222-4333-8444-555566667777', name: 'My Robo One', callback_slug: 'my-robo-one', config: {} }],
          };
        }
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INSERT INTO admin_api_connections')) {
        insertedCalls.push({ sql, params });
        return {
          rowCount: 1,
          rows: [{
            id: '11111111-2222-4333-8444-555566667777',
            name: params[0],
            short_name: params[1],
            callback_slug: params[2],
            callback_url: params[3],
          }],
        };
      }
      if (sql.includes('UPDATE admin_api_connections SET last_balance_value')) {
        updatedBalanceCalls.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('UPDATE recharge_orders')) {
        updatedOrderCalls.push(params);
        return { rowCount: 1, rows: [{ id: 'ord-1' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  let lastJson = null;
  const page = createAdminApiAddPage({
    db: mockDb,
    encryptServiceConfig: (obj) => `enc:${JSON.stringify(obj)}`,
    executeStockApiCall: async () => ({
      status: 200,
      latencyMs: 35,
      rawText: '{"SellerWalletBalance":"9850.00","STATUS":"1"}',
      parsedData: { SellerWalletBalance: '9850.00', STATUS: '1' },
      extractedBalance: '9850.00',
    }),
    assertSafePublicUrl: async (u) => new URL(u),
    applyTemplateCredentials,
    DEFAULT_DEVELOPER_APIS,
    sendJson: (_res, code, body) => { lastJson = { code, body }; },
    httpError: (msg, code) => Object.assign(new Error(msg), { statusCode: code }),
  });

  let html = '';
  await page.sendAdminApiAddPage(
    { id: 'adm-1', username: 'admin', role: 'admin' },
    { writeHead: () => {}, end: (c) => { html = String(c); } },
    '116.202.172.205',
  );

  // Verify UI structure & requirements
  assert.ok(!html.includes('API Short Name'), 'API Short Name field is removed');
  assert.ok(!html.includes('nameInput.value = tpl.name'), 'API Name is NOT auto-filled from template');
  assert.ok(html.includes('id="apiCallbackUrlBox"'), 'Displays separate system-generated Callback URL box');
  assert.ok(html.includes('/CallBack/api/'), 'Uses common /CallBack/api/<api-name> format');
  assert.ok(html.includes('id="docMatchModal"') && html.includes('This API document is match from'), 'Includes preconfigured match popup modal');
  assert.ok(html.includes('id="otherDynamicFieldsBox"'), 'Includes dynamic credential fields container for new API docs');

  // Test Preconfigured doc rejection in parse-document
  await page.handleParseApiDocument({}, {}, {
    fileName: 'robo.txt',
    rawText: 'https://api.roboticexchange.in/Robotics/webservice/GetWalletBalance?Apimember_id=12&Api_password=34',
  });
  assert.strictEqual(lastJson.code, 200);
  assert.ok(lastJson.body.matchedTemplate && lastJson.body.matchedTemplate.name === 'Robotic Exchange', 'Returns matchedTemplate when Other doc matches preset');
  assert.strictEqual(lastJson.body.parsedConfig, null);

  // Test Save with custom name -> slugified Callback URL
  await page.handleSaveAdminApiConnection(
    { headers: { host: '127.0.0.1:3000' } },
    {},
    {
      name: 'My Robo One',
      sourceType: 'template',
      templateId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      services: ['Mobile', 'DTH'],
      credentials: { Apimember_id: '3083', Api_password: 'secret-password' },
    },
    { id: 'adm-1' },
  );

  assert.strictEqual(lastJson.code, 201);
  assert.strictEqual(lastJson.body.callbackSlug, 'my-robo-one');
  assert.ok(lastJson.body.callbackUrl.endsWith('/CallBack/api/my-robo-one'));

  // Test Incoming Supplier Callback Webhook receiver
  await page.handleSupplierCallbackWebhook(
    {},
    {},
    'my-robo-one',
    new URLSearchParams('ref_id=TXN999&status=SUCCESS&opid=OP777&balance=8450.25'),
    {},
  );
  assert.strictEqual(lastJson.code, 200);
  assert.strictEqual(lastJson.body.updatedBalance, '8450.25');
  assert.strictEqual(lastJson.body.orderUpdated, true);
  assert.strictEqual(updatedBalanceCalls[0][0], '8450.25');
  assert.strictEqual(updatedOrderCalls[0][0], 'successful');

  // Verify Other mode renders separate Recharge Method, Pending Codes, Supplier/Opt Keys & encodeParamValue
  assert.ok(html.includes('id="otherRchMethod"'), 'Should render separate Recharge HTTP Method dropdown');
  assert.ok(html.includes('id="otherRchPending"'), 'Should render Recharge Pending Codes field');
  assert.ok(html.includes('id="otherRchSupplierKey"'), 'Should render Recharge Supplier Txn ID Key field');
  assert.ok(html.includes('id="otherRchOptKey"'), 'Should render Recharge Operator Txn ID Key field');
  assert.ok(html.includes('encodeParamValue('), 'Should preserve placeholders while encoding credential query chars');

  // Save in Other mode without pre-testing -> triggers backend balance auto-test on save
  await page.handleSaveAdminApiConnection(
    { headers: { host: '127.0.0.1:3000' } },
    {},
    {
      name: 'Custom Supplier Two',
      sourceType: 'other',
      services: ['Mobile'],
      manualConfig: {
        balance: { url: 'https://custom2.example.com/bal', requestType: 'GET', responseType: 'JSON', parameters: [], balanceKey: 'balance' },
        recharge: { url: 'https://custom2.example.com/pay', requestType: 'POST', responseType: 'JSON', parameters: [], statusKey: 'status', successCodes: 'SUCCESS', pendingCodes: 'PENDING', failedCodes: 'FAILED', supplierIdKey: 'txnid', operatorIdKey: 'opid' },
      },
    },
    { id: 'adm-1' },
  );
  assert.strictEqual(lastJson.code, 201);
  assert.strictEqual(lastJson.body.balanceValue, '9850.00');
});
