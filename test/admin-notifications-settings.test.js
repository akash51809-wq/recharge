'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminNotificationsSettingsPage = require('../pages/admin-notifications-settings');
const createUserChangePasswordPage = require('../pages/user-change-password');
const createAdminUserMarginPage = require('../pages/admin-user-margin');
const { sendNotificationEvent, sendDailyMorningNotifications } = require('../lib/notification-service');

function createHttpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function createMockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(chunk = '') {
      this.body += String(chunk);
    },
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

test('GET/POST /admin/settings/notifications renders all 17 events with 4 toggles & multi-channel template editor', async () => {
  const samplePage = createAdminNotificationsSettingsPage({
    db: { query: async () => ({ rowCount: 0, rows: [] }) },
    sendJson,
    httpError: createHttpError,
  });
  const rows = samplePage.DEFAULT_PORTAL_NOTIFICATION_EVENTS.map((ev, idx) => ({
    id: `ev-${idx + 1}`,
    ...ev,
  }));
  const row = rows[0];

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('CREATE TABLE') || q.includes('ALTER TABLE') || q.includes('INSERT INTO admin_notification_events')) {
        return { rowCount: 0, rows: [] };
      }
      if (q.includes('FROM admin_notification_events') && q.includes('ORDER BY')) {
        return { rowCount: rows.length, rows: rows.map((r) => ({ ...r })) };
      }
      if (q.includes('UPDATE admin_notification_events') && q.includes('SET sms_enabled')) {
        row.sms_enabled = params[0];
        row.email_enabled = params[1];
        row.whatsapp_enabled = params[2];
        row.mobile_enabled = params[3];
        row.sms_template = params[4];
        row.email_subject = params[5];
        row.email_template = params[6];
        row.whatsapp_template = params[7];
        row.mobile_title = params[8];
        row.mobile_template = params[9];
        return { rowCount: 1, rows: [{ ...row }] };
      }
      if (q.includes('UPDATE admin_notification_events')) {
        const colMatch = q.match(/SET (\w+) = \$1/);
        if (colMatch) row[colMatch[1]] = params[0];
        return { rowCount: 1, rows: [{ ...row }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const page = createAdminNotificationsSettingsPage({
    db,
    sendJson,
    httpError: createHttpError,
  });

  // Render page -> all 17 events render with SMS / Email / WhatsApp / Mobile Notification switches & Edit box
  const pageRes = createMockResponse();
  await page.sendAdminNotificationsSettingsPage({ id: 'adm-1', name: 'Demo Admin', role: 'admin' }, pageRes);
  assert.equal(pageRes.statusCode, 200);
  assert.equal(rows.length, 17);
  for (const ev of rows) {
    assert.ok(pageRes.body.includes(ev.title), `Missing rendered title for ${ev.event_key}`);
  }
  assert.match(pageRes.body, /data-ch="sms"/);
  assert.match(pageRes.body, /data-ch="email"/);
  assert.match(pageRes.body, /data-ch="whatsapp"/);
  assert.match(pageRes.body, /data-ch="mobile"/);
  assert.match(pageRes.body, /id="nsSmsTemplate"/);
  assert.match(pageRes.body, /id="nsEmailTemplate"/);
  assert.match(pageRes.body, /id="nsWaTemplate"/);
  assert.match(pageRes.body, /id="nsMobileTemplate"/);
  assert.match(pageRes.body, /id="nsKeywordChips"/);

  // Toggle SMS ON
  const togRes = createMockResponse();
  await page.handleToggleNotificationChannel({}, togRes, { eventKey: 'new_user_creation', channel: 'sms', enabled: true });
  assert.equal(togRes.statusCode, 200);
  assert.equal(row.sms_enabled, true);

  // Save custom edited content for all 4 channels
  const saveRes = createMockResponse();
  await page.handleSaveNotificationTemplate({}, saveRes, 'new_user_creation', {
    sms_enabled: false,
    email_enabled: false,
    whatsapp_enabled: false,
    mobile_enabled: true,
    sms_template: 'Custom SMS {{name}} {{password}}',
    email_subject: 'Custom Subject {{firm_name}}',
    email_template: 'Custom Email {{username}}',
    whatsapp_template: 'Custom WA {{name}}',
    mobile_title: 'Custom Mobile Title {{app_name}}',
    mobile_template: 'Hi {{name}}, your ID {{username}} & Pass {{password}} are active!',
  });
  assert.equal(saveRes.statusCode, 200);
  assert.equal(row.mobile_enabled, true);
  assert.equal(row.sms_enabled, false);
  assert.equal(row.mobile_title, 'Custom Mobile Title {{app_name}}');
});

test('sendNotificationEvent reads admin_notification_events and delivers formatted Mobile Notification with keywords', async () => {
  const insertedMobileNotifs = [];
  const loggedMsgs = [];

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_notification_events')) {
        return {
          rowCount: 1,
          rows: [{
            event_key: 'new_user_creation',
            title: 'New User Creation',
            recipient_type: 'user',
            whatsapp_enabled: false,
            email_enabled: false,
            sms_enabled: false,
            mobile_enabled: true,
            whatsapp_template: '',
            email_subject: '',
            email_template: '',
            sms_template: '',
            mobile_title: 'Welcome to {{app_name}}',
            mobile_template: 'Dear {{name}} ({{firm_name}}), Login ID: {{username}}, Pass: {{password}}',
          }],
        };
      }
      if (q.includes('FROM website_settings')) {
        return { rowCount: 1, rows: [{ website_name: 'FastPay Recharge' }] };
      }
      if (q.includes('INSERT INTO mobile_app_notifications')) {
        insertedMobileNotifs.push({ userId: params[0], eventKey: params[1], title: params[2], message: params[3] });
        return { rowCount: 1, rows: [] };
      }
      if (q.includes('INSERT INTO user_sent_msg_logs')) {
        loggedMsgs.push({ platform: params[4], subject: params[6], content: params[5], status: params[7] });
        return { rowCount: 1, rows: [{ id: 'log-1', created_at: new Date() }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const res = await sendNotificationEvent({
    db,
    eventKey: 'new_user_creation',
    userId: 'u-101',
    userName: 'Anil Telecom',
    recipientMobile: '9876543210',
    recipientEmail: 'anil@example.com',
    params: {
      name: 'Anil Kumar',
      firm_name: 'Anil Telecom',
      username: '9876543210',
      password: 'Secret@908',
    },
  });

  assert.equal(res.whatsapp.disabled, true);
  assert.equal(res.email.disabled, true);
  assert.equal(res.sms.disabled, true);
  assert.equal(res.mobile.sent, true);
  assert.equal(insertedMobileNotifs.length, 1);
  assert.equal(insertedMobileNotifs[0].title, 'Welcome to FastPay Recharge');
  assert.equal(insertedMobileNotifs[0].message, 'Dear Anil Kumar (Anil Telecom), Login ID: 9876543210, Pass: Secret@908');
  assert.equal(loggedMsgs[0].platform, 'mobile_app');
});

test('sendNotificationEvent maps legacy aliases to portal event keys in admin_notification_events', async () => {
  const seenKeys = [];
  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_notification_events')) {
        seenKeys.push(Array.isArray(params[0]) ? params[0][0] : params[0]);
        return {
          rowCount: 1,
          rows: [{
            event_key: Array.isArray(params[0]) ? params[0][0] : params[0],
            title: 'Mapped Event',
            recipient_type: 'user',
            whatsapp_enabled: false,
            email_enabled: false,
            sms_enabled: false,
            mobile_enabled: true,
            whatsapp_template: '',
            email_subject: '',
            email_template: '',
            sms_template: '',
            mobile_title: 'Alert {{app_name}}',
            mobile_template: 'Hello {{name}}',
          }],
        };
      }
      if (q.includes('FROM website_settings')) return { rowCount: 1, rows: [{ website_name: 'FastPay' }] };
      if (q.includes('INSERT INTO mobile_app_notifications')) return { rowCount: 1, rows: [] };
      if (q.includes('INSERT INTO user_sent_msg_logs')) return { rowCount: 1, rows: [{ id: '1', created_at: new Date() }] };
      return { rowCount: 0, rows: [] };
    },
  };

  await sendNotificationEvent({ db, eventKey: 'api_low_balance_user', userId: 'u-1', params: { name: 'Ravi' } });
  await sendNotificationEvent({ db, eventKey: 'login_info_user', userId: 'u-1', params: { name: 'Ravi' } });
  await sendNotificationEvent({ db, eventKey: 'add_wallet_request_user', userId: 'u-1', params: { name: 'Ravi' } });

  assert.deepEqual(seenKeys, [
    'low_balance_notification',
    'login_notification',
    'payment_request_added',
  ]);
});

test('sendDailyMorningNotifications sends once per IST date and skips duplicate runs', async () => {
  let claimedDate = null;
  const mobileDeliveries = [];
  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('FROM admin_notification_events')) {
        return {
          rowCount: 1,
          rows: [{
            event_key: 'daily_morning_message',
            title: 'Daily Morning Message',
            recipient_type: 'user',
            sms_enabled: false,
            email_enabled: false,
            whatsapp_enabled: false,
            mobile_enabled: true,
            sms_template: '',
            email_subject: '',
            email_template: '',
            whatsapp_template: '',
            mobile_title: 'Good Morning {{app_name}}',
            mobile_template: 'Good Morning {{name}}! Bal: {{wallet_balance}}',
            last_daily_sent_date: claimedDate,
          }],
        };
      }
      if (q.includes('UPDATE admin_notification_events') && q.includes('last_daily_sent_date')) {
        if (!params[1] && claimedDate === params[0]) return { rowCount: 0, rows: [] };
        claimedDate = params[0];
        return { rowCount: 1, rows: [{ event_key: 'daily_morning_message' }] };
      }
      if (q.includes('FROM users u')) {
        return {
          rowCount: 2,
          rows: [
            { id: 'u1', username: 'U1', name: 'One', business_name: 'One Firm', email: 'u1@test.com', phone_ciphertext: '', balance_minor: 50000 },
            { id: 'u2', username: 'U2', name: 'Two', business_name: 'Two Firm', email: 'u2@test.com', phone_ciphertext: '', balance_minor: 75000 },
          ],
        };
      }
      if (q.includes('FROM website_settings')) return { rowCount: 1, rows: [{ website_name: 'FastPay' }] };
      if (q.includes('INSERT INTO mobile_app_notifications')) {
        mobileDeliveries.push({ userId: params[0], msg: params[3] });
        return { rowCount: 1, rows: [] };
      }
      if (q.includes('INSERT INTO user_sent_msg_logs')) return { rowCount: 1, rows: [{ id: 'l1', created_at: new Date() }] };
      return { rowCount: 0, rows: [] };
    },
  };

  const first = await sendDailyMorningNotifications({ db, force: true });
  assert.equal(first.sentUsers, 2);
  assert.equal(first.skipped, false);
  assert.equal(mobileDeliveries.length, 2);
  assert.equal(mobileDeliveries[0].msg, 'Good Morning One! Bal: 500.00');

  const second = await sendDailyMorningNotifications({ db, force: false });
  assert.equal(second.skipped, true);
});

test('user change-password & admin margin save dispatch their portal notification events', async () => {
  const dispatchedEvents = [];
  const stubSendEvent = async ({ eventKey, userId, params }) => {
    dispatchedEvents.push({ eventKey, userId, params });
    return {};
  };

  const cpPage = createUserChangePasswordPage({
    db: {
      query: async (sql) => {
        if (String(sql).includes('SELECT id, password_hash')) {
          return { rowCount: 1, rows: [{ id: 'u-1', password_hash: 'hash', name: 'Ravi', username: 'RV01', email: 'r@test.com', phone_ciphertext: 'enc' }] };
        }
        return { rowCount: 1, rows: [] };
      },
    },
    argon2: {
      verify: async (_h, val) => val === 'OldPass@1',
      hash: async () => 'new-hash',
    },
    sendJson,
    httpError: createHttpError,
    sendNotificationEvent: stubSendEvent,
    decryptMobile: () => '9876500000',
  });

  const cpRes = createMockResponse();
  await cpPage.handleUserChangePassword(
    {},
    cpRes,
    { id: 'u-1' },
    { currentPassword: 'OldPass@1', newPassword: 'NewPass@2027', confirmPassword: 'NewPass@2027' },
  );
  assert.equal(cpRes.statusCode, 200);
  assert.equal(dispatchedEvents[0].eventKey, 'change_password');

  const client = {
    query: async (sql) => {
      const q = String(sql).trim();
      if (q.includes('SELECT id FROM buyer_margin_settings')) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    },
    release: () => {},
  };
  const marginPage = createAdminUserMarginPage({
    db: {
      query: async () => ({
        rowCount: 1,
        rows: [{ id: 'u-1', name: 'Ravi', username: 'RV01', email: 'r@test.com', phone_ciphertext: 'enc' }],
      }),
      connect: async () => client,
    },
    sendJson,
    httpError: createHttpError,
    sendNotificationEvent: stubSendEvent,
    decryptMobile: () => '9876500000',
  });

  const mRes = createMockResponse();
  await marginPage.handleSaveAdminUserMargins(
    { id: 'adm-1', role: 'admin' },
    mRes,
    '11111111-1111-4111-8111-111111111111',
    { margins: [{ operatorId: '22222222-2222-4222-8222-222222222222', operatorCode: 'AT', marginType: 'percent', apiMargin: '2.5' }] },
  );
  assert.equal(mRes.statusCode, 200);
  assert.equal(dispatchedEvents[1].eventKey, 'margin_change_notification');
  assert.equal(dispatchedEvents[1].params.updated_count, '1');
});

test('sendDailyMorningNotifications fires sequentially 1-by-1 only at exact configured IST time', async () => {
  const deliveries = [];
  let claimedKey = '';

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('SELECT event_key, sms_enabled')) {
        return {
          rowCount: 1,
          rows: [{
            event_key: 'daily_morning_message',
            sms_enabled: false,
            email_enabled: false,
            whatsapp_enabled: false,
            mobile_enabled: true,
            last_daily_sent_date: claimedKey,
          }],
        };
      }
      if (q.includes('UPDATE admin_notification_events') && q.includes('last_daily_sent_date')) {
        if (!params[1] && claimedKey === params[0]) return { rowCount: 0, rows: [] };
        claimedKey = params[0];
        return { rowCount: 1, rows: [{ event_key: 'daily_morning_message' }] };
      }
      if (q.includes('FROM admin_notification_events')) {
        return {
          rowCount: 1,
          rows: [{
            event_key: 'daily_morning_message',
            title: 'Daily Morning Message',
            mobile_enabled: true,
            mobile_title: 'GM',
            mobile_template: 'Good Morning {{name}}',
          }],
        };
      }
      if (q.includes('FROM users u')) {
        return {
          rowCount: 2,
          rows: [
            { id: 'u1', username: 'U1', name: 'First User', business_name: '', email: '', phone_ciphertext: '', balance_minor: 10000 },
            { id: 'u2', username: 'U2', name: 'Second User', business_name: '', email: '', phone_ciphertext: '', balance_minor: 20000 },
          ],
        };
      }
      if (q.includes('FROM website_settings')) return { rowCount: 1, rows: [{ website_name: 'FastPay' }] };
      if (q.includes('INSERT INTO mobile_app_notifications')) {
        deliveries.push(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (q.includes('INSERT INTO user_sent_msg_logs')) return { rowCount: 1, rows: [{ id: 'log', created_at: new Date() }] };
      return { rowCount: 0, rows: [] };
    },
  };

  const getGeneralSettings = async () => ({ goodMorningMsgTime: '09:15' });

  // 09:14 IST (= 03:44 UTC) -> should skip!
  const beforeRes = await sendDailyMorningNotifications({
    db,
    getGeneralSettings,
    now: new Date('2026-12-25T03:44:10.000Z'),
  });
  assert.equal(beforeRes.skipped, true);
  assert.equal(deliveries.length, 0);

  // 09:16 IST (= 03:46 UTC) -> also skips because not exact configured time!
  const afterRes = await sendDailyMorningNotifications({
    db,
    getGeneralSettings,
    now: new Date('2026-12-25T03:46:10.000Z'),
  });
  assert.equal(afterRes.skipped, true);
  assert.equal(deliveries.length, 0);

  // Exact 09:15 IST (= 03:45 UTC) -> fires sequentially 1-by-1!
  const exactRes = await sendDailyMorningNotifications({
    db,
    getGeneralSettings,
    now: new Date('2026-12-25T03:45:25.000Z'),
  });
  assert.equal(exactRes.skipped, false);
  assert.equal(exactRes.sentUsers, 2);
  assert.deepEqual(deliveries, ['u1', 'u2']);

  // Repeat tick in same 09:15 IST minute -> skipped via atomic claim!
  const repeatRes = await sendDailyMorningNotifications({
    db,
    getGeneralSettings,
    now: new Date('2026-12-25T03:45:45.000Z'),
  });
  assert.equal(repeatRes.skipped, true);
  assert.equal(deliveries.length, 2);
});
