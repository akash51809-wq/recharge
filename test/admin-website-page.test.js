'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAdminWebsitePage = require('../pages/admin-website-page');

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

test('GET/POST /admin/settings/website renders all 11 fields, validates email/links, and saves to website_settings', async () => {
  let cacheInvalidated = false;
  const row = {
    support_email: 'old@example.com',
    support_phone: '9876543210',
    support_whatsapp: '9876543210',
    whatsapp_group_id: '',
    whatsapp_group_no: '',
    social_facebook: '',
    social_youtube: '',
    social_telegram: '',
    social_instagram: '',
    social_whatsapp_channel: '',
    office_address: 'Old Address',
  };

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.includes('CREATE TABLE') || q.includes('ALTER TABLE')) return { rowCount: 0, rows: [] };
      if (q.startsWith('SELECT support_email')) return { rowCount: 1, rows: [{ ...row }] };
      if (q.startsWith('UPDATE website_settings')) {
        row.support_email = params[0];
        row.support_phone = params[1];
        row.support_whatsapp = params[2];
        row.whatsapp_group_id = params[3];
        row.whatsapp_group_no = params[4];
        row.social_facebook = params[5];
        row.social_youtube = params[6];
        row.social_telegram = params[7];
        row.social_instagram = params[8];
        row.social_whatsapp_channel = params[9];
        row.office_address = params[10];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const page = createAdminWebsitePage({
    db,
    invalidateWebsiteSettingsCache: () => { cacheInvalidated = true; },
    sendJson,
    httpError: createHttpError,
  });

  await assert.rejects(
    () => page.handleSaveWebsiteContactSettings({}, createMockResponse(), { companyEmail: 'bad-email' }),
    /valid Company Email/i,
  );

  await assert.rejects(
    () => page.handleSaveWebsiteContactSettings({}, createMockResponse(), { facebookPage: 'javascript:alert(1)' }),
    /unsafe URL scheme/i,
  );

  const saveRes = createMockResponse();
  await page.handleSaveWebsiteContactSettings({}, saveRes, {
    companyEmail: 'support@newbrand.com',
    companyMobile: '8840457632',
    companyWhatsapp: '9335819686',
    whatsappGroupId: '12036304112233@g.us',
    whatsappGroupNo: '9335819687',
    facebookPage: 'https://facebook.com/newbrand',
    youtubeChannel: 'https://youtube.com/@newbrand',
    telegramChannel: 'https://t.me/newbrand',
    instagramChannel: 'https://instagram.com/newbrand',
    whatsappChannel: 'https://whatsapp.com/channel/0029VaExample',
    contactAddress: '101 Civil Lines, Prayagraj, UP',
  });

  assert.equal(saveRes.statusCode, 200);
  assert.equal(cacheInvalidated, true);
  assert.equal(row.support_email, 'support@newbrand.com');
  assert.equal(row.whatsapp_group_id, '12036304112233@g.us');
  assert.equal(row.whatsapp_group_no, '9335819687');
  assert.equal(row.social_facebook, 'https://facebook.com/newbrand');
  assert.equal(row.social_youtube, 'https://youtube.com/@newbrand');
  assert.equal(row.social_telegram, 'https://t.me/newbrand');
  assert.equal(row.social_instagram, 'https://instagram.com/newbrand');
  assert.equal(row.social_whatsapp_channel, 'https://whatsapp.com/channel/0029VaExample');
  assert.equal(row.office_address, '101 Civil Lines, Prayagraj, UP');

  const pageRes = createMockResponse();
  await page.sendAdminWebsitePage({ id: 'adm-1', name: 'Demo Admin', role: 'admin' }, pageRes);
  assert.equal(pageRes.statusCode, 200);
  assert.match(pageRes.body, /Company Email/);
  assert.match(pageRes.body, /Company Mobile No/);
  assert.match(pageRes.body, /Company WhatsApp No/);
  assert.match(pageRes.body, /Company WhatsApp GroupID/);
  assert.match(pageRes.body, /Company WhatsApp Group No/);
  assert.match(pageRes.body, /Facebook Page/);
  assert.match(pageRes.body, /Youtube Channel/);
  assert.match(pageRes.body, /Telegram Channel/);
  assert.match(pageRes.body, /Instagram Channel/);
  assert.match(pageRes.body, /Whatsapp Channel/);
  assert.match(pageRes.body, /Contact Address/);
  assert.match(pageRes.body, /12036304112233@g\.us/);
  assert.match(pageRes.body, /101 Civil Lines, Prayagraj, UP/);
});
