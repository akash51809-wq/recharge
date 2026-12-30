'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { evaluateAndCreditReferralReward } = require('../lib/b2c-referral-service');
const { getClientAmountWordsHelperScript } = require('../lib/amount-words');

const ALLOWED_PAYMENT_MODES = [
  'UPI',
  'IMPS',
  'NEFT',
  'RTGS',
  'Bank Transfer',
  'Cash Deposit',
  'Cash in Bank',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Admin Fund Transfer Page (`/admin/payments/fund-transfer`).
 * Lets the admin pick any user (viewing current wallet balance below), enter an amount
 * (showing rupees in words below), pick payment mode -> choose admin bank -> enter manual UTR
 * and submit to atomically credit the user's wallet & ledger.
 */
module.exports = function createAdminFundTransferPage({
  db,
  formatMinorUnits,
  encryptFundField,
  decryptFundField,
  fundFieldHash,
  decryptMobile,
  decryptServiceConfig,
  sendNotificationEvent,
  sendJson,
  httpError,
}) {
  function fmtMinor(minorVal) {
    const val = BigInt(minorVal || 0);
    if (typeof formatMinorUnits === 'function') {
      return formatMinorUnits(val);
    }
    const sign = val < 0n ? '-' : '';
    const abs = val < 0n ? -val : val;
    return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
  }

  function formatIstDateTime(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  async function sendAdminFundTransferPage(admin, response, searchParams = new URLSearchParams()) {
    const preselectRaw = String(searchParams.get('userId') || '').trim();

    const [usersRes, banksRes, recentRes] = await Promise.all([
      db.query(
        `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
                u.email, u.status, COALESCE(w.balance_minor, 0)::text AS balance_minor
         FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
         WHERE u.role = 'user' AND u.deleted_at IS NULL
         ORDER BY COALESCE(NULLIF(u.business_name, ''), u.name, u.username) ASC`,
      ),
      db.query(
        `SELECT id, bank_name, branch_name, account_holder, account_number, ifsc_code
         FROM admin_bank_accounts
         WHERE is_active = true
         ORDER BY created_at ASC`,
      ),
      db.query(
        `SELECT r.id, r.amount_minor, r.payment_mode, r.status, r.transaction_id_ciphertext,
                r.user_remark, r.review_note, r.created_at,
                COALESCE(b.bank_name, r.bank_name, r.bank_code) AS bank_display,
                COALESCE(b.account_number, r.deposit_account) AS deposit_account_num,
                u.username, u.name, COALESCE(u.business_name, '') AS business_name
         FROM wallet_fund_requests r
         JOIN users u ON u.id = r.user_id
         LEFT JOIN admin_bank_accounts b ON b.id = r.bank_account_id
         WHERE r.status = 'approved'
         ORDER BY r.created_at DESC
         LIMIT 25`,
      ).catch(() => ({ rows: [] })),
    ]);

    const users = usersRes.rows || [];
    const banks = banksRes.rows || [];
    const recentTransfers = recentRes.rows || [];

    const matchedPreselect = preselectRaw
      ? users.find((u) => u.id === preselectRaw || u.username.toLowerCase() === preselectRaw.toLowerCase())
      : null;

    const userOptionsHtml = users.map((u) => {
      const displayName = u.business_name
        ? `${u.business_name} (${u.name || u.username} · ${u.username})`
        : `${u.name || u.username} (${u.username})`;
      const balFormatted = fmtMinor(u.balance_minor);
      const isSelected = matchedPreselect && matchedPreselect.id === u.id ? ' selected' : '';
      const inactiveTag = u.status !== 'active' ? ` [${String(u.status || '').toUpperCase()}]` : '';
      return `<option value="${escapeHtml(u.id)}" data-balance="${escapeHtml(balFormatted)}" data-username="${escapeHtml(u.username)}" data-label="${escapeHtml(displayName)}"${isSelected}>${escapeHtml(displayName)}${escapeHtml(inactiveTag)}</option>`;
    }).join('');

    const bankOptionsHtml = banks.map((b) => {
      const label = `${b.bank_name}${b.branch_name ? ` (${b.branch_name})` : ''} — ${b.account_number}`;
      return `<option value="${escapeHtml(b.id)}" data-bank-name="${escapeHtml(b.bank_name)}" data-acc="${escapeHtml(b.account_number)}" data-ifsc="${escapeHtml(b.ifsc_code || '')}" data-holder="${escapeHtml(b.account_holder || '')}">${escapeHtml(label)}</option>`;
    }).join('');

    const modeOptionsHtml = ALLOWED_PAYMENT_MODES.map((m) => (
      `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`
    )).join('');

    const recentRowsHtml = recentTransfers.length === 0
      ? '<tr id="ftEmptyRow"><td colspan="5" class="text-center py-4 text-muted font-weight-bold">No approved fund transfers recorded yet.</td></tr>'
      : recentTransfers.map((r) => {
          let utr = '—';
          if (r.transaction_id_ciphertext && typeof decryptFundField === 'function') {
            try { utr = decryptFundField(r.transaction_id_ciphertext, 'transaction') || '—'; } catch (_) {}
          }
          const userLabel = r.business_name ? `${r.business_name} (${r.username})` : `${r.name || r.username} (${r.username})`;
          return `
            <tr>
              <td>
                <div class="font-weight-bold text-dark">${escapeHtml(userLabel)}</div>
                <small class="text-muted">${escapeHtml(formatIstDateTime(r.created_at))}</small>
              </td>
              <td>
                <span class="ft-amt-badge">+₹${escapeHtml(fmtMinor(r.amount_minor))}</span>
              </td>
              <td>
                <span class="badge badge-info px-2 py-1">${escapeHtml(r.payment_mode || '-')}</span>
                <div class="small text-muted mt-1">${escapeHtml(r.bank_display || '-')}</div>
              </td>
              <td>
                <code class="text-dark font-weight-bold">${escapeHtml(utr)}</code>
                ${r.user_remark ? `<div class="small text-muted text-truncate" style="max-width:150px;" title="${escapeHtml(r.user_remark)}">${escapeHtml(r.user_remark)}</div>` : ''}
              </td>
              <td class="text-center">
                <span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i> Credited</span>
              </td>
            </tr>
          `;
        }).join('');

    const initialBalanceText = matchedPreselect
      ? `Current Wallet Balance: ₹${fmtMinor(matchedPreselect.balance_minor)}`
      : '';

    const extraCss = `
      .ft-grid {
        display: grid;
        grid-template-columns: minmax(340px, 1fr) minmax(380px, 1.25fr);
        gap: 12px;
        align-items: start;
      }
      @media (max-width: 1024px) {
        .ft-grid { grid-template-columns: 1fr; }
      }
      .ft-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .ft-card-head {
        padding: 9px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #ffffff;
        font-size: 13px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .ft-card-body { padding: 13px 15px; }
      .ft-field { margin-bottom: 11px; }
      .ft-field label {
        display: block;
        font-size: 11.5px;
        font-weight: 800;
        color: #1e3a5f;
        margin-bottom: 4px;
      }
      .ft-field label .req { color: #e11d48; }
      .ft-control {
        width: 100%;
        height: 36px;
        padding: 6px 10px;
        font-size: 12.5px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #cbd9e8;
        border-radius: 9px;
        box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.05);
        outline: none;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .ft-control:focus {
        border-color: #0284c7;
        box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.16);
      }
      .ft-sub-hint {
        margin-top: 4px;
        font-size: 11px;
        font-weight: 700;
        color: #0369a1;
        background: #eff6ff;
        border: 1px solid #bfdbfe;
        border-radius: 6px;
        padding: 3px 8px;
        display: inline-block;
      }
      .ft-words-hint {
        margin-top: 4px;
        font-size: 11px;
        font-weight: 700;
        color: #047857;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        border-radius: 6px;
        padding: 3px 8px;
      }
      .ft-bank-meta {
        margin-top: 4px;
        font-size: 10.5px;
        font-weight: 600;
        color: #475569;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        padding: 4px 8px;
      }
      .ft-step-hidden { display: none; }
      .ft-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 12px;
        padding-top: 10px;
        border-top: 1px dashed #dbe7f4;
      }
      .ft-btn-submit {
        flex: 1;
        border: none;
        border-radius: 9px;
        padding: 9px 16px;
        background: linear-gradient(135deg, #059669, #047857);
        color: #ffffff;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 14px -5px rgba(5, 150, 105, 0.5);
      }
      .ft-btn-submit:disabled { opacity: 0.6; cursor: not-allowed; }
      .ft-btn-reset {
        border: 1px solid #cbd9e8;
        border-radius: 9px;
        padding: 9px 14px;
        background: #f1f5f9;
        color: #334155;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .ft-alert {
        display: none;
        padding: 8px 11px;
        border-radius: 9px;
        font-size: 12px;
        font-weight: 700;
        margin-bottom: 10px;
      }
      .ft-alert.show { display: block; }
      .ft-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .ft-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }
      .ft-table th {
        background: #f1f6fc;
        color: #334155;
        font-size: 10.5px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 7px 9px;
        border-top: none;
      }
      .ft-table td {
        padding: 7px 9px;
        font-size: 11.5px;
        vertical-align: middle;
        border-color: #edf2f7;
      }
      .ft-amt-badge {
        display: inline-block;
        padding: 2px 8px;
        border-radius: 999px;
        background: #dcfce7;
        color: #047857;
        border: 1px solid #86efac;
        font-weight: 800;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .ft-user-combo { position: relative; }
      .ft-combo-trigger {
        width: 100%; height: 36px; padding: 6px 10px;
        font-size: 12.5px; font-weight: 600; color: #0f2942; text-align: left;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #cbd9e8; border-radius: 9px;
        display: flex; align-items: center; justify-content: space-between; cursor: pointer;
      }
      .ft-combo-trigger:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2,132,199,0.16); outline: none; }
      .ft-combo-menu {
        display: none; position: absolute; left: 0; right: 0; top: 100%; margin-top: 3px; z-index: 40;
        background: #ffffff; border: 1px solid #cbd9e8; border-radius: 10px;
        box-shadow: 0 12px 26px rgba(15,41,66,0.16); overflow: hidden;
      }
      .ft-combo-menu.open { display: block; }
      .ft-combo-search-wrap { padding: 6px; border-bottom: 1px solid #e2e8f0; background: #f8fbff; }
      .ft-combo-search {
        width: 100%; height: 30px; padding: 3px 9px; font-size: 12px; font-weight: 600;
        border: 1px solid #cbd9e8; border-radius: 7px; outline: none; background: #fff;
      }
      .ft-combo-search:focus { border-color: #0284c7; }
      .ft-combo-list { max-height: 210px; overflow-y: auto; }
      .ft-combo-opt {
        padding: 7px 11px; font-size: 12px; font-weight: 600; color: #0f2942; cursor: pointer;
        border-bottom: 1px solid #f1f5f9;
      }
      .ft-combo-opt:hover, .ft-combo-opt.selected { background: #e0f2fe; color: #0369a1; }
    `;

    const bodyHtml = `
      <div class="ft-grid">
        <section class="ft-card" aria-label="Direct Fund Transfer Form">
          <div class="ft-card-head">
            <span><i class="fa fa-paper-plane mr-1"></i> Fund Transfer (Credit User Wallet)</span>
            <span style="font-size:10.5px;opacity:0.9;">Instant Wallet Credit</span>
          </div>
          <div class="ft-card-body">
            <div id="ftAlert" class="ft-alert" role="status" aria-live="polite"></div>

            <form id="fundTransferForm" autocomplete="off">
              <!-- 1. User List (Search filter opens inside dropdown) -->
              <div class="ft-field">
                <label for="ftUserComboTrigger">Select User <span class="req">*</span></label>
                <div class="ft-user-combo" id="ftUserCombo">
                  <button type="button" id="ftUserComboTrigger" class="ft-combo-trigger" aria-expanded="false">
                    <span id="ftUserComboLabel">${matchedPreselect ? escapeHtml(matchedPreselect.business_name ? `${matchedPreselect.business_name} (${matchedPreselect.name || matchedPreselect.username} · ${matchedPreselect.username})` : `${matchedPreselect.name || matchedPreselect.username} (${matchedPreselect.username})`) : '-- Choose User --'}</span>
                    <i class="fa fa-caret-down text-muted"></i>
                  </button>
                  <div class="ft-combo-menu" id="ftUserComboMenu">
                    <div class="ft-combo-search-wrap">
                      <input type="text" id="ftUserSearchInput" class="ft-combo-search" placeholder="Search user by name, firm or username...">
                    </div>
                    <div class="ft-combo-list" id="ftUserComboList"></div>
                  </div>
                  <select id="ftUserId" name="userId" style="display:none;" required>
                    <option value="">-- Choose User --</option>
                    ${userOptionsHtml}
                  </select>
                </div>
                <div id="ftUserBalanceInfo" class="ft-sub-hint" style="${matchedPreselect ? '' : 'display:none;'}">${escapeHtml(initialBalanceText)}</div>
              </div>

              <!-- 2. Amount + Rupees in Words -->
              <div class="ft-field">
                <label for="ftAmount">Amount (₹) <span class="req">*</span></label>
                <input type="number" id="ftAmount" name="amount" class="ft-control" min="0.01" max="10000000" step="0.01" placeholder="Enter amount to credit" required>
                <div id="ftAmountWords" class="ft-words-hint" style="display:none;"></div>
              </div>

              <!-- 3. Payment Mode -->
              <div class="ft-field">
                <label for="ftPaymentMode">Payment Mode <span class="req">*</span></label>
                <select id="ftPaymentMode" name="paymentMode" class="ft-control" required>
                  <option value="">-- Select Payment Mode --</option>
                  ${modeOptionsHtml}
                </select>
              </div>

              <!-- 4. Choose Bank (Revealed after Payment Mode selection) -->
              <div class="ft-field ft-step-hidden" id="ftBankGroup">
                <label for="ftBankId">Choose Bank <span class="req">*</span></label>
                ${banks.length === 0 ? `
                  <div class="alert alert-warning py-2 px-3 mb-1 small">
                    No active Admin bank accounts found. <a href="/admin/payments/manage-bank-detail" class="font-weight-bold">Add Bank Detail</a> first.
                  </div>
                ` : `
                  <select id="ftBankId" name="bankId" class="ft-control">
                    <option value="">-- Choose Bank --</option>
                    ${bankOptionsHtml}
                  </select>
                  <div id="ftBankMeta" class="ft-bank-meta" style="display:none;"></div>
                `}
              </div>

              <!-- 5. Manual UTR Number + Submit (Revealed after Bank selection) -->
              <div class="ft-step-hidden" id="ftUtrGroup">
                <div class="ft-field">
                  <label for="ftUtr">UTR Number <span class="req">*</span></label>
                  <input type="text" id="ftUtr" name="utrNumber" class="ft-control" maxlength="80" placeholder="Enter manual UTR / Bank Reference Number">
                </div>

                <div class="ft-field">
                  <label for="ftRemark">Remark (Optional)</label>
                  <input type="text" id="ftRemark" name="remark" class="ft-control" maxlength="300" placeholder="Optional narration for user ledger">
                </div>

                <div class="ft-actions">
                  <button type="button" id="btnFtReset" class="ft-btn-reset">Reset</button>
                  <button type="submit" id="btnFundTransferSubmit" class="ft-btn-submit">
                    <i class="fa fa-check-circle mr-1"></i> Submit Fund Transfer
                  </button>
                </div>
              </div>
            </form>
          </div>
        </section>

        <section class="ft-card" aria-label="Recent Fund Transfers">
          <div class="ft-card-head">
            <span><i class="fa fa-history mr-1"></i> Recent Fund Transfers</span>
            <a href="/admin/payments/fund-transfer-report" style="color:#e0f2fe;font-size:11px;text-decoration:underline;">View Full Report</a>
          </div>
          <div class="table-responsive">
            <table class="table table-hover mb-0 ft-table">
              <thead>
                <tr>
                  <th>User / Time</th>
                  <th>Amount</th>
                  <th>Mode &amp; Bank</th>
                  <th>UTR / Remark</th>
                  <th class="text-center">Status</th>
                </tr>
              </thead>
              <tbody id="ftRecentTbody">
                ${recentRowsHtml}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    const extraScripts = `
      <script>
        ${getClientAmountWordsHelperScript()}
        (function () {
          bindAmountWordsDisplay('ftAmount', 'ftAmountWords');

          var userSel = document.getElementById('ftUserId');
          var userCombo = document.getElementById('ftUserCombo');
          var userTrigger = document.getElementById('ftUserComboTrigger');
          var userComboLabel = document.getElementById('ftUserComboLabel');
          var userComboMenu = document.getElementById('ftUserComboMenu');
          var userSearchInp = document.getElementById('ftUserSearchInput');
          var userComboList = document.getElementById('ftUserComboList');
          var balHint = document.getElementById('ftUserBalanceInfo');
          var modeSel = document.getElementById('ftPaymentMode');
          var bankGroup = document.getElementById('ftBankGroup');
          var bankSel = document.getElementById('ftBankId');
          var bankMeta = document.getElementById('ftBankMeta');
          var utrGroup = document.getElementById('ftUtrGroup');
          var utrInp = document.getElementById('ftUtr');
          var remarkInp = document.getElementById('ftRemark');
          var form = document.getElementById('fundTransferForm');
          var alertEl = document.getElementById('ftAlert');
          var submitBtn = document.getElementById('btnFundTransferSubmit');
          var resetBtn = document.getElementById('btnFtReset');
          var recentTbody = document.getElementById('ftRecentTbody');

          var originalOptions = Array.prototype.slice.call(userSel ? userSel.options : []);

          function esc(v) {
            return String(v == null ? '' : v)
              .replace(/&/g, '&amp;').replace(/</g, '&lt;')
              .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          }

          function showAlert(ok, msg) {
            if (!alertEl) return;
            alertEl.textContent = msg;
            alertEl.className = 'ft-alert show ' + (ok ? 'ok' : 'err');
          }

          function updateUserBalanceHint() {
            if (!userSel || !balHint) return;
            var opt = userSel.options[userSel.selectedIndex];
            if (opt && opt.value) {
              var bal = opt.getAttribute('data-balance') || '0.00';
              balHint.textContent = 'Current Wallet Balance: ₹' + bal;
              balHint.style.display = 'inline-block';
            } else {
              balHint.textContent = '';
              balHint.style.display = 'none';
            }
          }

          function renderUserComboItems(filterText) {
            if (!userComboList) return;
            var q = String(filterText || '').trim().toLowerCase();
            userComboList.innerHTML = '';
            var curVal = userSel ? userSel.value : '';
            var count = 0;
            originalOptions.forEach(function (opt) {
              if (!opt.value) return;
              var txt = String(opt.textContent || '');
              if (q && txt.toLowerCase().indexOf(q) === -1) return;
              count++;
              var item = document.createElement('div');
              item.className = 'ft-combo-opt' + (opt.value === curVal ? ' selected' : '');
              item.textContent = txt;
              item.setAttribute('data-value', opt.value);
              item.addEventListener('click', function () {
                if (userSel) userSel.value = opt.value;
                if (userComboLabel) userComboLabel.textContent = txt;
                closeUserCombo();
                updateUserBalanceHint();
              });
              userComboList.appendChild(item);
            });
            if (count === 0) {
              var empty = document.createElement('div');
              empty.className = 'ft-combo-opt text-muted';
              empty.textContent = 'No matching user found';
              userComboList.appendChild(empty);
            }
          }

          function openUserCombo() {
            if (!userComboMenu) return;
            renderUserComboItems(userSearchInp ? userSearchInp.value : '');
            userComboMenu.classList.add('open');
            if (userTrigger) userTrigger.setAttribute('aria-expanded', 'true');
            if (userSearchInp) {
              setTimeout(function () { userSearchInp.focus(); }, 10);
            }
          }

          function closeUserCombo() {
            if (!userComboMenu) return;
            userComboMenu.classList.remove('open');
            if (userTrigger) userTrigger.setAttribute('aria-expanded', 'false');
          }

          if (userTrigger && userComboMenu) {
            userTrigger.addEventListener('click', function () {
              if (userComboMenu.classList.contains('open')) closeUserCombo();
              else openUserCombo();
            });
          }

          if (userSearchInp) {
            userSearchInp.addEventListener('input', function () {
              renderUserComboItems(userSearchInp.value);
            });
          }

          document.addEventListener('click', function (e) {
            if (userCombo && !userCombo.contains(e.target)) closeUserCombo();
          });

          if (userSel) {
            userSel.addEventListener('change', updateUserBalanceHint);
            updateUserBalanceHint();
          }

          function syncProgressiveSteps() {
            var hasMode = Boolean(modeSel && modeSel.value);
            if (bankGroup) {
              bankGroup.classList.toggle('ft-step-hidden', !hasMode);
            }
            if (!hasMode) {
              if (bankSel) bankSel.value = '';
              if (bankMeta) bankMeta.style.display = 'none';
              if (utrGroup) utrGroup.classList.add('ft-step-hidden');
              if (utrInp) utrInp.required = false;
              return;
            }
            var hasBank = Boolean(bankSel && bankSel.value);
            if (bankMeta && bankSel) {
              var bOpt = bankSel.options[bankSel.selectedIndex];
              if (bOpt && bOpt.value) {
                bankMeta.textContent = 'Holder: ' + (bOpt.getAttribute('data-holder') || '-') +
                  ' | Acc: ' + (bOpt.getAttribute('data-acc') || '-') +
                  ' | IFSC: ' + (bOpt.getAttribute('data-ifsc') || '-');
                bankMeta.style.display = 'block';
              } else {
                bankMeta.style.display = 'none';
              }
            }
            if (utrGroup) {
              utrGroup.classList.toggle('ft-step-hidden', !hasBank);
            }
            if (utrInp) {
              utrInp.required = hasBank;
            }
          }

          if (modeSel) modeSel.addEventListener('change', syncProgressiveSteps);
          if (bankSel) bankSel.addEventListener('change', syncProgressiveSteps);
          syncProgressiveSteps();

          function resetFormState(keepAlert) {
            if (form) form.reset();
            if (!keepAlert && alertEl) alertEl.className = 'ft-alert';
            if (userSearchInp) userSearchInp.value = '';
            if (userComboLabel) userComboLabel.textContent = '-- Choose User --';
            closeUserCombo();
            updateUserBalanceHint();
            var amtInp = document.getElementById('ftAmount');
            if (amtInp && typeof amtInp.__updateWordsDisplay === 'function') amtInp.__updateWordsDisplay();
            syncProgressiveSteps();
          }

          if (resetBtn) {
            resetBtn.addEventListener('click', function () {
              resetFormState(false);
            });
          }

          if (form) {
            form.addEventListener('submit', async function (e) {
              e.preventDefault();
              if (alertEl) alertEl.className = 'ft-alert';

              var userId = userSel ? userSel.value.trim() : '';
              var amount = document.getElementById('ftAmount').value.trim();
              var paymentMode = modeSel ? modeSel.value.trim() : '';
              var bankId = bankSel ? bankSel.value.trim() : '';
              var utrNumber = utrInp ? utrInp.value.trim() : '';
              var remark = remarkInp ? remarkInp.value.trim() : '';

              if (!userId) return showAlert(false, 'Please select a user.');
              if (!amount || Number(amount) <= 0) return showAlert(false, 'Please enter a valid positive amount.');
              if (!paymentMode) return showAlert(false, 'Please select a payment mode.');
              if (!bankId) return showAlert(false, 'Please choose a bank.');
              if (!utrNumber) return showAlert(false, 'Please enter the manual UTR number.');

              submitBtn.disabled = true;
              submitBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Crediting Wallet...';

              try {
                var res = await fetch('/api/admin/payments/fund-transfer', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    userId: userId,
                    amount: amount,
                    paymentMode: paymentMode,
                    bankId: bankId,
                    utrNumber: utrNumber,
                    remark: remark
                  })
                });
                var data = await res.json();
                if (!res.ok || !data.ok) {
                  throw new Error(data.error || 'Fund transfer failed.');
                }

                // Update user's balance attribute in dropdown & display immediately
                originalOptions.forEach(function (opt) {
                  if (opt.value === data.userId) {
                    opt.setAttribute('data-balance', data.newBalance);
                  }
                });
                if (userSel.value === data.userId) {
                  updateUserBalanceHint();
                }

                // Prepend newly credited transfer into right-hand table
                if (recentTbody) {
                  var emptyRow = document.getElementById('ftEmptyRow');
                  if (emptyRow) emptyRow.remove();
                  var tr = document.createElement('tr');
                  tr.innerHTML =
                    '<td><div class="font-weight-bold text-dark">' + esc(data.userLabel) + '</div><small class="text-muted">Just now</small></td>' +
                    '<td><span class="ft-amt-badge">+₹' + esc(data.amount) + '</span></td>' +
                    '<td><span class="badge badge-info px-2 py-1">' + esc(data.paymentMode) + '</span><div class="small text-muted mt-1">' + esc(data.bankName) + '</div></td>' +
                    '<td><code class="text-dark font-weight-bold">' + esc(data.utrNumber) + '</code>' + (remark ? '<div class="small text-muted">' + esc(remark) + '</div>' : '') + '</td>' +
                    '<td class="text-center"><span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i> Credited</span></td>';
                  recentTbody.insertBefore(tr, recentTbody.firstChild);
                }

                showAlert(
                  true,
                  '₹' + data.amount + ' credited to ' + data.username +
                  ' (New Balance: ₹' + data.newBalance + ', UTR: ' + data.utrNumber + ').'
                );

                // Reset amount/payment/UTR while retaining selected user so updated balance stays visible
                document.getElementById('ftAmount').value = '';
                var amtInp = document.getElementById('ftAmount');
                if (amtInp && typeof amtInp.__updateWordsDisplay === 'function') amtInp.__updateWordsDisplay();
                if (modeSel) modeSel.value = '';
                if (bankSel) bankSel.value = '';
                if (utrInp) utrInp.value = '';
                if (remarkInp) remarkInp.value = '';
                syncProgressiveSteps();
              } catch (err) {
                showAlert(false, err.message || 'Could not process fund transfer.');
              } finally {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fa fa-check-circle mr-1"></i> Submit Fund Transfer';
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Fund Transfer - Admin Panel',
      activePath: '/admin/payments/fund-transfer',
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

  /**
   * POST /api/admin/payments/fund-transfer
   * Atomically credits the selected user's wallet, records an approved entry in
   * wallet_fund_requests (enforcing unique UTR), and posts a credit ledger row in wallet_entries.
   */
  async function handleAdminFundTransfer(request, response, admin, input = {}) {
    const userIdentifier = String(input.userId || '').trim();
    const amountRaw = String(input.amount || '').trim();
    const paymentMode = String(input.paymentMode || '').trim();
    const bankId = String(input.bankId || '').trim();
    const utrNumber = String(input.utrNumber || '').trim().toUpperCase();
    const remark = String(input.remark || '').trim().slice(0, 300);

    if (!userIdentifier) throw httpError('Please select a user.', 400);
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amountRaw)) {
      throw httpError('Amount must be a valid positive number up to 1,00,00,000.', 400);
    }
    const [whole, fraction = ''] = amountRaw.split('.');
    const amountMinor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    if (amountMinor < 1n || amountMinor > 1_000_000_000n) {
      throw httpError('Amount must be between ₹0.01 and ₹1,00,00,000.00.', 400);
    }

    if (!ALLOWED_PAYMENT_MODES.includes(paymentMode)) {
      throw httpError('Invalid payment mode selected.', 400);
    }
    if (!UUID_REGEX.test(bankId)) {
      throw httpError('Please select a valid bank account.', 400);
    }
    if (!utrNumber || !/^[A-Z0-9/._-]{4,80}$/.test(utrNumber)) {
      throw httpError('UTR Number must be 4-80 alphanumeric characters.', 400);
    }

    const bankRes = await db.query(
      'SELECT id, bank_name, account_number FROM admin_bank_accounts WHERE id = $1 AND is_active = true LIMIT 1',
      [bankId],
    );
    if (!bankRes.rowCount) {
      throw httpError('Selected bank account is not available.', 404);
    }
    const bank = bankRes.rows[0];

    const userRes = await db.query(
      `SELECT id, username, name, COALESCE(business_name, '') AS business_name, email, phone_ciphertext
       FROM users
       WHERE (id::text = $1 OR username = $1) AND role = 'user' AND deleted_at IS NULL
       LIMIT 1`,
      [userIdentifier],
    );
    if (!userRes.rowCount) {
      throw httpError('Selected user was not found.', 404);
    }
    const targetUser = userRes.rows[0];

    const txnHash = typeof fundFieldHash === 'function' ? fundFieldHash('transaction', utrNumber) : utrNumber;
    const encryptedTxn = typeof encryptFundField === 'function' ? encryptFundField(utrNumber, 'transaction') : null;

    const dupCheck = await db.query(
      'SELECT id FROM wallet_fund_requests WHERE transaction_id_hash = $1 LIMIT 1',
      [txnHash],
    );
    if (dupCheck.rowCount > 0) {
      throw httpError('This UTR Number has already been used.', 409);
    }

    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const client = await db.connect();
    let reqId = null;
    let prevBalanceMinor = 0n;
    let newBalanceMinor = 0n;

    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR')
         ON CONFLICT (user_id, currency) DO NOTHING`,
        [targetUser.id],
      );

      const walletLock = await client.query(
        "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
        [targetUser.id],
      );
      if (!walletLock.rowCount) {
        throw httpError('User wallet could not be locked.', 409);
      }

      const walletId = walletLock.rows[0].id;
      prevBalanceMinor = BigInt(walletLock.rows[0].balance_minor || 0);

      const walletUpdate = await client.query(
        `UPDATE wallets
         SET balance_minor = balance_minor + $1::bigint, updated_at = now()
         WHERE id = $2
         RETURNING balance_minor`,
        [amountMinor.toString(), walletId],
      );
      newBalanceMinor = BigInt(walletUpdate.rows[0].balance_minor || (prevBalanceMinor + amountMinor));

      const fundReqInsert = await client.query(
        `INSERT INTO wallet_fund_requests
           (user_id, amount_minor, bank_code, bank_account_id, bank_name, deposit_account,
            payment_mode, wallet_type, transaction_id_ciphertext, transaction_id_hash,
            status, reviewed_by, review_note, reviewed_at, txn_date, user_remark)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Prepaid', $8, $9, 'approved', $10, $11, now(), $12::date, $13)
         RETURNING id`,
        [
          targetUser.id,
          amountMinor.toString(),
          String(bank.bank_name || 'bank').toLowerCase(),
          bank.id,
          bank.bank_name,
          bank.account_number,
          paymentMode,
          encryptedTxn,
          txnHash,
          admin.id,
          `Direct Fund Transfer by ${admin.username || 'Admin'}`,
          todayIst,
          remark || `UTR: ${utrNumber}`,
        ],
      );
      reqId = fundReqInsert.rows[0].id;

      const ledgerDesc = `Fund Transfer (${paymentMode} · ${bank.bank_name} · UTR: ${utrNumber})${remark ? ` — ${remark}` : ''}`;
      await client.query(
        `INSERT INTO wallet_entries
           (wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description)
         VALUES ($1, $2, $3, 'credit', 'fund_request', $4, $5, $6)`,
        [
          walletId,
          targetUser.id,
          amountMinor.toString(),
          reqId,
          `fund-transfer:${reqId}`,
          ledgerDesc,
        ],
      );

      await client.query(
        `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details)
         VALUES ($1, 'admin_direct_fund_transfer', 'user_wallet', $2, $3)`,
        [
          admin.id,
          targetUser.id,
          JSON.stringify({
            requestId: reqId,
            amountMinor: amountMinor.toString(),
            paymentMode,
            bankId: bank.id,
            bankName: bank.bank_name,
            utrNumber,
            prevBalanceMinor: prevBalanceMinor.toString(),
            newBalanceMinor: newBalanceMinor.toString(),
          }),
        ],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err && err.code === '23505') {
        throw httpError('This UTR Number has already been used.', 409);
      }
      throw err;
    } finally {
      client.release();
    }

    await evaluateAndCreditReferralReward({
      db,
      refereeUserId: targetUser.id,
      eventType: 'wallet_load',
      serviceCategory: 'wallet_load',
      amountMinor,
    }).catch(() => {});

    if (typeof sendNotificationEvent === 'function') {
      try {
        let uMobile = '';
        if (targetUser.phone_ciphertext && typeof decryptMobile === 'function') {
          try { uMobile = decryptMobile(targetUser.phone_ciphertext); } catch (_) {}
        }
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'credit_note',
          userId: targetUser.id,
          userName: targetUser.name || targetUser.username,
          recipientMobile: uMobile || undefined,
          recipientEmail: targetUser.email || undefined,
          params: {
            name: targetUser.name || targetUser.username,
            username: targetUser.username,
            amount: fmtMinor(amountMinor),
            current_balance: fmtMinor(newBalanceMinor),
            utr: utrNumber,
            remark: remark || `Fund Transfer (${paymentMode} - ${bank.bank_name})`,
            date_time: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          },
        }).catch(() => {});
      } catch (_) {}
    }

    const userLabel = targetUser.business_name
      ? `${targetUser.business_name} (${targetUser.username})`
      : `${targetUser.name || targetUser.username} (${targetUser.username})`;

    sendJson(response, 200, {
      ok: true,
      requestId: reqId,
      userId: targetUser.id,
      username: targetUser.username,
      userLabel,
      amount: fmtMinor(amountMinor),
      prevBalance: fmtMinor(prevBalanceMinor),
      newBalance: fmtMinor(newBalanceMinor),
      newBalanceMinor: newBalanceMinor.toString(),
      paymentMode,
      bankName: bank.bank_name,
      utrNumber,
      message: `₹${fmtMinor(amountMinor)} successfully transferred to ${targetUser.username}.`,
    });
  }

  return {
    sendAdminFundTransferPage,
    handleAdminFundTransfer,
  };
};
