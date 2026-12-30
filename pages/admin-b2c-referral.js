'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const {
  ensureB2cReferralSchema,
  getB2cReferralSettings,
  formatMinor,
} = require('../lib/b2c-referral-service');

function minorToInput(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return '0';
  return (n / 100).toFixed(2).replace(/\.00$/, '');
}

module.exports = function createAdminB2cReferralPage({ db, sendJson, httpError }) {
  async function sendAdminB2cReferralPage(admin, response) {
    await ensureB2cReferralSchema(db);
    const settings = await getB2cReferralSettings(db);

    const [statsRes, usersRes, referralsRes] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*)::int AS total_refs,
          COUNT(*) FILTER (WHERE status = 'credited')::int AS credited_refs,
          COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_refs,
          COALESCE(SUM(referrer_bonus_minor + referee_bonus_minor) FILTER (WHERE status = 'credited'), 0)::bigint AS total_paid_minor
        FROM b2c_referrals
      `).catch(() => ({ rows: [{}] })),
      db.query(`
        SELECT u.id, u.username, u.name, u.referral_code, u.created_at,
               r_by.username AS referred_by_username,
               (SELECT COUNT(*)::int FROM b2c_referrals br WHERE br.referrer_user_id = u.id) AS total_referred,
               (SELECT COALESCE(SUM(referrer_bonus_minor), 0)::bigint FROM b2c_referrals br WHERE br.referrer_user_id = u.id AND br.status = 'credited') AS earned_minor
        FROM users u
        LEFT JOIN users r_by ON r_by.id = u.referred_by_user_id
        WHERE u.role = 'user' AND COALESCE(u.user_type, 'API') = 'USER' AND u.deleted_at IS NULL
        ORDER BY u.created_at DESC
        LIMIT 100
      `).catch(() => ({ rows: [] })),
      db.query(`
        SELECT r.*,
               rr.username AS rr_username, rr.name AS rr_name,
               re.username AS re_username, re.name AS re_name
        FROM b2c_referrals r
        JOIN users rr ON rr.id = r.referrer_user_id
        JOIN users re ON re.id = r.referee_user_id
        ORDER BY r.created_at DESC
        LIMIT 100
      `).catch(() => ({ rows: [] })),
    ]);

    const st = statsRes.rows[0] || {};
    const usersRows = usersRes.rows || [];
    const refRows = referralsRes.rows || [];

    const userCodesHtml = usersRows.map((u, i) => `
      <tr>
        <td class="text-center">${i + 1}</td>
        <td>
          <strong>${escapeHtml(u.name || u.username)}</strong>
          <div class="small text-muted">${escapeHtml(u.username)}</div>
        </td>
        <td><code class="ref-code-chip">${escapeHtml(u.referral_code || '-')}</code></td>
        <td><span class="small text-muted">/?ref=${escapeHtml(u.referral_code || '')}</span></td>
        <td>${u.referred_by_username ? `<span class="badge badge-light border">${escapeHtml(u.referred_by_username)}</span>` : '<span class="text-muted">-</span>'}</td>
        <td class="text-center font-weight-bold">${Number(u.total_referred || 0)}</td>
        <td class="text-right font-weight-bold text-success">&#8377;${escapeHtml(formatMinor(u.earned_minor || 0))}</td>
      </tr>
    `).join('');

    const ledgerHtml = refRows.map((r, i) => {
      const statusBadge = r.status === 'credited'
        ? '<span class="badge badge-success px-2 py-1">Credited</span>'
        : (r.status === 'pending'
          ? '<span class="badge badge-warning px-2 py-1">Pending</span>'
          : '<span class="badge badge-secondary px-2 py-1">Cancelled</span>');
      const trigLabel = r.trigger_mode_snapshot === 'on_signup'
        ? 'Direct Signup'
        : (r.trigger_mode_snapshot === 'on_first_load' ? 'First Wallet Load' : 'Min Txn Amount');
      return `
        <tr>
          <td class="text-center">${i + 1}</td>
          <td><strong>${escapeHtml(r.rr_name || r.rr_username)}</strong><div class="small text-muted">${escapeHtml(r.rr_username)}</div></td>
          <td><strong>${escapeHtml(r.re_name || r.re_username)}</strong><div class="small text-muted">${escapeHtml(r.re_username)}</div></td>
          <td><code>${escapeHtml(r.referral_code_used)}</code></td>
          <td>${escapeHtml(trigLabel)}${r.qualifying_service ? ` <span class="small text-muted">(${escapeHtml(r.qualifying_service)})</span>` : ''}</td>
          <td class="text-right">&#8377;${escapeHtml(formatMinor(r.referrer_bonus_minor || 0))}</td>
          <td class="text-right">&#8377;${escapeHtml(formatMinor(r.referee_bonus_minor || 0))}</td>
          <td class="text-center">${statusBadge}</td>
        </tr>
      `;
    }).join('');

    const extraCss = `
      .ref-wrap { width: 100%; }
      .ref-kpis {
        display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px;
      }
      @media (max-width: 900px) { .ref-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .ref-kpi { padding: 11px 14px; border-left: 4px solid #2563eb; }
      .ref-kpi-lbl { font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase; }
      .ref-kpi-val { font-size: 18px; font-weight: 900; color: #0f2942; margin-top: 2px; }
      .ref-grid { display: grid; grid-template-columns: minmax(340px, 1.05fr) minmax(380px, 1.25fr); gap: 12px; align-items: start; }
      @media (max-width: 1100px) { .ref-grid { grid-template-columns: 1fr; } }
      .ref-card { padding: 14px 16px; }
      .ref-sec-title { font-size: 14px; font-weight: 800; color: #0f2942; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; }
      .ref-mode-card {
        border: 1.5px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px;
        background: #f8fafc; cursor: pointer; transition: .15s;
      }
      .ref-mode-card.active { border-color: #2563eb; background: #eff6ff; box-shadow: 0 4px 12px rgba(37,99,235,0.12); }
      .ref-mode-hd { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 13px; color: #0f172a; }
      .ref-sub-box { margin-top: 8px; padding-top: 8px; border-top: 1px dashed #cbd5e1; }
      .ref-svc-row {
        display: grid; grid-template-columns: 1.3fr 1fr; gap: 8px; align-items: center; margin-bottom: 6px;
        background: #fff; padding: 6px 10px; border-radius: 8px; border: 1px solid #e2e8f0;
      }
      .ref-ctrl { height: 32px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0 10px; font-size: 12.5px; font-weight: 700; width: 100%; }
      .ref-code-chip { background: #e0f2fe; color: #0369a1; padding: 2px 8px; border-radius: 6px; font-weight: 800; }
      .ref-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .ref-table th { background: #0f2942; color: #fff; padding: 7px 8px; font-size: 11px; text-transform: uppercase; white-space: nowrap; }
      .ref-table td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
    `;

    const bodyHtml = `
      <div class="ref-wrap">
        <div class="ref-kpis">
          <div class="card-3d ref-kpi" style="border-left-color:${settings.isEnabled ? '#10b981' : '#ef4444'};">
            <div class="ref-kpi-lbl">Referral Program</div>
            <div class="ref-kpi-val">${settings.isEnabled ? 'ACTIVE' : 'PAUSED'}</div>
          </div>
          <div class="card-3d ref-kpi" style="border-left-color:#2563eb;">
            <div class="ref-kpi-lbl">Rewards (Referrer / New User)</div>
            <div class="ref-kpi-val">&#8377;${escapeHtml(formatMinor(settings.referrerBonusMinor))} / &#8377;${escapeHtml(formatMinor(settings.refereeBonusMinor))}</div>
          </div>
          <div class="card-3d ref-kpi" style="border-left-color:#f59e0b;">
            <div class="ref-kpi-lbl">Referrals (Credited / Pending)</div>
            <div class="ref-kpi-val">${Number(st.credited_refs || 0)} / ${Number(st.pending_refs || 0)}</div>
          </div>
          <div class="card-3d ref-kpi" style="border-left-color:#059669;">
            <div class="ref-kpi-lbl">Total Referral Bonus Paid</div>
            <div class="ref-kpi-val">&#8377;${escapeHtml(formatMinor(st.total_paid_minor || 0))}</div>
          </div>
        </div>

        <div class="ref-grid">
          <div class="card-3d ref-card">
            <div class="ref-sec-title">
              <span><i class="fa fa-share-alt text-primary mr-1"></i> B2C Referral Settings (USER)</span>
              <label style="font-size:12px;margin:0;display:flex;align-items:center;gap:6px;">
                <input type="checkbox" id="refEnabled"${settings.isEnabled ? ' checked' : ''}> Enable Referral Program
              </label>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
              <div>
                <label class="small font-weight-bold text-dark mb-1 d-block" for="refReferrerBonus">Referrer Bonus Amount (&#8377;)</label>
                <input id="refReferrerBonus" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.referrerBonusMinor))}">
              </div>
              <div>
                <label class="small font-weight-bold text-dark mb-1 d-block" for="refRefereeBonus">New User Welcome Bonus (&#8377;)</label>
                <input id="refRefereeBonus" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.refereeBonusMinor))}">
              </div>
            </div>

            <label class="small font-weight-bold text-dark mb-1 d-block">When Should Referral Bonus Be Credited to Wallet?</label>

            <div class="ref-mode-card${settings.triggerMode === 'on_signup' ? ' active' : ''}" data-mode-card="on_signup">
              <label class="ref-mode-hd mb-0">
                <input type="radio" name="refTriggerMode" value="on_signup"${settings.triggerMode === 'on_signup' ? ' checked' : ''}>
                1. Direct New Signup via Referral (Instant Credit on OTP Verify)
              </label>
            </div>

            <div class="ref-mode-card${settings.triggerMode === 'on_first_load' ? ' active' : ''}" data-mode-card="on_first_load">
              <label class="ref-mode-hd mb-0">
                <input type="radio" name="refTriggerMode" value="on_first_load"${settings.triggerMode === 'on_first_load' ? ' checked' : ''}>
                2. First Minimum Wallet Load by New User
              </label>
              <div class="ref-sub-box" id="boxFirstLoad" style="${settings.triggerMode === 'on_first_load' ? '' : 'display:none;'}">
                <label class="small font-weight-bold mb-1 d-block" for="refMinLoadAmt">Minimum Wallet Load Amount (&#8377;)</label>
                <input id="refMinLoadAmt" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.minFirstLoadMinor))}" placeholder="e.g. 500">
              </div>
            </div>

            <div class="ref-mode-card${settings.triggerMode === 'on_min_txn' ? ' active' : ''}" data-mode-card="on_min_txn">
              <label class="ref-mode-hd mb-0">
                <input type="radio" name="refTriggerMode" value="on_min_txn"${settings.triggerMode === 'on_min_txn' ? ' checked' : ''}>
                3. Minimum Transaction Amount (Service-wise Qualifying Threshold)
              </label>
              <div class="ref-sub-box" id="boxMinTxn" style="${settings.triggerMode === 'on_min_txn' ? '' : 'display:none;'}">
                <div class="mb-2">
                  <label class="small font-weight-bold mb-1 d-block" for="refTxnCheckMode">Calculation Mode</label>
                  <select id="refTxnCheckMode" class="ref-ctrl">
                    <option value="cumulative"${settings.txnCheckMode === 'cumulative' ? ' selected' : ''}>Cumulative (Total spending in that service reaches minimum)</option>
                    <option value="single"${settings.txnCheckMode === 'single' ? ' selected' : ''}>Single Transaction (One transaction &ge; minimum)</option>
                  </select>
                </div>

                <div class="ref-svc-row">
                  <label class="mb-0 font-weight-bold small d-flex align-items-center" style="gap:6px;">
                    <input type="checkbox" id="refEnRecharge"${settings.enableRecharge ? ' checked' : ''}>
                    Recharge (Mobile / DTH)
                  </label>
                  <input id="refMinRecharge" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.minRechargeMinor))}" placeholder="Min ₹ (e.g. 500)">
                </div>

                <div class="ref-svc-row">
                  <label class="mb-0 font-weight-bold small d-flex align-items-center" style="gap:6px;">
                    <input type="checkbox" id="refEnBill"${settings.enableBillPayment ? ' checked' : ''}>
                    Bill Payment (BBPS)
                  </label>
                  <input id="refMinBill" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.minBillPaymentMinor))}" placeholder="Min ₹ (e.g. 2500)">
                </div>

                <div class="ref-svc-row">
                  <label class="mb-0 font-weight-bold small d-flex align-items-center" style="gap:6px;">
                    <input type="checkbox" id="refEnShop"${settings.enableShopping ? ' checked' : ''}>
                    Shopping (E-Commerce)
                  </label>
                  <input id="refMinShop" type="number" step="0.01" min="0" class="ref-ctrl" value="${escapeHtml(minorToInput(settings.minShoppingMinor))}" placeholder="Min ₹ (e.g. 1000)">
                </div>
              </div>
            </div>

            <div class="d-flex justify-content-between align-items-center mt-3">
              <span id="refSaveMsg" class="small font-weight-bold"></span>
              <button type="button" id="refSaveBtn" class="btn btn-primary btn-sm px-4 font-weight-bold">
                <i class="fa fa-save mr-1"></i> Save Referral Setting
              </button>
            </div>
          </div>

          <div class="card-3d ref-card">
            <div class="ref-sec-title">
              <span><i class="fa fa-users text-info mr-1"></i> Users Referral Codes &amp; History</span>
              <div class="btn-group btn-group-sm" role="group">
                <button type="button" class="btn btn-primary" id="tabBtnCodes">User Codes (${usersRows.length})</button>
                <button type="button" class="btn btn-outline-primary" id="tabBtnLedger">Referral Ledger (${refRows.length})</button>
              </div>
            </div>

            <div id="tabPaneCodes" style="max-height:460px;overflow:auto;">
              <table class="ref-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>User</th>
                    <th>Referral Code</th>
                    <th>Share Param</th>
                    <th>Referred By</th>
                    <th class="text-center">Count</th>
                    <th class="text-right">Earned</th>
                  </tr>
                </thead>
                <tbody>
                  ${userCodesHtml || '<tr><td colspan="7" class="text-center py-4 text-muted">No direct signup USER accounts yet.</td></tr>'}
                </tbody>
              </table>
            </div>

            <div id="tabPaneLedger" style="display:none;max-height:460px;overflow:auto;">
              <table class="ref-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Referrer</th>
                    <th>New User</th>
                    <th>Code</th>
                    <th>Condition</th>
                    <th class="text-right">Referrer</th>
                    <th class="text-right">New User</th>
                    <th class="text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${ledgerHtml || '<tr><td colspan="8" class="text-center py-4 text-muted">No referral signups recorded yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <script>
        (function () {
          function syncModeVisibility() {
            var sel = (document.querySelector('input[name="refTriggerMode"]:checked') || {}).value || 'on_signup';
            document.querySelectorAll('[data-mode-card]').forEach(function (card) {
              card.classList.toggle('active', card.getAttribute('data-mode-card') === sel);
            });
            var fl = document.getElementById('boxFirstLoad');
            var mt = document.getElementById('boxMinTxn');
            if (fl) fl.style.display = (sel === 'on_first_load') ? 'block' : 'none';
            if (mt) mt.style.display = (sel === 'on_min_txn') ? 'block' : 'none';
          }
          document.querySelectorAll('input[name="refTriggerMode"]').forEach(function (r) {
            r.addEventListener('change', syncModeVisibility);
          });

          var tabCodes = document.getElementById('tabBtnCodes');
          var tabLedger = document.getElementById('tabBtnLedger');
          var paneCodes = document.getElementById('tabPaneCodes');
          var paneLedger = document.getElementById('tabPaneLedger');
          if (tabCodes && tabLedger) {
            tabCodes.addEventListener('click', function () {
              tabCodes.className = 'btn btn-primary';
              tabLedger.className = 'btn btn-outline-primary';
              paneCodes.style.display = 'block';
              paneLedger.style.display = 'none';
            });
            tabLedger.addEventListener('click', function () {
              tabLedger.className = 'btn btn-primary';
              tabCodes.className = 'btn btn-outline-primary';
              paneLedger.style.display = 'block';
              paneCodes.style.display = 'none';
            });
          }

          var saveBtn = document.getElementById('refSaveBtn');
          var msgEl = document.getElementById('refSaveMsg');
          if (saveBtn) {
            saveBtn.addEventListener('click', async function () {
              var mode = (document.querySelector('input[name="refTriggerMode"]:checked') || {}).value || 'on_signup';
              var payload = {
                isEnabled: Boolean(document.getElementById('refEnabled').checked),
                referrerBonus: document.getElementById('refReferrerBonus').value || '0',
                refereeBonus: document.getElementById('refRefereeBonus').value || '0',
                triggerMode: mode,
                minFirstLoad: document.getElementById('refMinLoadAmt').value || '0',
                txnCheckMode: document.getElementById('refTxnCheckMode').value || 'cumulative',
                enableRecharge: Boolean(document.getElementById('refEnRecharge').checked),
                minRecharge: document.getElementById('refMinRecharge').value || '0',
                enableBillPayment: Boolean(document.getElementById('refEnBill').checked),
                minBillPayment: document.getElementById('refMinBill').value || '0',
                enableShopping: Boolean(document.getElementById('refEnShop').checked),
                minShopping: document.getElementById('refMinShop').value || '0',
              };
              saveBtn.disabled = true;
              if (msgEl) { msgEl.style.color = '#0284c7'; msgEl.textContent = 'Saving...'; }
              try {
                var res = await fetch('/api/admin/b2c-setting/referral/save', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to save.');
                if (msgEl) { msgEl.style.color = '#059669'; msgEl.textContent = 'Referral settings saved!'; }
                setTimeout(function () { window.location.reload(); }, 450);
              } catch (err) {
                if (msgEl) { msgEl.style.color = '#dc2626'; msgEl.textContent = err.message; }
                saveBtn.disabled = false;
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'B2C Referral Settings - Admin Panel',
      activePath: '/admin/b2c-setting/referral',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    response.end(html);
  }

  function parseAmtMinor(v, label) {
    const n = Number(v === '' || v === null || v === undefined ? 0 : v);
    if (!Number.isFinite(n) || n < 0) throw httpError(`${label} must be 0 or greater.`, 400);
    return Math.round(n * 100);
  }

  async function handleSaveB2cReferralSettings(request, response, input = {}) {
    await ensureB2cReferralSchema(db);
    const isEnabled = input.isEnabled !== false;
    const referrerBonusMinor = parseAmtMinor(input.referrerBonus, 'Referrer Bonus');
    const refereeBonusMinor = parseAmtMinor(input.refereeBonus, 'New User Welcome Bonus');
    const triggerMode = ['on_signup', 'on_first_load', 'on_min_txn'].includes(input.triggerMode)
      ? input.triggerMode
      : 'on_signup';
    const minFirstLoadMinor = parseAmtMinor(input.minFirstLoad, 'Minimum Wallet Load Amount');
    const txnCheckMode = input.txnCheckMode === 'single' ? 'single' : 'cumulative';
    const enableRecharge = input.enableRecharge !== false;
    const minRechargeMinor = parseAmtMinor(input.minRecharge, 'Recharge Minimum Amount');
    const enableBillPayment = input.enableBillPayment !== false;
    const minBillPaymentMinor = parseAmtMinor(input.minBillPayment, 'Bill Payment Minimum Amount');
    const enableShopping = input.enableShopping !== false;
    const minShoppingMinor = parseAmtMinor(input.minShopping, 'Shopping Minimum Amount');

    await db.query(
      `UPDATE b2c_referral_settings
       SET is_enabled = $1,
           referrer_bonus_minor = $2,
           referee_bonus_minor = $3,
           trigger_mode = $4,
           min_first_load_minor = $5,
           txn_check_mode = $6,
           enable_recharge = $7,
           min_recharge_minor = $8,
           enable_bill_payment = $9,
           min_bill_payment_minor = $10,
           enable_shopping = $11,
           min_shopping_minor = $12,
           updated_at = now()
       WHERE id = 1`,
      [
        isEnabled,
        String(referrerBonusMinor),
        String(refereeBonusMinor),
        triggerMode,
        String(minFirstLoadMinor),
        txnCheckMode,
        enableRecharge,
        String(minRechargeMinor),
        enableBillPayment,
        String(minBillPaymentMinor),
        enableShopping,
        String(minShoppingMinor),
      ],
    );

    sendJson(response, 200, { ok: true, message: 'B2C Referral settings saved.' });
  }

  return {
    sendAdminB2cReferralPage,
    handleSaveB2cReferralSettings,
  };
};
