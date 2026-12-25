'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

/**
 * User Panel Notifications Page (`/extra/notifications`).
 * Configures User Low Balance Alert preferences:
 *   - Channel selection: WhatsApp, Email, or Both (or disabled if neither selected)
 *   - User-defined Low Balance Alert Amount (₹) e.g. 1000 / 500 / 250
 *   - Displays existing Admin-configured thresholds (`firstAlert`, `secondAlert`, `thirdAlert`)
 */
module.exports = function createUserNotificationsPage({
  db,
  decryptMobile,
  formatMinorUnits,
  getGeneralSettings,
  sendJson,
  httpError,
}) {
  function parseUserAlertAmounts(rawInput) {
    if (Array.isArray(rawInput)) {
      const parsed = rawInput.map((v) => Number(v));
      if (parsed.some((v) => !Number.isFinite(v) || v <= 0 || v > 100_000_000)) {
        throw httpError('All low balance alert amounts must be valid numbers greater than 0.', 400);
      }
      const uniqueSorted = Array.from(new Set(parsed.map((v) => Math.round(v * 100) / 100))).sort((a, b) => b - a);
      if (uniqueSorted.length > 10) {
        throw httpError('Maximum 10 low balance alert levels are allowed.', 400);
      }
      return uniqueSorted;
    }

    const text = String(rawInput === undefined || rawInput === null ? '' : rawInput).trim();
    if (!text || text === '0') return [];

    const parts = text.split('/').map((s) => s.trim()).filter((s) => s !== '');
    if (!parts.length) return [];
    if (parts.length > 10) {
      throw httpError('Maximum 10 low balance alert levels are allowed.', 400);
    }

    const values = [];
    for (const part of parts) {
      if (!/^\d+(?:\.\d{1,2})?$/.test(part)) {
        throw httpError(`Invalid alert amount "${part}". Enter single amount (e.g. 500) or multiple amounts separated by "/" (e.g. 1000/500/250).`, 400);
      }
      const num = Math.round(Number(part) * 100) / 100;
      if (!Number.isFinite(num) || num <= 0 || num > 100_000_000) {
        throw httpError('Each low balance alert amount must be greater than 0.', 400);
      }
      values.push(num);
    }

    return Array.from(new Set(values)).sort((a, b) => b - a);
  }

  function resolveStoredUserAmounts(alerts) {
    if (!alerts || typeof alerts !== 'object') return [];
    if (alerts.userCustomized || Array.isArray(alerts.userAmounts)) {
      if (Array.isArray(alerts.userAmounts)) {
        return alerts.userAmounts
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n > 0)
          .sort((a, b) => b - a);
      }
      if (alerts.userAmountText && String(alerts.userAmountText).trim()) {
        try {
          return parseUserAlertAmounts(alerts.userAmountText);
        } catch (_) {}
      }
      if (Number(alerts.userAmount) > 0) {
        return [Number(alerts.userAmount)];
      }
      return [];
    }

    // Default to alert levels set by Admin during user creation until user modifies them
    const adminDefaults = [alerts.firstAlert, alerts.secondAlert, alerts.thirdAlert]
      .flatMap((v) => {
        try {
          return parseUserAlertAmounts(v);
        } catch (_) {
          return [];
        }
      });
    if (adminDefaults.length > 0) {
      return Array.from(new Set(adminDefaults)).sort((a, b) => b - a);
    }

    if (Number(alerts.userAmount) > 0) {
      return [Number(alerts.userAmount)];
    }
    return [];
  }

  async function ensureNotificationColumns() {
    await db.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS low_balance_alerts JSONB DEFAULT '{}'::jsonb;
    `).catch(() => {});
  }

  function resolveWhatsAppTarget(row) {
    const wa = String(row.whatsapp_number || '').trim();
    if (wa) return wa;
    if (row.phone_ciphertext && typeof decryptMobile === 'function') {
      try {
        const mob = String(decryptMobile(row.phone_ciphertext) || '').trim();
        if (mob) return mob;
      } catch (_) {}
    }
    return String(row.username || '').trim();
  }

  async function sendUserNotificationsPage(user, response) {
    await ensureNotificationColumns();

    const [userRes, genSettings] = await Promise.all([
      db.query(
        `SELECT u.id, u.username, u.name, u.email, u.phone_ciphertext, u.whatsapp_number,
                u.low_balance_alerts, COALESCE(w.balance_minor, 0) AS balance_minor
         FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
         WHERE u.id = $1 AND u.deleted_at IS NULL
         LIMIT 1`,
        [user.id],
      ),
      typeof getGeneralSettings === 'function' ? getGeneralSettings().catch(() => ({})) : Promise.resolve({}),
    ]);

    if (!userRes.rowCount) {
      throw httpError('User account not found.', 404);
    }

    const row = userRes.rows[0];
    const alerts = row.low_balance_alerts && typeof row.low_balance_alerts === 'object'
      ? row.low_balance_alerts
      : {};
    const walletBalText = typeof formatMinorUnits === 'function'
      ? formatMinorUnits(row.balance_minor || 0)
      : (Number(row.balance_minor || 0) / 100).toFixed(2);

    const waTarget = resolveWhatsAppTarget(row);
    const emailTarget = String(row.email || '').trim();

    const notifyWhatsapp = Boolean(alerts.notifyWhatsapp);
    const notifyEmail = Boolean(alerts.notifyEmail);
    const userAmounts = resolveStoredUserAmounts(alerts);
    const userAmountInputText = String(
      alerts.userCustomized ? (alerts.userAmountText || '') : (userAmounts.length ? userAmounts.join('/') : ''),
    );

    const activeChannels = [
      notifyWhatsapp ? 'WhatsApp' : '',
      notifyEmail ? 'Email' : '',
    ].filter(Boolean);
    const activeSummary = activeChannels.length && userAmounts.length > 0
      ? `Active: ${userAmounts.map((a) => '₹' + a).join(' / ')} via ${activeChannels.join(' + ')}`
      : (userAmounts.length > 0 ? `Default Alert Levels: ${userAmounts.map((a) => '₹' + a).join(' / ')} (Select Channel)` : 'No Alert Levels Configured');

    const userLevelRowsHtml = userAmounts.length > 0
      ? userAmounts.map((amt, idx) => `
          <tr>
            <td class="nf-admin-k">Alert Level ${idx + 1} (${escapeHtml(activeChannels.join(' + ') || 'Select Channel')})</td>
            <td class="nf-admin-v">₹${escapeHtml(Number(amt).toFixed(2))}</td>
          </tr>`).join('')
      : `<tr><td class="nf-admin-k">Alert Levels</td><td class="nf-admin-v">Not Set</td></tr>`;

    const extraCss = `
      .nf-wrap { width: 100%; padding: 0; }
      .nf-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
        gap: 11px;
        align-items: start;
      }
      @media (max-width: 960px) { .nf-grid { grid-template-columns: 1fr; } }

      .nf-card {
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
        overflow: hidden;
        margin-bottom: 10px;
      }
      .nf-card-head {
        padding: 8px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        font-size: 13px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .nf-card-body { padding: 13px 15px; }

      .nf-top-strip {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 10px; margin-bottom: 11px;
        background: linear-gradient(135deg, #f8fbff, #edf5fe);
        border: 1px solid #d5e5f5; border-radius: 11px; padding: 10px 13px;
      }
      .nf-bal-val { font-size: 18px; font-weight: 900; color: #0f2942; }
      .nf-bal-lbl { font-size: 10.5px; font-weight: 800; color: #5b7896; text-transform: uppercase; }
      .nf-pill-badge {
        padding: 4px 11px; border-radius: 99px; font-size: 11.5px; font-weight: 800;
        background: ${activeChannels.length && userAmounts.length > 0 ? '#dcfce7' : '#fef3c7'};
        color: ${activeChannels.length && userAmounts.length > 0 ? '#166534' : '#92400e'};
        border: 1px solid ${activeChannels.length && userAmounts.length > 0 ? '#bbf7d0' : '#fde68a'};
      }

      .nf-sec-title {
        font-size: 11.5px; font-weight: 800; color: #274463;
        text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 7px;
      }

      .nf-channels {
        display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px;
      }
      @media (max-width: 560px) { .nf-channels { grid-template-columns: 1fr; } }

      .nf-chan-btn {
        appearance: none; text-align: left; cursor: pointer;
        border-radius: 11px; padding: 11px 13px;
        border: 2px solid #cbd9e8;
        background: linear-gradient(180deg, #ffffff, #f3f8fe);
        transition: all 0.16s ease;
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
      }
      .nf-chan-btn:hover { border-color: #38bdf8; }
      .nf-chan-btn.active {
        border-color: #0284c7;
        background: linear-gradient(135deg, #e0f2fe, #f0f9ff);
        box-shadow: 0 8px 18px -10px rgba(2, 132, 199, 0.45);
      }
      .nf-chan-title { font-size: 13.5px; font-weight: 800; color: #0f2942; display: block; }
      .nf-chan-sub { font-size: 11.5px; font-weight: 600; color: #47627e; display: block; margin-top: 2px; word-break: break-all; }
      .nf-chan-state {
        padding: 3px 9px; border-radius: 99px; font-size: 10.5px; font-weight: 800; flex-shrink: 0;
        background: #e2e8f0; color: #475569;
      }
      .nf-chan-btn.active .nf-chan-state { background: #0284c7; color: #fff; }

      .nf-amt-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .nf-amt-input {
        width: 100%;
        border-radius: 9px; border: 1.5px solid #cbd9e8; background: #fff;
        color: #0f2942; font-size: 14.5px; font-weight: 800; padding: 8px 12px; outline: none;
        letter-spacing: 0.02em;
      }
      .nf-amt-input:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14); }
      .nf-admin-subhead td {
        background: #f0f7ff; font-size: 10.5px; font-weight: 800; color: #0369a1;
        text-transform: uppercase; letter-spacing: 0.04em; padding: 6px 10px;
      }
      .nf-hint { font-size: 11.5px; font-weight: 600; color: #5b7896; margin-top: 6px; }

      .nf-admin-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .nf-admin-table td { padding: 8px 10px; border-bottom: 1px solid #e4eef8; }
      .nf-admin-table tr:last-child td { border-bottom: none; }
      .nf-admin-k { font-weight: 700; color: #365270; }
      .nf-admin-v { font-weight: 900; color: #0f2942; text-align: right; }

      .nf-actions {
        display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 14px;
        padding-top: 11px; border-top: 1px solid #e2eef9;
      }
      .nf-btn-save {
        border: none; border-radius: 9px; padding: 8px 20px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; font-size: 12.5px; font-weight: 800; cursor: pointer;
        box-shadow: 0 6px 14px -6px rgba(2, 132, 199, 0.55);
      }
      .nf-status {
        margin-bottom: 10px; padding: 9px 13px; border-radius: 10px;
        font-size: 12.5px; font-weight: 800; display: none;
      }
      .nf-status.ok { display: block; background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
      .nf-status.err { display: block; background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
    `;

    const bodyHtml = `
      <div class="nf-wrap">
        <div id="nfStatus" class="nf-status"></div>

        <div class="nf-top-strip">
          <div>
            <span class="nf-bal-lbl">Current Wallet Balance</span>
            <div class="nf-bal-val">₹${escapeHtml(walletBalText)}</div>
          </div>
          <span id="nfSummaryBadge" class="nf-pill-badge">${escapeHtml(activeSummary)}</span>
        </div>

        <div class="nf-grid">
          <div class="nf-card">
            <div class="nf-card-head">
              <span>Low Balance Alert Settings</span>
              <span>WhatsApp / Email / Both</span>
            </div>
            <div class="nf-card-body">
              <form id="nfForm">
                <div class="nf-sec-title">1. Choose Notification Channel(s)</div>
                <div class="nf-channels">
                  <button type="button" id="btnChanWhatsapp" class="nf-chan-btn ${notifyWhatsapp ? 'active' : ''}" data-active="${notifyWhatsapp ? '1' : '0'}">
                    <div>
                      <span class="nf-chan-title">WhatsApp Alert</span>
                      <span class="nf-chan-sub">${escapeHtml(waTarget || 'No WhatsApp/Mobile set')}</span>
                    </div>
                    <span class="nf-chan-state">${notifyWhatsapp ? 'ON' : 'OFF'}</span>
                  </button>

                  <button type="button" id="btnChanEmail" class="nf-chan-btn ${notifyEmail ? 'active' : ''}" data-active="${notifyEmail ? '1' : '0'}">
                    <div>
                      <span class="nf-chan-title">Email Alert</span>
                      <span class="nf-chan-sub">${escapeHtml(emailTarget || 'No Email set')}</span>
                    </div>
                    <span class="nf-chan-state">${notifyEmail ? 'ON' : 'OFF'}</span>
                  </button>
                </div>

                <div class="nf-sec-title">2. Set Low Balance Alert Amount (₹)</div>
                <div class="nf-amt-row">
                  <input
                    id="nfAmount"
                    type="text"
                    inputmode="text"
                    class="nf-amt-input"
                    placeholder="e.g. 1000/500/250 or 500"
                    value="${escapeHtml(userAmountInputText)}"
                    autocomplete="off"
                  />
                </div>
                <div class="nf-hint">
                  Enter a single amount (e.g. <code>500</code>) or multiple amounts separated by <code>/</code> (e.g. <code>1000/500/250</code>). An alert will be sent automatically whenever your wallet balance hits or drops to any of these levels. Leave blank or enter <code>0</code> to disable.
                </div>

                <div class="nf-actions">
                  <button type="submit" id="nfSaveBtn" class="nf-btn-save">Save Notification Settings</button>
                </div>
              </form>
            </div>
          </div>

          <div class="nf-card">
            <div class="nf-card-head"><span>Set Alert Levels</span></div>
            <div class="nf-card-body">
              <table class="nf-admin-table">
                <tbody id="nfUserLevelsBody">
                  ${userLevelRowsHtml}
                </tbody>
              </table>
              <div class="nf-hint" style="margin-top:10px;">
                These active alert levels trigger automatically on your selected channel(s) as your wallet balance reaches each threshold. Any changes saved here update the active levels for both User and Admin views.
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var btnWa = document.getElementById('btnChanWhatsapp');
          var btnEm = document.getElementById('btnChanEmail');
          var amtEl = document.getElementById('nfAmount');
          var form = document.getElementById('nfForm');
          var statusEl = document.getElementById('nfStatus');
          var saveBtn = document.getElementById('nfSaveBtn');
          var summaryBadge = document.getElementById('nfSummaryBadge');
          var userLevelsBody = document.getElementById('nfUserLevelsBody');

          function toggleChannel(btn) {
            var active = btn.getAttribute('data-active') === '1';
            var next = !active;
            btn.setAttribute('data-active', next ? '1' : '0');
            btn.classList.toggle('active', next);
            var st = btn.querySelector('.nf-chan-state');
            if (st) st.textContent = next ? 'ON' : 'OFF';
          }

          btnWa.addEventListener('click', function () { toggleChannel(btnWa); });
          btnEm.addEventListener('click', function () { toggleChannel(btnEm); });

          function renderUserLevelsTable(amounts, channels) {
            if (!userLevelsBody) return;
            userLevelsBody.innerHTML = '';
            if (!amounts || !amounts.length) {
              var emptyTr = document.createElement('tr');
              var kTd = document.createElement('td');
              kTd.className = 'nf-admin-k';
              kTd.textContent = 'Alert Levels';
              var vTd = document.createElement('td');
              vTd.className = 'nf-admin-v';
              vTd.textContent = 'Not Set';
              emptyTr.appendChild(kTd);
              emptyTr.appendChild(vTd);
              userLevelsBody.appendChild(emptyTr);
              return;
            }
            var chanLabel = channels.length ? channels.join(' + ') : 'Select Channel';
            amounts.forEach(function (amt, idx) {
              var tr = document.createElement('tr');
              var tdK = document.createElement('td');
              tdK.className = 'nf-admin-k';
              tdK.textContent = 'Alert Level ' + (idx + 1) + ' (' + chanLabel + ')';
              var tdV = document.createElement('td');
              tdV.className = 'nf-admin-v';
              tdV.textContent = '₹' + Number(amt).toFixed(2);
              tr.appendChild(tdK);
              tr.appendChild(tdV);
              userLevelsBody.appendChild(tr);
            });
          }

          function showStatus(msg, isOk) {
            statusEl.textContent = msg;
            statusEl.className = 'nf-status ' + (isOk ? 'ok' : 'err');
          }

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            statusEl.className = 'nf-status';
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';

            var notifyWhatsapp = btnWa.getAttribute('data-active') === '1';
            var notifyEmail = btnEm.getAttribute('data-active') === '1';
            var userAmountText = String(amtEl.value || '').trim();

            try {
              var res = await fetch('/api/user/notifications', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  notifyWhatsapp: notifyWhatsapp,
                  notifyEmail: notifyEmail,
                  userAmountText: userAmountText
                })
              });
              var data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Failed to save notification settings.');
              }
              var ch = [];
              if (data.settings.notifyWhatsapp) ch.push('WhatsApp');
              if (data.settings.notifyEmail) ch.push('Email');
              var savedAmounts = Array.isArray(data.settings.userAmounts) ? data.settings.userAmounts : [];
              amtEl.value = data.settings.userAmountText || '';
              renderUserLevelsTable(savedAmounts, ch);
              if (ch.length && savedAmounts.length > 0) {
                summaryBadge.textContent = 'Active: ' + savedAmounts.map(function (a) { return '₹' + a; }).join(' / ') + ' via ' + ch.join(' + ');
                summaryBadge.style.background = '#dcfce7';
                summaryBadge.style.color = '#166534';
                summaryBadge.style.borderColor = '#bbf7d0';
              } else {
                summaryBadge.textContent = 'User Custom Alert Disabled';
                summaryBadge.style.background = '#fef3c7';
                summaryBadge.style.color = '#92400e';
                summaryBadge.style.borderColor = '#fde68a';
              }
              showStatus(data.message || 'Notification settings saved successfully.', true);
            } catch (err) {
              showStatus(err.message || 'Error saving settings.', false);
            } finally {
              saveBtn.disabled = false;
              saveBtn.textContent = 'Save Notification Settings';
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
  <title>Notifications Settings - API User Panel</title>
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
      currentPath: '/extra/notifications',
    });

    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(html);
  }

  async function handleSaveUserNotifications(request, response, session, input = {}) {
    await ensureNotificationColumns();

    const notifyWhatsapp = Boolean(input.notifyWhatsapp);
    const notifyEmail = Boolean(input.notifyEmail);
    const rawInput = input.userAmountText !== undefined ? input.userAmountText : input.userAmount;
    const userAmounts = parseUserAlertAmounts(rawInput);

    if ((notifyWhatsapp || notifyEmail) && userAmounts.length === 0) {
      throw httpError('Please enter at least one Low Balance Alert Amount greater than 0 (e.g. 500 or 1000/500/250) when enabling WhatsApp or Email alerts.', 400);
    }

    const curRes = await db.query(
      'SELECT low_balance_alerts FROM users WHERE id = $1 AND role = \'user\' AND deleted_at IS NULL LIMIT 1',
      [session.id],
    );
    if (!curRes.rowCount) {
      throw httpError('User account not found.', 404);
    }

    const existing = curRes.rows[0].low_balance_alerts && typeof curRes.rows[0].low_balance_alerts === 'object'
      ? curRes.rows[0].low_balance_alerts
      : {};

    const updatedAlerts = {
      firstAlert: userAmounts[0] !== undefined ? String(userAmounts[0]) : '',
      secondAlert: userAmounts[1] !== undefined ? String(userAmounts[1]) : '',
      thirdAlert: userAmounts[2] !== undefined ? String(userAmounts[2]) : '',
      userCustomized: true,
      userEnabled: (notifyWhatsapp || notifyEmail) && userAmounts.length > 0,
      userAmount: userAmounts.length > 0 ? userAmounts[0] : 0,
      userAmounts,
      userAmountText: userAmounts.join('/'),
      notifyWhatsapp,
      notifyEmail,
    };

    await db.query(
      `UPDATE users
       SET low_balance_alerts = $1::jsonb,
           updated_at = now()
       WHERE id = $2 AND role = 'user' AND deleted_at IS NULL`,
      [JSON.stringify(updatedAlerts), session.id],
    );

    sendJson(response, 200, {
      ok: true,
      message: 'Low balance notification settings saved successfully.',
      settings: updatedAlerts,
    });
  }

  return {
    sendUserNotificationsPage,
    handleSaveUserNotifications,
  };
};
