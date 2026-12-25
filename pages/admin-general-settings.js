'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { clearPolicyCache } = require('../lib/wallet-helper');

const ALLOWED_DECIMALS = [2, 3, 4];

function buildDefaultGeneralSettings() {
  return {
    loginOtpEnabled: false,
    autoSuccessEnabled: false,
    autoSuccessMinutes: 2,
    fetchOperatorApiEnabled: false,
    autoFetchOperatorMobileEnabled: false,
    acceptWrongOperatorEnabled: false,
    showMarginEnabled: true,
    returnMarginApiResponseEnabled: false,
    showSpecialMarginEnabled: true,
    customMarginEnabled: true,
    askOtpAfterDays: 15,
    decimalPoints: 2,
    instantResponseEnabled: true,
    instantResponseSeconds: 60,
    complainAcceptAfterEnabled: false,
    complainAcceptMode: 'instant',
    complainAcceptValue: 0,
    complainAcceptUnit: 'minutes',
    complainMaxAgeEnabled: true,
    complainMaxAgeDays: 90,
    notifyPendingTxnEnabled: true,
    notifyPendingTxnMinutes: 2,
    stopRehitAfterEnabled: true,
    stopRehitAfterMinutes: 10,
    stopSameNumberAmountEnabled: true,
    stopSameNumberAmountMinutes: 2,
    liveRechargeRefreshSeconds: 10,
    goodMorningMsgTime: '08:00',
  };
}

/**
 * Admin Panel General Settings Page (`/admin/settings/general`).
 * Matches the Frosted Ice-Blue 3D Dashboard Theme, with zero duplicate fields
 * and no Company Contact fields (which live in Website Settings).
 */
module.exports = function createAdminGeneralSettingsPage({
  db,
  encryptServiceConfig,
  decryptServiceConfig,
  invalidateGeneralSettingsCache,
  sendJson,
  httpError,
}) {
  async function loadCurrentGeneralSettings() {
    const defaults = buildDefaultGeneralSettings();
    try {
      const res = await db.query(
        "SELECT is_enabled, config_ciphertext FROM admin_service_settings WHERE service_key = 'general' LIMIT 1",
      );
      if (res.rowCount > 0 && res.rows[0].config_ciphertext && typeof decryptServiceConfig === 'function') {
        const stored = decryptServiceConfig(res.rows[0].config_ciphertext) || {};
        return { ...defaults, ...stored };
      }
    } catch (_) {}
    return defaults;
  }

  async function sendAdminGeneralSettingsPage(admin, response) {
    const cfg = await loadCurrentGeneralSettings();

    const complainSelectValue = cfg.complainAcceptMode === 'delay' && Number(cfg.complainAcceptValue) > 0
      ? String(
        cfg.complainAcceptUnit === 'seconds'
          ? Math.max(1, Math.round(Number(cfg.complainAcceptValue) / 60))
          : Number(cfg.complainAcceptValue),
      )
      : 'instant';

    const sameNumMinutesValue = cfg.stopSameNumberAmountEnabled
      ? Number(cfg.stopSameNumberAmountMinutes || 2)
      : 0;

    const liveRefreshSecVal = Math.max(2, Math.min(300, parseInt(cfg.liveRechargeRefreshSeconds, 10) || 10));
    const goodMorningTimeVal = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(cfg.goodMorningMsgTime || '').trim())
      ? String(cfg.goodMorningMsgTime).trim()
      : '08:00';

    const renderSwitchRow = ({ id, label, checked, hint = '', extraHtml = '' }) => `
      <div class="gs-row">
        <div class="gs-lbl-col">
          <label class="gs-lbl" for="${escapeHtml(id)}">${escapeHtml(label)} :</label>
          ${hint ? `<span class="gs-hint">${escapeHtml(hint)}</span>` : ''}
        </div>
        <div class="gs-ctrl-col">
          <label class="gs-switch">
            <input type="checkbox" id="${escapeHtml(id)}" ${checked ? 'checked' : ''}>
            <span class="gs-slider"></span>
          </label>
          <span class="gs-yn ${checked ? 'yes' : 'no'}" id="${escapeHtml(id)}_yn">${checked ? 'Yes' : 'No'}</span>
          ${extraHtml}
        </div>
      </div>`;

    const renderSelectRow = ({ id, label, options, selectedValue, inlineNote = '' }) => `
      <div class="gs-row">
        <div class="gs-lbl-col">
          <label class="gs-lbl" for="${escapeHtml(id)}">${escapeHtml(label)} :</label>
        </div>
        <div class="gs-ctrl-col">
          <select id="${escapeHtml(id)}" class="gs-select">
            ${options.map((opt) => {
              const sel = String(opt.value) === String(selectedValue) ? ' selected' : '';
              return `<option value="${escapeHtml(opt.value)}"${sel}>${escapeHtml(opt.label)}</option>`;
            }).join('')}
          </select>
          ${inlineNote ? `<span class="gs-note">${escapeHtml(inlineNote)}</span>` : ''}
        </div>
      </div>`;

    const extraCss = `
      .gs-wrap { width: 100%; padding: 0; }
      .gs-alert {
        display: none; padding: 8px 13px; border-radius: 10px;
        font-size: 12px; font-weight: 800; margin-bottom: 9px;
      }
      .gs-alert.show { display: flex; align-items: center; justify-content: space-between; }
      .gs-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .gs-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .gs-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 11px;
        align-items: start;
      }
      @media (max-width: 980px) { .gs-grid { grid-template-columns: 1fr; } }

      .gs-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .gs-card-head {
        padding: 8px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        font-size: 12.5px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .gs-list { padding: 4px 14px 6px; }

      .gs-row {
        display: grid;
        grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
        align-items: center;
        gap: 10px;
        padding: 7px 0;
        border-bottom: 1px solid #e3eef8;
      }
      .gs-row:last-child { border-bottom: none; }
      @media (max-width: 560px) {
        .gs-row { grid-template-columns: 1fr; gap: 5px; }
      }

      .gs-lbl-col { text-align: right; padding-right: 4px; }
      @media (max-width: 560px) { .gs-lbl-col { text-align: left; } }
      .gs-lbl {
        display: block; margin: 0;
        font-size: 12px; font-weight: 700; color: #1b3654;
      }
      .gs-hint {
        display: block; font-size: 10px; font-weight: 600; color: #64748b;
      }

      .gs-ctrl-col {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .gs-switch {
        position: relative; display: inline-block; width: 38px; height: 20px; margin: 0; cursor: pointer; flex-shrink: 0;
      }
      .gs-switch input { opacity: 0; width: 0; height: 0; }
      .gs-slider {
        position: absolute; inset: 0; border-radius: 99px;
        background: #cbd5e1; transition: 0.2s ease;
        box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.16);
      }
      .gs-slider::before {
        content: ""; position: absolute; left: 2.5px; top: 2.5px;
        width: 15px; height: 15px; border-radius: 50%; background: #fff;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.25); transition: 0.2s ease;
      }
      .gs-switch input:checked + .gs-slider {
        background: linear-gradient(135deg, #10b981, #059669);
      }
      .gs-switch input:checked + .gs-slider::before {
        transform: translateX(18px);
      }
      .gs-yn {
        font-size: 11.5px; font-weight: 800; min-width: 26px;
      }
      .gs-yn.yes { color: #047857; }
      .gs-yn.no { color: #64748b; }

      .gs-mini-box {
        display: inline-flex; align-items: center; gap: 4px;
        background: #eef6ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 2px 6px;
      }
      .gs-mini-box label {
        font-size: 10px; font-weight: 800; color: #0369a1; margin: 0; white-space: nowrap;
      }
      .gs-mini-input {
        width: 48px; height: 22px; border: 1px solid #cbd9e8; border-radius: 6px;
        text-align: center; font-size: 11.5px; font-weight: 800; color: #0f2942; background: #fff; outline: none;
      }
      .gs-mini-input:focus { border-color: #0284c7; }

      .gs-select {
        min-width: 155px; max-width: 100%; height: 29px;
        padding: 3px 10px; font-size: 12px; font-weight: 700; color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f1f7fd 100%);
        border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
        box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.05);
      }
      .gs-select:focus {
        border-color: #0284c7;
        box-shadow: 0 0 0 2.5px rgba(2, 132, 199, 0.16);
      }
      .gs-note { font-size: 10.5px; font-weight: 700; color: #64748b; font-style: italic; }

      .gs-footer {
        margin-top: 10px; padding: 9px 14px;
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .gs-btn-save {
        border: none; border-radius: 9px; padding: 8px 20px;
        background: linear-gradient(135deg, #059669, #047857);
        color: #fff; font-size: 12px; font-weight: 800; cursor: pointer;
        box-shadow: 0 6px 14px -6px rgba(5, 150, 105, 0.5);
      }
      .gs-btn-save:disabled { opacity: 0.65; cursor: not-allowed; }
      .gs-btn-reset {
        border: 1px solid #cbd9e8; border-radius: 9px; padding: 8px 16px;
        background: #eef5fc; color: #1e3a5f; font-size: 12px; font-weight: 800; cursor: pointer;
      }
    `;

    const autoSuccessMinutesHtml = `
      <div class="gs-mini-box" id="autoSuccessMinWrap" style="${cfg.autoSuccessEnabled ? '' : 'opacity:0.55;'}">
        <label for="autoSuccessMinutes">After</label>
        <input type="number" id="autoSuccessMinutes" class="gs-mini-input" min="1" max="120" value="${escapeHtml(String(cfg.autoSuccessMinutes || 2))}">
        <label for="autoSuccessMinutes">Min</label>
      </div>`;

    const bodyHtml = `
      <div class="gs-wrap">
        <div id="gsAlert" class="gs-alert" role="status" aria-live="polite"></div>

        <form id="generalSettingsForm" autocomplete="off">
          <div class="gs-grid">
            <section class="gs-card" aria-label="Security, Operator and Margin Toggles">
              <div class="gs-card-head">
                <span><i class="fa fa-sliders mr-1"></i> General Switches &amp; Operator Rules</span>
                <span style="font-size:10.5px;opacity:0.9;">Live Controls</span>
              </div>
              <div class="gs-list">
                ${renderSwitchRow({
                  id: 'loginOtpEnabled',
                  label: 'Login OTP',
                  hint: 'OTP verification for portal logins',
                  checked: Boolean(cfg.loginOtpEnabled),
                })}
                ${renderSwitchRow({
                  id: 'autoSuccessEnabled',
                  label: 'Auto Success',
                  hint: 'Auto-success pending txns after set minutes; reconciles on backend callback',
                  checked: Boolean(cfg.autoSuccessEnabled),
                  extraHtml: autoSuccessMinutesHtml,
                })}
                ${renderSwitchRow({
                  id: 'fetchOperatorApiEnabled',
                  label: 'Fetch Operator (For API User)',
                  hint: 'Plan API lookup in API User Panel & Recharge API',
                  checked: Boolean(cfg.fetchOperatorApiEnabled),
                })}
                ${renderSwitchRow({
                  id: 'autoFetchOperatorMobileEnabled',
                  label: 'Auto Fetch Operator (Mobile)',
                  hint: 'Phase-2 Mobile App operator auto-fetch setting',
                  checked: Boolean(cfg.autoFetchOperatorMobileEnabled),
                })}
                ${renderSwitchRow({
                  id: 'acceptWrongOperatorEnabled',
                  label: 'Accept Wrong Operator (Mobile)',
                  hint: 'Active when Plan API configured; OFF returns "wrong operator"',
                  checked: Boolean(cfg.acceptWrongOperatorEnabled),
                })}
                ${renderSwitchRow({
                  id: 'showMarginEnabled',
                  label: 'Show Margin',
                  checked: cfg.showMarginEnabled !== false,
                })}
                ${renderSwitchRow({
                  id: 'returnMarginApiResponseEnabled',
                  label: 'Return Margin (API Response)',
                  checked: Boolean(cfg.returnMarginApiResponseEnabled),
                })}
                ${renderSwitchRow({
                  id: 'showSpecialMarginEnabled',
                  label: 'Show Special Margin',
                  checked: cfg.showSpecialMarginEnabled !== false,
                })}
                ${renderSwitchRow({
                  id: 'customMarginEnabled',
                  label: 'Custom Margin',
                  checked: cfg.customMarginEnabled !== false,
                })}
              </div>
            </section>

            <section class="gs-card" aria-label="Timing, OTP, Decimal and Complaint Limits">
              <div class="gs-card-head">
                <span><i class="fa fa-clock-o mr-1"></i> Timing, OTP, Decimal &amp; Complain Rules</span>
                <span style="font-size:10.5px;opacity:0.9;">System Limits</span>
              </div>
              <div class="gs-list">
                ${renderSelectRow({
                  id: 'askOtpAfterDays',
                  label: 'Ask OTP After (Days)',
                  selectedValue: Number(cfg.askOtpAfterDays ?? 15),
                  options: [
                    { value: 0, label: '0 (Every Login)' },
                    { value: 1, label: '1' },
                    { value: 3, label: '3' },
                    { value: 7, label: '7' },
                    { value: 15, label: '15' },
                    { value: 30, label: '30' },
                    { value: 60, label: '60' },
                    { value: 90, label: '90' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'decimalPoints',
                  label: 'Decimal Points',
                  selectedValue: Number(cfg.decimalPoints || 2),
                  options: [
                    { value: 2, label: '2' },
                    { value: 3, label: '3' },
                    { value: 4, label: '4' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'instantResponseSeconds',
                  label: 'Instant Response Time',
                  selectedValue: Number(cfg.instantResponseSeconds || 60),
                  options: [
                    { value: 15, label: '15 Sec' },
                    { value: 30, label: '30 Sec' },
                    { value: 45, label: '45 Sec' },
                    { value: 60, label: '60 Sec' },
                    { value: 90, label: '90 Sec' },
                    { value: 120, label: '120 Sec' },
                    { value: 180, label: '180 Sec' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'complainAcceptAfter',
                  label: 'Complain Accept After',
                  selectedValue: complainSelectValue,
                  options: [
                    { value: 'instant', label: 'Instant' },
                    { value: '1', label: '1 Minute' },
                    { value: '2', label: '2 Minutes' },
                    { value: '5', label: '5 Minutes' },
                    { value: '10', label: '10 Minutes' },
                    { value: '15', label: '15 Minutes' },
                    { value: '30', label: '30 Minutes' },
                    { value: '60', label: '60 Minutes' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'complainMaxAgeDays',
                  label: 'Do not Accept Complain After',
                  selectedValue: Number(cfg.complainMaxAgeDays || 90),
                  options: [
                    { value: 1, label: '1 Day' },
                    { value: 3, label: '3 Days' },
                    { value: 7, label: '7 Days' },
                    { value: 15, label: '15 Days' },
                    { value: 30, label: '30 Days' },
                    { value: 60, label: '60 Days' },
                    { value: 90, label: '90 Days' },
                    { value: 180, label: '180 Days' },
                    { value: 365, label: '365 Days' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'notifyPendingTxnMinutes',
                  label: 'Notify Pending Txn After',
                  selectedValue: Number(cfg.notifyPendingTxnMinutes || 2),
                  options: [
                    { value: 1, label: '1 Minute' },
                    { value: 2, label: '2 Minutes' },
                    { value: 5, label: '5 Minutes' },
                    { value: 10, label: '10 Minutes' },
                    { value: 15, label: '15 Minutes' },
                    { value: 30, label: '30 Minutes' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'stopRehitAfterMinutes',
                  label: 'Stop Rehit After',
                  selectedValue: Number(cfg.stopRehitAfterMinutes || 10),
                  options: [
                    { value: 1, label: '1 Minute' },
                    { value: 2, label: '2 Minutes' },
                    { value: 3, label: '3 Minutes' },
                    { value: 5, label: '5 Minutes' },
                    { value: 10, label: '10 Minutes' },
                    { value: 15, label: '15 Minutes' },
                    { value: 30, label: '30 Minutes' },
                  ],
                })}
                ${renderSelectRow({
                  id: 'stopSameNumberAmountMinutes',
                  label: 'Stop Same Number/Amount for',
                  selectedValue: sameNumMinutesValue,
                  inlineNote: '*For success/failed txn',
                  options: [
                    { value: 0, label: 'Off' },
                    { value: 1, label: '1 Minute' },
                    { value: 2, label: '2 Minutes' },
                    { value: 3, label: '3 Minutes' },
                    { value: 5, label: '5 Minutes' },
                    { value: 10, label: '10 Minutes' },
                    { value: 15, label: '15 Minutes' },
                    { value: 30, label: '30 Minutes' },
                  ],
                })}
                <div class="gs-row">
                  <div class="gs-lbl-col">
                    <label class="gs-lbl" for="liveRechargeRefreshSeconds">Set Live Recharge :</label>
                    <span class="gs-hint">Auto-refresh interval for Live Recharge page</span>
                  </div>
                  <div class="gs-ctrl-col">
                    <div class="gs-mini-box">
                      <label for="liveRechargeRefreshSeconds">Every</label>
                      <input type="number" id="liveRechargeRefreshSeconds" class="gs-mini-input" min="2" max="300" value="${escapeHtml(String(liveRefreshSecVal))}">
                      <label for="liveRechargeRefreshSeconds">Sec</label>
                    </div>
                  </div>
                </div>
                <div class="gs-row">
                  <div class="gs-lbl-col">
                    <label class="gs-lbl" for="goodMorningMsgTime">Good Morning Msg Timing :</label>
                    <span class="gs-hint">Exact daily IST time (sent 1-by-1 to all users)</span>
                  </div>
                  <div class="gs-ctrl-col">
                    <input type="time" id="goodMorningMsgTime" class="gs-select" style="min-width:130px;" value="${escapeHtml(goodMorningTimeVal)}">
                    <span class="gs-note">IST Daily</span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div class="gs-footer">
            <span style="font-size:11.5px;font-weight:700;color:#47627e;">
              Changes take effect immediately across Login, Recharge API, Auto-Success Engine, Callbacks &amp; Complaints.
            </span>
            <div style="display:flex;gap:8px;">
              <button type="reset" class="gs-btn-reset">Reset</button>
              <button type="submit" id="btnSaveGeneralSettings" class="gs-btn-save">
                <i class="fa fa-check-circle mr-1"></i> Save General Settings
              </button>
            </div>
          </div>
        </form>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var form = document.getElementById('generalSettingsForm');
          var alertEl = document.getElementById('gsAlert');
          var saveBtn = document.getElementById('btnSaveGeneralSettings');
          var autoChk = document.getElementById('autoSuccessEnabled');
          var autoMinWrap = document.getElementById('autoSuccessMinWrap');

          function syncAllSwitchLabels() {
            document.querySelectorAll('.gs-switch input[type="checkbox"]').forEach(function (chk) {
              var lbl = document.getElementById(chk.id + '_yn');
              if (lbl) {
                lbl.textContent = chk.checked ? 'Yes' : 'No';
                lbl.className = 'gs-yn ' + (chk.checked ? 'yes' : 'no');
              }
            });
            if (autoChk && autoMinWrap) {
              autoMinWrap.style.opacity = autoChk.checked ? '1' : '0.55';
            }
          }

          document.querySelectorAll('.gs-switch input[type="checkbox"]').forEach(function (chk) {
            chk.addEventListener('change', syncAllSwitchLabels);
          });

          form.addEventListener('reset', function () {
            setTimeout(syncAllSwitchLabels, 0);
            if (alertEl) alertEl.className = 'gs-alert';
          });

          function showAlert(ok, msg) {
            alertEl.textContent = msg;
            alertEl.className = 'gs-alert show ' + (ok ? 'ok' : 'err');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            alertEl.className = 'gs-alert';
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';

            var complainSel = document.getElementById('complainAcceptAfter').value;
            var sameNumMin = parseInt(document.getElementById('stopSameNumberAmountMinutes').value, 10) || 0;

            var payload = {
              loginOtpEnabled: document.getElementById('loginOtpEnabled').checked,
              autoSuccessEnabled: document.getElementById('autoSuccessEnabled').checked,
              autoSuccessMinutes: Math.max(1, parseInt(document.getElementById('autoSuccessMinutes').value, 10) || 2),
              fetchOperatorApiEnabled: document.getElementById('fetchOperatorApiEnabled').checked,
              autoFetchOperatorMobileEnabled: document.getElementById('autoFetchOperatorMobileEnabled').checked,
              acceptWrongOperatorEnabled: document.getElementById('acceptWrongOperatorEnabled').checked,
              showMarginEnabled: document.getElementById('showMarginEnabled').checked,
              returnMarginApiResponseEnabled: document.getElementById('returnMarginApiResponseEnabled').checked,
              showSpecialMarginEnabled: document.getElementById('showSpecialMarginEnabled').checked,
              customMarginEnabled: document.getElementById('customMarginEnabled').checked,
              askOtpAfterDays: Math.max(0, parseInt(document.getElementById('askOtpAfterDays').value, 10) || 0),
              decimalPoints: parseInt(document.getElementById('decimalPoints').value, 10) || 2,
              instantResponseEnabled: true,
              instantResponseSeconds: Math.max(1, parseInt(document.getElementById('instantResponseSeconds').value, 10) || 60),
              complainAcceptAfterEnabled: complainSel !== 'instant',
              complainAcceptMode: complainSel === 'instant' ? 'instant' : 'delay',
              complainAcceptValue: complainSel === 'instant' ? 0 : Math.max(1, parseInt(complainSel, 10) || 1),
              complainAcceptUnit: 'minutes',
              complainMaxAgeEnabled: true,
              complainMaxAgeDays: Math.max(1, parseInt(document.getElementById('complainMaxAgeDays').value, 10) || 90),
              notifyPendingTxnEnabled: true,
              notifyPendingTxnMinutes: Math.max(1, parseInt(document.getElementById('notifyPendingTxnMinutes').value, 10) || 2),
              stopRehitAfterEnabled: true,
              stopRehitAfterMinutes: Math.max(1, parseInt(document.getElementById('stopRehitAfterMinutes').value, 10) || 10),
              stopSameNumberAmountEnabled: sameNumMin > 0,
              stopSameNumberAmountMinutes: sameNumMin > 0 ? sameNumMin : 0,
              liveRechargeRefreshSeconds: Math.max(2, Math.min(300, parseInt(document.getElementById('liveRechargeRefreshSeconds').value, 10) || 10)),
              goodMorningMsgTime: (document.getElementById('goodMorningMsgTime').value || '08:00').trim()
            };

            try {
              var res = await fetch('/api/admin/settings/general', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
              });
              var data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Could not save general settings.');
              }
              showAlert(true, data.message || 'General settings saved successfully.');
            } catch (err) {
              showAlert(false, err.message || 'Failed to save settings.');
            } finally {
              saveBtn.disabled = false;
              saveBtn.innerHTML = '<i class="fa fa-check-circle mr-1"></i> Save General Settings';
            }
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'General Settings - Admin Panel',
      activePath: '/admin/settings/general',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
      extraScripts,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });
    response.end(html);
  }

  async function handleSaveAdminGeneralSettings(request, response, input = {}) {
    let existing = {};
    try {
      const cur = await db.query(
        "SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'general' LIMIT 1",
      );
      if (cur.rowCount > 0 && cur.rows[0].config_ciphertext && typeof decryptServiceConfig === 'function') {
        existing = decryptServiceConfig(cur.rows[0].config_ciphertext) || {};
      }
    } catch (_) {}

    const decRaw = parseInt(input.decimalPoints, 10);
    const decimalPoints = ALLOWED_DECIMALS.includes(decRaw) ? decRaw : 2;
    const autoSuccessMinutes = Math.max(1, Math.min(120, parseInt(input.autoSuccessMinutes, 10) || 2));
    const askOtpAfterDays = Math.max(0, Math.min(365, parseInt(input.askOtpAfterDays, 10) || 0));
    const instantResponseSeconds = Math.max(5, Math.min(300, parseInt(input.instantResponseSeconds, 10) || 60));
    const complainMode = input.complainAcceptMode === 'delay' ? 'delay' : 'instant';
    const complainVal = complainMode === 'delay' ? Math.max(1, Math.min(1440, parseInt(input.complainAcceptValue, 10) || 1)) : 0;
    const complainMaxAgeDays = Math.max(1, Math.min(365, parseInt(input.complainMaxAgeDays, 10) || 90));
    const notifyPendingTxnMinutes = Math.max(1, Math.min(1440, parseInt(input.notifyPendingTxnMinutes, 10) || 2));
    const stopRehitAfterMinutes = Math.max(1, Math.min(60, parseInt(input.stopRehitAfterMinutes, 10) || 10));
    const rawSameNumMin = parseInt(input.stopSameNumberAmountMinutes, 10);
    const stopSameNumberAmountEnabled = Number.isFinite(rawSameNumMin) ? rawSameNumMin > 0 : Boolean(input.stopSameNumberAmountEnabled);
    const stopSameNumberAmountMinutes = stopSameNumberAmountEnabled ? Math.max(1, Math.min(180, rawSameNumMin || 2)) : 0;
    const rawLiveSec = parseInt(input.liveRechargeRefreshSeconds, 10);
    const liveRechargeRefreshSeconds = Number.isFinite(rawLiveSec) && rawLiveSec >= 2
      ? Math.min(300, rawLiveSec)
      : (parseInt(existing.liveRechargeRefreshSeconds, 10) || 10);
    const rawMorningTime = String(input.goodMorningMsgTime || existing.goodMorningMsgTime || '08:00').trim();
    const goodMorningMsgTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawMorningTime) ? rawMorningTime : '08:00';

    const mergedConfig = {
      ...existing,
      loginOtpEnabled: Boolean(input.loginOtpEnabled),
      autoSuccessEnabled: Boolean(input.autoSuccessEnabled),
      autoSuccessMinutes,
      fetchOperatorApiEnabled: Boolean(input.fetchOperatorApiEnabled),
      autoFetchOperatorMobileEnabled: Boolean(input.autoFetchOperatorMobileEnabled),
      acceptWrongOperatorEnabled: Boolean(input.acceptWrongOperatorEnabled),
      showMarginEnabled: input.showMarginEnabled !== false,
      returnMarginApiResponseEnabled: Boolean(input.returnMarginApiResponseEnabled),
      showSpecialMarginEnabled: input.showSpecialMarginEnabled !== false,
      customMarginEnabled: input.customMarginEnabled !== false,
      askOtpAfterDays,
      decimalPoints,
      instantResponseEnabled: input.instantResponseEnabled !== false,
      instantResponseSeconds,
      complainAcceptAfterEnabled: complainMode === 'delay',
      complainAcceptMode: complainMode,
      complainAcceptValue: complainVal,
      complainAcceptUnit: input.complainAcceptUnit === 'seconds' ? 'seconds' : 'minutes',
      complainMaxAgeEnabled: true,
      complainMaxAgeDays,
      notifyPendingTxnEnabled: true,
      notifyPendingTxnMinutes,
      stopRehitAfterEnabled: true,
      stopRehitAfterMinutes,
      stopSameNumberAmountEnabled,
      stopSameNumberAmountMinutes,
      liveRechargeRefreshSeconds,
      goodMorningMsgTime,
    };

    const ciphertext = encryptServiceConfig(mergedConfig);
    await db.query(
      `INSERT INTO admin_service_settings (service_key, is_enabled, config_ciphertext, updated_at)
       VALUES ('general', true, $1, now())
       ON CONFLICT (service_key) DO UPDATE
       SET is_enabled = EXCLUDED.is_enabled,
           config_ciphertext = EXCLUDED.config_ciphertext,
           updated_at = now()`,
      [ciphertext],
    );

    if (typeof clearPolicyCache === 'function') clearPolicyCache();
    if (typeof invalidateGeneralSettingsCache === 'function') invalidateGeneralSettingsCache();

    sendJson(response, 200, {
      ok: true,
      message: 'General settings saved successfully.',
      general: mergedConfig,
    });
  }

  return {
    sendAdminGeneralSettingsPage,
    handleSaveAdminGeneralSettings,
    loadCurrentGeneralSettings,
    buildDefaultGeneralSettings,
  };
};
