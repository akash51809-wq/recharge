'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

function hasSequentialNumbers(pwd) {
  const s = String(pwd || '');
  for (let i = 0; i <= s.length - 3; i += 1) {
    const a = s.charCodeAt(i);
    const b = s.charCodeAt(i + 1);
    const c = s.charCodeAt(i + 2);
    if (a >= 48 && a <= 57 && b >= 48 && b <= 57 && c >= 48 && c <= 57) {
      if ((b - a === 1 && c - b === 1) || (a - b === 1 && b - c === 1)) {
        return true;
      }
    }
  }
  return false;
}

function hasRepeatedNumbers(pwd) {
  return /(\d)\1\1/.test(String(pwd || ''));
}

function evaluatePasswordRules(newPassword, currentPassword = '') {
  const pwd = String(newPassword || '');
  const cur = String(currentPassword || '');
  const hasInput = pwd.length > 0;

  return {
    minMaxLength: pwd.length >= 8 && pwd.length <= 64,
    uppercase: /[A-Z]/.test(pwd),
    lowercase: /[a-z]/.test(pwd),
    number: /[0-9]/.test(pwd),
    specialChar: /[^A-Za-z0-9\s]/.test(pwd),
    noSequentialNumbers: hasInput && !hasSequentialNumbers(pwd),
    noRepeatedNumbers: hasInput && !hasRepeatedNumbers(pwd),
    differentFromCurrent: hasInput && (cur.length === 0 ? true : pwd !== cur),
  };
}

/**
 * User Panel Change Password Page (`/extra/change-password`).
 * Enforces strict password complexity rules with live visual green feedback
 * as the user types, plus backend Argon2id verification & update.
 */
module.exports = function createUserChangePasswordPage({
  db,
  argon2,
  sendJson,
  httpError,
  sendNotificationEvent,
  decryptServiceConfig,
  decryptMobile,
}) {
  async function sendUserChangePasswordPage(user, response) {
    const extraCss = `
      .cp-wrap { width: 100%; padding: 0; }
      .cp-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
        gap: 11px;
        align-items: start;
      }
      @media (max-width: 900px) { .cp-grid { grid-template-columns: 1fr; } }

      .cp-card {
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
        overflow: hidden;
      }
      .cp-card-head {
        padding: 8px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        font-size: 13px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .cp-card-body { padding: 13px 15px; }

      .cp-field { margin-bottom: 11px; }
      .cp-label {
        display: block; font-size: 11px; font-weight: 800; color: #365270;
        text-transform: uppercase; letter-spacing: 0.03em; margin-bottom: 4px;
      }
      .cp-input-wrap { position: relative; display: flex; align-items: center; }
      .cp-input {
        width: 100%; border-radius: 9px; border: 1.5px solid #cbd9e8;
        background: #fff; color: #0f2942; font-size: 13px; font-weight: 700;
        padding: 8px 38px 8px 11px; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
      }
      .cp-input:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14); }
      .cp-eye {
        position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
        border: none; background: transparent; color: #5b7896; cursor: pointer;
        font-size: 13px; padding: 4px 6px;
      }
      .cp-eye:hover { color: #0284c7; }

      .cp-match-hint {
        font-size: 11px; font-weight: 700; margin-top: 4px; min-height: 15px;
      }
      .cp-match-hint.ok { color: #15803d; }
      .cp-match-hint.err { color: #b91c1c; }

      .cp-rules-list {
        list-style: none; margin: 0; padding: 0;
        display: flex; flex-direction: column; gap: 6px;
      }
      .cp-rule-item {
        display: flex; align-items: center; gap: 8px;
        font-size: 11.5px; font-weight: 700; line-height: 1.35;
        padding: 6px 9px; border-radius: 8px;
        border: 1px solid #dce7f3;
        background: #f8fbff;
        color: #47627e;
        transition: all 0.15s ease;
      }
      .cp-rule-icon {
        width: 17px; height: 17px; border-radius: 50%;
        display: inline-flex; align-items: center; justify-content: center;
        font-size: 10px; font-weight: 900; flex-shrink: 0;
        background: #e2e8f0; color: #64748b;
      }
      .cp-rule-item.pass {
        background: #ecfdf5;
        border-color: #86efac;
        color: #166534;
      }
      .cp-rule-item.pass .cp-rule-icon {
        background: #16a34a;
        color: #fff;
      }
      .cp-rule-item.fail {
        background: #fef2f2;
        border-color: #fecaca;
        color: #991b1b;
      }
      .cp-rule-item.fail .cp-rule-icon {
        background: #dc2626;
        color: #fff;
      }

      .cp-actions {
        display: flex; align-items: center; justify-content: flex-end; gap: 8px;
        margin-top: 13px; padding-top: 11px; border-top: 1px solid #e2eef9;
      }
      .cp-btn {
        border: none; border-radius: 9px; padding: 8px 18px;
        font-size: 12.5px; font-weight: 800; cursor: pointer;
      }
      .cp-btn-reset { background: #eef5fc; color: #1e3a5f; border: 1px solid #cbd9e8; }
      .cp-btn-save {
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; box-shadow: 0 6px 14px -6px rgba(2, 132, 199, 0.55);
      }
      .cp-btn-save:disabled { opacity: 0.65; cursor: not-allowed; }
      .cp-status {
        margin-bottom: 10px; padding: 9px 13px; border-radius: 10px;
        font-size: 12.5px; font-weight: 800; display: none;
      }
      .cp-status.ok { display: block; background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
      .cp-status.err { display: block; background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
    `;

    const bodyHtml = `
      <div class="cp-wrap">
        <div id="cpStatus" class="cp-status"></div>

        <div class="cp-grid">
          <div class="cp-card">
            <div class="cp-card-head">
              <span>Change Account Password</span>
              <span>User: ${escapeHtml(user.username || '')}</span>
            </div>
            <div class="cp-card-body">
              <form id="cpForm" autocomplete="off">
                <div class="cp-field">
                  <label class="cp-label" for="cpCurrent">Current Password *</label>
                  <div class="cp-input-wrap">
                    <input id="cpCurrent" type="password" class="cp-input" required placeholder="Enter your current password" />
                    <button type="button" class="cp-eye" data-target="cpCurrent" aria-label="Toggle visibility"><i class="fa fa-eye"></i></button>
                  </div>
                </div>

                <div class="cp-field">
                  <label class="cp-label" for="cpNew">New Password *</label>
                  <div class="cp-input-wrap">
                    <input id="cpNew" type="password" class="cp-input" required maxlength="64" placeholder="Enter new strong password" />
                    <button type="button" class="cp-eye" data-target="cpNew" aria-label="Toggle visibility"><i class="fa fa-eye"></i></button>
                  </div>
                </div>

                <div class="cp-field">
                  <label class="cp-label" for="cpRepeat">Repeat New Password *</label>
                  <div class="cp-input-wrap">
                    <input id="cpRepeat" type="password" class="cp-input" required maxlength="64" placeholder="Re-enter new password" />
                    <button type="button" class="cp-eye" data-target="cpRepeat" aria-label="Toggle visibility"><i class="fa fa-eye"></i></button>
                  </div>
                  <div id="cpMatchHint" class="cp-match-hint"></div>
                </div>

                <div class="cp-actions">
                  <button type="reset" id="cpResetBtn" class="cp-btn cp-btn-reset">Reset</button>
                  <button type="submit" id="cpSaveBtn" class="cp-btn cp-btn-save">Update Password</button>
                </div>
              </form>
            </div>
          </div>

          <div class="cp-card">
            <div class="cp-card-head">
              <span>Password Security Requirements</span>
              <span id="cpScoreBadge" style="font-size:11px;opacity:0.95;">0 / 8 Completed</span>
            </div>
            <div class="cp-card-body">
              <ul class="cp-rules-list" id="cpRulesList">
                <li class="cp-rule-item" data-rule="minMaxLength">
                  <span class="cp-rule-icon">•</span>
                  <span>Minimum 8 and maximum 64 characters</span>
                </li>
                <li class="cp-rule-item" data-rule="uppercase">
                  <span class="cp-rule-icon">•</span>
                  <span>At least one uppercase letter (e.g. A, B, C)</span>
                </li>
                <li class="cp-rule-item" data-rule="lowercase">
                  <span class="cp-rule-icon">•</span>
                  <span>At least one lowercase letter (e.g. a, b, c)</span>
                </li>
                <li class="cp-rule-item" data-rule="number">
                  <span class="cp-rule-icon">•</span>
                  <span>At least one number (e.g. 1, 5, 9)</span>
                </li>
                <li class="cp-rule-item" data-rule="specialChar">
                  <span class="cp-rule-icon">•</span>
                  <span>At least one special character (e.g. @, #, $, !)</span>
                </li>
                <li class="cp-rule-item" data-rule="noSequentialNumbers">
                  <span class="cp-rule-icon">•</span>
                  <span>Sequential numbers not allowed (e.g. 123, 456, 987)</span>
                </li>
                <li class="cp-rule-item" data-rule="noRepeatedNumbers">
                  <span class="cp-rule-icon">•</span>
                  <span>Repeated numbers not allowed (e.g. 111, 222, 999)</span>
                </li>
                <li class="cp-rule-item" data-rule="differentFromCurrent">
                  <span class="cp-rule-icon">•</span>
                  <span>Must be different from current password</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var curEl = document.getElementById('cpCurrent');
          var newEl = document.getElementById('cpNew');
          var repEl = document.getElementById('cpRepeat');
          var form = document.getElementById('cpForm');
          var statusEl = document.getElementById('cpStatus');
          var saveBtn = document.getElementById('cpSaveBtn');
          var resetBtn = document.getElementById('cpResetBtn');
          var matchHint = document.getElementById('cpMatchHint');
          var scoreBadge = document.getElementById('cpScoreBadge');

          document.querySelectorAll('.cp-eye').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var target = document.getElementById(btn.getAttribute('data-target'));
              if (!target) return;
              var isPass = target.type === 'password';
              target.type = isPass ? 'text' : 'password';
              var icon = btn.querySelector('i');
              if (icon) icon.className = isPass ? 'fa fa-eye-slash' : 'fa fa-eye';
            });
          });

          function hasSequentialNumbers(pwd) {
            for (var i = 0; i <= pwd.length - 3; i++) {
              var a = pwd.charCodeAt(i);
              var b = pwd.charCodeAt(i + 1);
              var c = pwd.charCodeAt(i + 2);
              if (a >= 48 && a <= 57 && b >= 48 && b <= 57 && c >= 48 && c <= 57) {
                if ((b - a === 1 && c - b === 1) || (a - b === 1 && b - c === 1)) {
                  return true;
                }
              }
            }
            return false;
          }

          function hasRepeatedNumbers(pwd) {
            return /(\\d)\\1\\1/.test(pwd);
          }

          function updateLiveRules() {
            var pwd = newEl.value || '';
            var cur = curEl.value || '';
            var rep = repEl.value || '';
            var hasInput = pwd.length > 0;

            var checks = {
              minMaxLength: pwd.length >= 8 && pwd.length <= 64,
              uppercase: /[A-Z]/.test(pwd),
              lowercase: /[a-z]/.test(pwd),
              number: /[0-9]/.test(pwd),
              specialChar: /[^A-Za-z0-9\\s]/.test(pwd),
              noSequentialNumbers: hasInput && !hasSequentialNumbers(pwd),
              noRepeatedNumbers: hasInput && !hasRepeatedNumbers(pwd),
              differentFromCurrent: hasInput && (cur.length === 0 ? true : pwd !== cur)
            };

            var passedCount = 0;
            Object.keys(checks).forEach(function (key) {
              var li = document.querySelector('.cp-rule-item[data-rule="' + key + '"]');
              if (!li) return;
              var icon = li.querySelector('.cp-rule-icon');
              li.classList.remove('pass', 'fail');
              if (!hasInput) {
                if (icon) icon.textContent = '•';
                return;
              }
              if (checks[key]) {
                passedCount += 1;
                li.classList.add('pass');
                if (icon) icon.textContent = '✓';
              } else {
                li.classList.add('fail');
                if (icon) icon.textContent = '✕';
              }
            });

            if (scoreBadge) {
              scoreBadge.textContent = passedCount + ' / 8 Completed';
            }

            if (!rep) {
              matchHint.textContent = '';
              matchHint.className = 'cp-match-hint';
            } else if (pwd === rep) {
              matchHint.textContent = '✓ Passwords match';
              matchHint.className = 'cp-match-hint ok';
            } else {
              matchHint.textContent = '✕ Passwords do not match';
              matchHint.className = 'cp-match-hint err';
            }

            return checks;
          }

          curEl.addEventListener('input', updateLiveRules);
          newEl.addEventListener('input', updateLiveRules);
          repEl.addEventListener('input', updateLiveRules);
          resetBtn.addEventListener('click', function () {
            setTimeout(updateLiveRules, 0);
            statusEl.className = 'cp-status';
          });

          function showStatus(msg, isOk) {
            statusEl.textContent = msg;
            statusEl.className = 'cp-status ' + (isOk ? 'ok' : 'err');
          }

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            statusEl.className = 'cp-status';

            var checks = updateLiveRules();
            var allOk = Object.keys(checks).every(function (k) { return checks[k]; });
            if (!curEl.value) {
              showStatus('Please enter your current password.', false);
              return;
            }
            if (!allOk) {
              showStatus('Please satisfy all 8 password security conditions highlighted on the right.', false);
              return;
            }
            if (newEl.value !== repEl.value) {
              showStatus('New password and Repeat new password must match.', false);
              return;
            }

            saveBtn.disabled = true;
            saveBtn.textContent = 'Updating...';

            try {
              var res = await fetch('/api/user/change-password', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  currentPassword: curEl.value,
                  newPassword: newEl.value,
                  confirmPassword: repEl.value
                })
              });
              var data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Failed to update password.');
              }
              form.reset();
              updateLiveRules();
              showStatus(data.message || 'Password updated successfully.', true);
            } catch (err) {
              showStatus(err.message || 'Error updating password.', false);
            } finally {
              saveBtn.disabled = false;
              saveBtn.textContent = 'Update Password';
            }
          });
        })();
      </script>
    `;

    const rawHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Change Password - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--bg-canvas:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%);--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{background:var(--bg-canvas)!important;color:#0f2942;font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    ${extraCss}
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">
    <main class="main-content">
      <div class="container-fluid px-2 pt-2">
        ${bodyHtml}
      </div>
    </main>
  </div>
</div>
${extraScripts}
</body>
</html>`;

    const html = await addPanelChrome(rawHtml, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/extra/change-password',
    });

    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(html);
  }

  async function handleUserChangePassword(request, response, session, input = {}) {
    const currentPassword = String(input.currentPassword || '');
    const newPassword = String(input.newPassword || '');
    const confirmPassword = String(input.confirmPassword || '');

    if (!currentPassword) {
      throw httpError('Current password is required.', 400);
    }
    if (!newPassword) {
      throw httpError('New password is required.', 400);
    }
    if (newPassword !== confirmPassword) {
      throw httpError('New password and Repeat new password do not match.', 400);
    }

    const rules = evaluatePasswordRules(newPassword, currentPassword);
    if (!rules.minMaxLength) {
      throw httpError('Password must be between 8 and 64 characters.', 400);
    }
    if (!rules.uppercase) {
      throw httpError('Password must contain at least one uppercase letter.', 400);
    }
    if (!rules.lowercase) {
      throw httpError('Password must contain at least one lowercase letter.', 400);
    }
    if (!rules.number) {
      throw httpError('Password must contain at least one number.', 400);
    }
    if (!rules.specialChar) {
      throw httpError('Password must contain at least one special character (e.g. @, #, $, !).', 400);
    }
    if (!rules.noSequentialNumbers) {
      throw httpError('Sequential numbers are not allowed in password (e.g. 123, 456, 987).', 400);
    }
    if (!rules.noRepeatedNumbers) {
      throw httpError('Repeated numbers are not allowed in password (e.g. 111, 222, 999).', 400);
    }
    if (!rules.differentFromCurrent) {
      throw httpError('New password must be different from current password.', 400);
    }

    const userRes = await db.query(
      'SELECT id, password_hash, name, username, email, phone_ciphertext FROM users WHERE id = $1 AND role = \'user\' AND deleted_at IS NULL LIMIT 1',
      [session.id],
    );
    if (!userRes.rowCount) {
      throw httpError('User account not found.', 404);
    }

    const currentMatches = await argon2.verify(userRes.rows[0].password_hash, currentPassword).catch(() => false);
    if (!currentMatches) {
      throw httpError('Current password is incorrect.', 400);
    }

    const sameAsStored = await argon2.verify(userRes.rows[0].password_hash, newPassword).catch(() => false);
    if (sameAsStored) {
      throw httpError('New password must be different from current password.', 400);
    }

    const newHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });

    await db.query(
      `UPDATE users
       SET password_hash = $1,
           updated_at = now()
       WHERE id = $2 AND role = 'user' AND deleted_at IS NULL`,
      [newHash, session.id],
    );

    if (typeof sendNotificationEvent === 'function') {
      const uRow = userRes.rows[0];
      let mobile = '';
      if (uRow.phone_ciphertext && typeof decryptMobile === 'function') {
        try { mobile = decryptMobile(uRow.phone_ciphertext); } catch (_) {}
      }
      sendNotificationEvent({
        db,
        decryptServiceConfig,
        eventKey: 'change_password',
        userId: uRow.id,
        userName: uRow.name || uRow.username || 'User',
        recipientMobile: mobile || undefined,
        recipientEmail: uRow.email || undefined,
        params: {
          name: uRow.name || uRow.username || 'User',
          username: uRow.username || '',
          date_time: new Date().toLocaleString('en-IN'),
        },
      }).catch((err) => console.warn('[User Change Password Notification Error]', err.message));
    }

    sendJson(response, 200, {
      ok: true,
      message: 'Password updated successfully.',
    });
  }

  return {
    sendUserChangePasswordPage,
    handleUserChangePassword,
    evaluatePasswordRules,
  };
};
