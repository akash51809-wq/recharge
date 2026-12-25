'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveUserWhatsappDestination,
  formatBulkPersonalizedText,
} = require('../lib/notification-service');
const createAdminUserAddPage = require('../pages/admin-user-add');
const createAdminSendBulkEmailPage = require('../pages/admin-send-bulk-email');
const createAdminSendBulkWhatsappPage = require('../pages/admin-send-bulk-whatsapp');

test('resolveUserWhatsappDestination strictly prioritizes WhatsApp Group -> WhatsApp Number -> Registered Mobile', async () => {
  const r1 = await resolveUserWhatsappDestination({
    userRow: { whatsapp_group_name: 'VIP Alerts Group', whatsapp_number: '9988776655', phone_ciphertext: 'enc' },
    decryptMobile: () => '9123456780',
  });
  assert.deepEqual(r1, { target: 'VIP Alerts Group', targetType: 'group' });

  const r2 = await resolveUserWhatsappDestination({
    userRow: { whatsapp_group_name: '', whatsapp_number: '9988776655', phone_ciphertext: 'enc' },
    decryptMobile: () => '9123456780',
  });
  assert.deepEqual(r2, { target: '9988776655', targetType: 'whatsapp_number' });

  const r3 = await resolveUserWhatsappDestination({
    userRow: { whatsapp_group_name: '', whatsapp_number: '', phone_ciphertext: 'enc' },
    decryptMobile: () => '9123456780',
  });
  assert.deepEqual(r3, { target: '9123456780', targetType: 'mobile' });
});

test('formatBulkPersonalizedText replaces [NAME] with Firm Name and all required keywords', () => {
  const formatted = formatBulkPersonalizedText(
    'Hello [NAME] ([PERSON_NAME]), ID [USERNAME], Mobile [MOBILE], WA [WHATSAPP], Bal Rs [BALANCE], Type [USER_TYPE]',
    {
      business_name: 'Sharma Recharge Hub',
      name: 'Rohit Sharma',
      username: '9876543210',
      mobile: '9876543210',
      whatsapp_number: '9988776655',
      balance: '1250.50',
      user_type: 'API',
    },
  );
  assert.match(formatted, /Sharma Recharge Hub \(Rohit Sharma\)/);
  assert.match(formatted, /ID 9876543210/);
  assert.match(formatted, /WA 9988776655/);
  assert.match(formatted, /Bal Rs 1250\.50/);
});

test('Admin User Add renders Welcome channel checkboxes, uses 10-digit mobile as User ID, generates password & dispatches selected channels', async () => {
  const notifCalls = [];
  const client = {
    query: async (sql) => {
      const q = String(sql).trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (q.includes('SELECT id FROM users')) return { rowCount: 0, rows: [] };
      if (q.startsWith('INSERT INTO users')) {
        return {
          rowCount: 1,
          rows: [{ id: 'u-new', username: '9876501234', name: 'Ravi', business_name: 'Ravi Store', status: 'active', email: 'ravi@example.com' }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release: () => {},
  };

  let resStatus = 0;
  let resPayload = null;
  const page = createAdminUserAddPage({
    db: {
      connect: async () => client,
      query: async () => ({ rows: [] }),
    },
    encryptMobile: (m) => Buffer.from(m),
    normalizeIndianMobile: (m) => m.replace(/\D/g, '').slice(-10),
    lookupMobile: (m) => `h:${m}`,
    argon2: { hash: async () => 'hashed_pw' },
    sendNotificationEvent: async (opts) => { notifCalls.push(opts); return {}; },
    decryptServiceConfig: () => ({}),
    sendJson: (_r, s, p) => { resStatus = s; resPayload = p; },
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  let html = '';
  await page.sendAdminUserAddPage({ name: 'Admin' }, { writeHead: () => {}, end: (o) => { html = String(o); } });
  assert.ok(html.includes('id="uaWelcomeEmail"') && html.includes('id="uaWelcomeWa"') && html.includes('id="uaWelcomeSms"'));

  await page.handleAdminCreateUser(
    { headers: { host: '127.0.0.1:3000' } },
    {},
    {
      firmName: 'Ravi Store',
      personName: 'Ravi',
      email: 'ravi@example.com',
      mobile: '9876501234',
      address: 'Main Market',
      city: 'Lucknow',
      state: 'Uttar Pradesh',
      pincode: '226001',
      whatsappNumber: '9988776655',
      whatsappGroupName: 'Ravi VIP Group',
      sendWelcomeEmail: true,
      sendWelcomeWhatsapp: true,
      sendWelcomeSms: true,
    },
  );

  assert.equal(resStatus, 201);
  assert.equal(resPayload.user.username, '9876501234');
  assert.ok(resPayload.generatedPassword && resPayload.generatedPassword.length >= 8);
  assert.equal(notifCalls.length, 1);
  assert.equal(notifCalls[0].eventKey, 'new_user_creation');
  assert.deepEqual(notifCalls[0].channels, { email: true, whatsapp: true, sms: true, mobile: true });
  assert.equal(notifCalls[0].params.password, resPayload.generatedPassword);
  assert.equal(notifCalls[0].recipientMobile, 'Ravi VIP Group');
});

test('Send Bulk Email and Send Bulk WhatsApp pages render compact 3D theme, Active/Inactive filters, editor/emoji tools & keywords without Hindi text', async () => {
  const mockDb = {
    query: async () => ({
      rows: [
        { id: 'u1', username: '9876543210', name: 'Ravi', business_name: 'Ravi Store', email: 'ravi@test.com', phone_ciphertext: 'enc', whatsapp_number: '', whatsapp_group_name: 'Ravi Group', status: 'active', user_type: 'API', balance_minor: '50000' },
        { id: 'u2', username: '9123456789', name: 'Aman', business_name: 'Aman Telecom', email: 'aman@test.com', phone_ciphertext: 'enc', whatsapp_number: '9988776655', whatsapp_group_name: '', status: 'blocked', user_type: 'Retailer', balance_minor: '0' },
      ],
    }),
  };

  const { sendAdminSendBulkEmailPage } = createAdminSendBulkEmailPage({ db: mockDb });
  let emailHtml = '';
  await sendAdminSendBulkEmailPage({ id: 'a1', name: 'Admin' }, { writeHead: () => {}, end: (o) => { emailHtml = String(o); } });
  assert.ok(emailHtml.includes('id="dashSidebar"'));
  assert.ok(emailHtml.includes('data-status-filter="active"') && emailHtml.includes('data-status-filter="inactive"'));
  assert.ok(emailHtml.includes('id="sbeSubject"') && emailHtml.includes('id="sbeEditor"') && emailHtml.includes('id="sbeToolbar"'));
  assert.ok(emailHtml.includes('[NAME]') && emailHtml.includes('Firm Name') && emailHtml.includes('[BALANCE]'));
  assert.ok(!/[\u0900-\u097F]/.test(emailHtml), 'No Hindi text in Bulk Email UI');

  const { sendAdminSendBulkWhatsappPage } = createAdminSendBulkWhatsappPage({
    db: mockDb,
    decryptMobile: () => '9123456789',
  });
  let waHtml = '';
  await sendAdminSendBulkWhatsappPage({ id: 'a1', name: 'Admin' }, { writeHead: () => {}, end: (o) => { waHtml = String(o); } });
  assert.ok(waHtml.includes('id="dashSidebar"'));
  assert.ok(waHtml.includes('data-wa-status-filter="active"') && waHtml.includes('data-wa-status-filter="inactive"'));
  assert.ok(waHtml.includes('id="sbwEmojiPopover"') && waHtml.includes('id="sbwMediaInput"') && waHtml.includes('Group: Ravi Group'));
  assert.ok(waHtml.includes('[NAME]') && waHtml.includes('Firm Name'));
  assert.ok(!/[\u0900-\u097F]/.test(waHtml), 'No Hindi text in Bulk WhatsApp UI');
});
