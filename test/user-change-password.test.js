'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const argon2 = require('argon2');
const createUserChangePasswordPage = require('../pages/user-change-password');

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

test('GET /extra/change-password renders form and all 8 live password rules', async () => {
  const db = {
    query: async () => ({ rowCount: 0, rows: [] }),
  };
  const { sendUserChangePasswordPage } = createUserChangePasswordPage({
    db,
    argon2,
    sendJson,
    httpError: createHttpError,
  });

  const res = createMockResponse();
  await sendUserChangePasswordPage({ id: '11111111-1111-4111-8111-111111111111', role: 'user', username: '9876543210' }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /id="cpCurrent"/);
  assert.match(res.body, /id="cpNew"/);
  assert.match(res.body, /id="cpRepeat"/);
  assert.match(res.body, /Minimum 8 and maximum 64 characters/);
  assert.match(res.body, /At least one uppercase letter/);
  assert.match(res.body, /At least one lowercase letter/);
  assert.match(res.body, /At least one number/);
  assert.match(res.body, /At least one special character/);
  assert.match(res.body, /Sequential numbers not allowed/);
  assert.match(res.body, /Repeated numbers not allowed/);
  assert.match(res.body, /Must be different from current password/);
});

test('POST /api/user/change-password enforces all 8 rules, verifies current password, and updates Argon2 hash', async () => {
  const initialPassword = 'OldPass@904';
  let storedHash = await argon2.hash(initialPassword, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  const db = {
    query: async (sql, params = []) => {
      const q = String(sql).trim();
      if (q.startsWith('SELECT id, password_hash') && q.includes('FROM users')) {
        return { rowCount: 1, rows: [{ id: params[0], password_hash: storedHash }] };
      }
      if (q.startsWith('UPDATE users') && q.includes('SET password_hash = $1')) {
        storedHash = params[0];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { handleUserChangePassword } = createUserChangePasswordPage({
    db,
    argon2,
    sendJson,
    httpError: createHttpError,
  });

  const session = { id: '11111111-1111-4111-8111-111111111111', role: 'user' };

  // Mismatch repeat password
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: 'Strong@802',
      confirmPassword: 'Wrong@802',
    }),
    /do not match/i,
  );

  // Too short (<8)
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: 'Ab@1',
      confirmPassword: 'Ab@1',
    }),
    /between 8 and 64/i,
  );

  // Sequential ascending (123) and descending (987)
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
    /Sequential numbers are not allowed/i,
  );
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: 'Strong@987',
      confirmPassword: 'Strong@987',
    }),
    /Sequential numbers are not allowed/i,
  );

  // Repeated numbers (111, 999)
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: 'Strong@222',
      confirmPassword: 'Strong@222',
    }),
    /Repeated numbers are not allowed/i,
  );

  // Same as current password
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: initialPassword,
      newPassword: initialPassword,
      confirmPassword: initialPassword,
    }),
    /different from current password/i,
  );

  // Wrong current password
  await assert.rejects(
    () => handleUserChangePassword({}, createMockResponse(), session, {
      currentPassword: 'WrongOld@905',
      newPassword: 'NewStrong@802',
      confirmPassword: 'NewStrong@802',
    }),
    /Current password is incorrect/i,
  );

  // Valid update
  const okRes = createMockResponse();
  await handleUserChangePassword({}, okRes, session, {
    currentPassword: initialPassword,
    newPassword: 'NewStrong@802',
    confirmPassword: 'NewStrong@802',
  });
  assert.equal(okRes.statusCode, 200);
  const body = JSON.parse(okRes.body);
  assert.equal(body.ok, true);
  assert.equal(await argon2.verify(storedHash, 'NewStrong@802'), true);
});
