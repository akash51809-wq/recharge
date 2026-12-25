'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createUserProfilePage = require('../pages/user-profile');
const createUserNotificationsPage = require('../pages/user-notifications');
const createBuyerApiService = require('../lib/buyer-api-service');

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

function createProfileDbMock() {
  const state = {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      username: '9876543210',
      name: 'Ramesh Kumar',
      business_name: 'Ramesh Telecom',
      email: 'ramesh@example.com',
      phone_ciphertext: 'enc:9876543210',
      parent_user_id: null,
      address: '12 Main Market',
      city: 'Jaipur',
      state: 'Rajasthan',
      pincode: '302001',
      status: 'active',
      user_type: 'API',
      account_type: 'P2P',
      capping_balance_minor: 500000,
      remark: 'Initial remark',
      whatsapp_number: '9876543210',
      whatsapp_group_name: 'Ramesh Alerts',
      birth_date: '15-08-1990',
      bank_details: {
        accountHolderName: 'Ramesh Kumar',
        accountNo: '123456789012',
        bankName: 'HDFC Bank',
        branchName: 'MI Road',
        ifscCode: 'HDFC0000123',
      },
      low_balance_alerts: {
        firstAlert: '1000',
        secondAlert: '500',
        thirdAlert: '250',
      },
      profile_documents: {},
      kyc_status: 'approved',
      created_at: new Date().toISOString(),
      parent_name: null,
      parent_business_name: null,
      parent_username: null,
      gst_number: '08ABCDE1234F1Z5',
      aadhar_number: '123456789012',
      pan_number: 'ABCDE1234F',
      pan_card_data: '',
      aadhar_front_data: '',
      aadhar_back_data: '',
      balance_minor: 75000,
    },
    lastUpdateSql: '',
    lastUpdateParams: null,
    lastKycUpdateParams: null,
  };

  async function runQuery(sql, params = []) {
    const q = String(sql).trim();
    if (q.startsWith('ALTER TABLE')) return { rowCount: 0, rows: [] };
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
    if (q.includes('FROM users u') && q.includes('LEFT JOIN user_kyc k')) {
      return { rowCount: 1, rows: [{ ...state.user }] };
    }
    if (q.includes('FROM users u') && q.includes('LEFT JOIN wallets w')) {
      return { rowCount: 1, rows: [{ ...state.user }] };
    }
    if (q.startsWith('SELECT id, username, email, phone_ciphertext FROM users')) {
      return {
        rowCount: 1,
        rows: [{
          id: state.user.id,
          username: state.user.username,
          email: state.user.email,
          phone_ciphertext: state.user.phone_ciphertext,
        }],
      };
    }
    if (q.startsWith('SELECT low_balance_alerts FROM users')) {
      return { rowCount: 1, rows: [{ low_balance_alerts: state.user.low_balance_alerts }] };
    }
    if (q.startsWith('UPDATE users') && q.includes('SET business_name = $1')) {
      state.lastUpdateSql = q;
      state.lastUpdateParams = params;
      state.user.business_name = params[0];
      state.user.name = params[1];
      state.user.address = params[2];
      state.user.city = params[3];
      state.user.state = params[4];
      state.user.pincode = params[5];
      state.user.whatsapp_number = params[6];
      state.user.whatsapp_group_name = params[7];
      state.user.birth_date = params[8];
      state.user.remark = params[9];
      state.user.bank_details = JSON.parse(params[10]);
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('SELECT aadhar_number, pan_number, gst_number FROM user_kyc')) {
      return {
        rowCount: 1,
        rows: [{
          aadhar_number: state.user.aadhar_number,
          pan_number: state.user.pan_number,
          gst_number: state.user.gst_number,
        }],
      };
    }
    if (q.startsWith('UPDATE user_kyc')) {
      state.lastKycUpdateParams = params;
      state.user.pan_number = params[0];
      state.user.aadhar_number = params[1];
      state.user.gst_number = params[2];
      return { rowCount: 1, rows: [] };
    }
    if (q.startsWith('UPDATE users') && q.includes('SET low_balance_alerts = $1::jsonb')) {
      state.user.low_balance_alerts = JSON.parse(params[0]);
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  }

  return {
    state,
    db: {
      query: runQuery,
      connect: async () => ({
        query: runQuery,
        release: () => {},
      }),
    },
  };
}

test('GET /extra/profile renders creation fields with locked Email & Mobile', async () => {
  const { db, state } = createProfileDbMock();
  const { sendUserProfilePage } = createUserProfilePage({
    db,
    decryptMobile: (val) => String(val).replace(/^enc:/, ''),
    sendJson,
    httpError: createHttpError,
  });

  const res = createMockResponse();
  await sendUserProfilePage({ id: state.user.id, role: 'user', username: state.user.username, name: state.user.name }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Ramesh Telecom/);
  assert.match(res.body, /Ramesh Kumar/);
  assert.match(res.body, /12 Main Market/);
  assert.match(res.body, /HDFC0000123/);
  assert.match(res.body, /id="pfEmail"[^>]*readonly disabled/);
  assert.match(res.body, /id="pfMobile"[^>]*readonly disabled/);
});

test('POST /api/user/profile blocks Email/Mobile edits and persists allowed updates', async () => {
  const { db, state } = createProfileDbMock();
  const { handleSaveUserProfile } = createUserProfilePage({
    db,
    decryptMobile: (val) => String(val).replace(/^enc:/, ''),
    sendJson,
    httpError: createHttpError,
  });

  await assert.rejects(
    () => handleSaveUserProfile({}, createMockResponse(), { id: state.user.id, role: 'user' }, {
      firmName: 'New Firm',
      personName: 'New Person',
      address: 'New Addr',
      city: 'Delhi',
      state: 'Delhi',
      pincode: '110001',
      email: 'hacked@example.com',
    }),
    /Email ID cannot be modified/i,
  );

  await assert.rejects(
    () => handleSaveUserProfile({}, createMockResponse(), { id: state.user.id, role: 'user' }, {
      firmName: 'New Firm',
      personName: 'New Person',
      address: 'New Addr',
      city: 'Delhi',
      state: 'Delhi',
      pincode: '110001',
      mobile: '9999999999',
    }),
    /Mobile Number cannot be modified/i,
  );

  const okRes = createMockResponse();
  await handleSaveUserProfile({}, okRes, { id: state.user.id, role: 'user' }, {
    firmName: 'Ramesh Digital Hub',
    personName: 'Ramesh Sharma',
    address: '45 Station Road',
    city: 'Udaipur',
    state: 'Rajasthan',
    pincode: '313001',
    remark: 'Updated address',
    birthDate: '15-08-1990',
    whatsappNumber: '9876500000',
    whatsappGroupName: 'Digital Hub WA',
    accountHolderName: 'Ramesh Sharma',
    bankAccountNo: '998877665544',
    bankName: 'ICICI Bank',
    branchName: 'City Center',
    ifscCode: 'ICIC0000456',
    panNumber: 'ABCDE1234F',
    aadharNumber: '123456789012',
    gstNumber: '08ABCDE1234F1Z5',
  });

  assert.equal(okRes.statusCode, 200);
  const body = JSON.parse(okRes.body);
  assert.equal(body.ok, true);
  assert.equal(state.user.business_name, 'Ramesh Digital Hub');
  assert.equal(state.user.name, 'Ramesh Sharma');
  assert.equal(state.user.address, '45 Station Road');
  assert.equal(state.user.bank_details.bankName, 'ICICI Bank');
  assert.equal(state.user.email, 'ramesh@example.com');
  assert.equal(state.user.username, '9876543210');
  assert.ok(!/email\s*=|username\s*=|phone_ciphertext\s*=/i.test(state.lastUpdateSql));
});

test('GET/POST /extra/notifications shows admin-created defaults initially, hides Admin section, and syncs modified levels to both User & Admin', async () => {
  const { db, state } = createProfileDbMock();
  const { sendUserNotificationsPage, handleSaveUserNotifications } = createUserNotificationsPage({
    db,
    decryptMobile: (val) => String(val).replace(/^enc:/, ''),
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    getGeneralSettings: async () => ({ lowBalanceAlertThreshold: 500 }),
    sendJson,
    httpError: createHttpError,
  });

  // Initial page load before user edits: defaults to admin-created alerts (1000/500/250) under "Set Alert Levels" without Admin Configured section
  const initialPageRes = createMockResponse();
  await sendUserNotificationsPage({ id: state.user.id, role: 'user', username: state.user.username, name: state.user.name }, initialPageRes);
  assert.equal(initialPageRes.statusCode, 200);
  assert.ok(!/Admin Configured Alert Levels/i.test(initialPageRes.body));
  assert.match(initialPageRes.body, /<span>Set Alert Levels<\/span>/);
  assert.match(initialPageRes.body, /value="1000\/500\/250"/);
  assert.match(initialPageRes.body, /Alert Level 1/);
  assert.match(initialPageRes.body, /₹1000\.00/);
  assert.match(initialPageRes.body, /₹500\.00/);
  assert.match(initialPageRes.body, /₹250\.00/);

  await assert.rejects(
    () => handleSaveUserNotifications({}, createMockResponse(), { id: state.user.id, role: 'user' }, {
      notifyWhatsapp: true,
      notifyEmail: false,
      userAmountText: '0',
    }),
    /greater than 0/i,
  );

  await assert.rejects(
    () => handleSaveUserNotifications({}, createMockResponse(), { id: state.user.id, role: 'user' }, {
      notifyWhatsapp: true,
      notifyEmail: false,
      userAmountText: '1000/abc/250',
    }),
    /Invalid alert amount/i,
  );

  // User modifies levels to 2000/800 -> syncs firstAlert/secondAlert/thirdAlert + userAmounts so Admin & User both see new values
  const saveRes = createMockResponse();
  await handleSaveUserNotifications({}, saveRes, { id: state.user.id, role: 'user' }, {
    notifyWhatsapp: true,
    notifyEmail: true,
    userAmountText: '800/2000',
  });
  assert.equal(saveRes.statusCode, 200);
  const saved = JSON.parse(saveRes.body);
  assert.equal(saved.ok, true);
  assert.deepEqual(state.user.low_balance_alerts.userAmounts, [2000, 800]);
  assert.equal(state.user.low_balance_alerts.userAmountText, '2000/800');
  assert.equal(state.user.low_balance_alerts.firstAlert, '2000');
  assert.equal(state.user.low_balance_alerts.secondAlert, '800');
  assert.equal(state.user.low_balance_alerts.thirdAlert, '');
  assert.equal(state.user.low_balance_alerts.userCustomized, true);
  assert.equal(state.user.low_balance_alerts.notifyWhatsapp, true);
  assert.equal(state.user.low_balance_alerts.notifyEmail, true);
  assert.equal(state.user.low_balance_alerts.userEnabled, true);

  const updatedPageRes = createMockResponse();
  await sendUserNotificationsPage({ id: state.user.id, role: 'user', username: state.user.username, name: state.user.name }, updatedPageRes);
  assert.equal(updatedPageRes.statusCode, 200);
  assert.ok(!/Admin Configured Alert Levels/i.test(updatedPageRes.body));
  assert.match(updatedPageRes.body, /value="2000\/800"/);
  assert.match(updatedPageRes.body, /Alert Level 1 \(WhatsApp \+ Email\)/);
  assert.match(updatedPageRes.body, /₹2000\.00/);
  assert.match(updatedPageRes.body, /₹800\.00/);
  assert.ok(!/₹250\.00/.test(updatedPageRes.body));
  assert.match(updatedPageRes.body, /btnChanWhatsapp/);
  assert.match(updatedPageRes.body, /btnChanEmail/);
});

test('Buyer API low balance dispatcher fires accurately at each "/" threshold crossing & selected channels', async () => {
  const dispatchedCalls = [];
  const service = createBuyerApiService({
    db: { query: async () => ({ rowCount: 0, rows: [] }) },
    formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    decryptMobile: (v) => String(v).replace(/^enc:/, ''),
    sendJson,
    httpError: createHttpError,
    sendNotificationEvent: async (payload) => {
      dispatchedCalls.push(payload);
      return { ok: true };
    },
  });

  const baseBuyer = {
    id: '11111111-1111-4111-8111-111111111111',
    username: '9876543210',
    name: 'Ramesh',
    email: 'ramesh@example.com',
    whatsapp_number: '9876500001',
    phone_ciphertext: 'enc:9876543210',
  };

  // Multi-level 1000/500/250 on WhatsApp only:
  const multiWaBuyer = {
    ...baseBuyer,
    low_balance_alerts: {
      userEnabled: true,
      userAmounts: [1000, 500, 250],
      userAmountText: '1000/500/250',
      notifyWhatsapp: true,
      notifyEmail: false,
    },
  };

  // 1) ₹1200 -> ₹1050 (above all thresholds) => no alert
  const r0 = await service.dispatchBuyerLowBalanceAlert({
    buyer: multiWaBuyer,
    previousBalanceMinor: 120000,
    finalBalanceMinor: 105000,
    genSettings: { lowBalanceAlertThreshold: 2000 },
    request: { headers: { host: '127.0.0.1:3000' } },
  });
  assert.equal(r0.triggered, false);
  assert.equal(dispatchedCalls.length, 0);

  // 2) ₹1050 -> ₹950 crosses ₹1000 => WhatsApp alert for 1000.00
  const r1 = await service.dispatchBuyerLowBalanceAlert({
    buyer: multiWaBuyer,
    previousBalanceMinor: 105000,
    finalBalanceMinor: 95000,
    genSettings: { lowBalanceAlertThreshold: 100 },
    request: { headers: { host: '127.0.0.1:3000' } },
  });
  assert.equal(r1.triggered, true);
  assert.equal(dispatchedCalls.length, 1);
  assert.equal(dispatchedCalls[0].recipientMobile, '9876500001');
  assert.equal(dispatchedCalls[0].recipientEmail, undefined);
  assert.equal(dispatchedCalls[0].params.threshold_amount, '1000.00');
  assert.equal(dispatchedCalls[0].params.topup_url, 'http://127.0.0.1:3000/accounts/list-payment-request');

  // 3) ₹950 -> ₹800 (already below 1000, hasn't reached 500) => no duplicate alert
  const r2 = await service.dispatchBuyerLowBalanceAlert({
    buyer: multiWaBuyer,
    previousBalanceMinor: 95000,
    finalBalanceMinor: 80000,
    genSettings: { lowBalanceAlertThreshold: 100 },
    request: { headers: { host: '127.0.0.1:3000' } },
  });
  assert.equal(r2.triggered, false);
  assert.equal(dispatchedCalls.length, 1);

  // 4) ₹800 -> ₹480 crosses ₹500 => alert for 500.00
  const r3 = await service.dispatchBuyerLowBalanceAlert({
    buyer: multiWaBuyer,
    previousBalanceMinor: 80000,
    finalBalanceMinor: 48000,
    genSettings: { lowBalanceAlertThreshold: 100 },
    request: { headers: { host: '127.0.0.1:3000' } },
  });
  assert.equal(r3.triggered, true);
  assert.equal(dispatchedCalls.length, 2);
  assert.equal(dispatchedCalls[1].params.threshold_amount, '500.00');

  // 5) Email only crossing ₹250 (₹480 -> ₹250) => Email only for 250.00
  await service.dispatchBuyerLowBalanceAlert({
    buyer: {
      ...baseBuyer,
      low_balance_alerts: {
        userEnabled: true,
        userAmounts: [1000, 500, 250],
        userAmountText: '1000/500/250',
        notifyWhatsapp: false,
        notifyEmail: true,
      },
    },
    previousBalanceMinor: 48000,
    finalBalanceMinor: 25000,
    genSettings: { lowBalanceAlertThreshold: 100 },
    request: { headers: { host: '127.0.0.1:3000' } },
  });
  assert.equal(dispatchedCalls.length, 3);
  assert.equal(dispatchedCalls[2].recipientMobile, undefined);
  assert.equal(dispatchedCalls[2].recipientEmail, 'ramesh@example.com');
  assert.equal(dispatchedCalls[2].params.threshold_amount, '250.00');
});
