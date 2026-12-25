'use strict';

const crypto = require('crypto');
const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { getClientAmountWordsHelperScript } = require('../lib/amount-words');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Admin Credit/Debit Note Page (`/admin/payments/credit-debit-note`).
 * Compact UI matching Fund Transfer:
 * Party Name (with live wallet balance), Amount (with rupees in words),
 * Type (Credit / Debit), Remark, and Save button.
 * Debits deduct from user wallet and post as Wallet Debit in user ledger;
 * Credits add to user wallet and post as Wallet Credit in user ledger.
 */
module.exports = function createAdminCreditDebitNotePage({
  db,
  formatMinorUnits,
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

  async function sendAdminCreditDebitNotePage(admin, response, searchParams = new URLSearchParams()) {
    const preselectRaw = String(searchParams.get('userId') || '').trim();

    const [usersRes, recentRes] = await Promise.all([
      db.query(
        `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
                u.email, u.status, COALESCE(w.balance_minor, 0)::text AS balance_minor
         FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
         WHERE u.role = 'user' AND u.deleted_at IS NULL
         ORDER BY COALESCE(NULLIF(u.business_name, ''), u.name, u.username) ASC`,
      ),
      db.query(
        `SELECT e.id, e.amount_minor, e.entry_type, e.description, e.created_at,
                u.username, u.name, COALESCE(u.business_name, '') AS business_name
         FROM wallet_entries e
         JOIN users u ON u.id = e.user_id
         WHERE e.reference_type = 'manual_admin_update'
         ORDER BY e.created_at DESC
         LIMIT 25`,
      ).catch(() => ({ rows: [] })),
    ]);

    const users = usersRes.rows || [];
    const recentNotes = recentRes.rows || [];

    const matchedPreselect = preselectRaw
      ? users.find((u) => u.id === preselectRaw || u.username.toLowerCase() === preselectRaw.toLowerCase())
      : null;

    const userOptionsHtml = users.map((u) => {
      const displayName = u.business_name
        ? `${u.business_name} (${u.name || u.username} · ${u.username})`
        : `${u.name || u.username} (${u.username})`;
      const balFormatted = fmtMinor(u.balance_minor);
      const isSelected = matchedPreselect && matchedPreselect.id === u.id ? ' selected' : '';
      return `<option value="${escapeHtml(u.id)}" data-balance="${escapeHtml(balFormatted)}" data-username="${escapeHtml(u.username)}"${isSelected}>${escapeHtml(displayName)}</option>`;
    }).join('');

    const recentRowsHtml = recentNotes.length === 0
      ? '<tr id="cdnEmptyRow"><td colspan="5" class="text-center py-4 text-muted font-weight-bold">No credit/debit notes recorded yet.</td></tr>'
      : recentNotes.map((r) => {
          const isDebit = String(r.entry_type || '').toLowerCase() === 'debit';
          const userLabel = r.business_name ? `${r.business_name} (${r.username})` : `${r.name || r.username} (${r.username})`;
          return `
            <tr>
              <td>
                <div class="font-weight-bold text-dark">${escapeHtml(userLabel)}</div>
                <small class="text-muted">${escapeHtml(formatIstDateTime(r.created_at))}</small>
              </td>
              <td class="text-center">
                ${isDebit
                  ? '<span class="badge badge-danger px-2 py-1"><i class="fa fa-minus-circle mr-1"></i> DEBIT</span>'
                  : '<span class="badge badge-success px-2 py-1"><i class="fa fa-plus-circle mr-1"></i> CREDIT</span>'}
              </td>
              <td class="text-right font-monospace font-weight-bold ${isDebit ? 'text-danger' : 'text-success'}">
                ${isDebit ? '-' : '+'}₹${escapeHtml(fmtMinor(r.amount_minor))}
              </td>
              <td><span class="small text-dark">${escapeHtml(r.description || '-')}</span></td>
              <td class="text-center"><span class="badge badge-light border text-dark">Posted</span></td>
            </tr>
          `;
        }).join('');

    const initialBalanceText = matchedPreselect
      ? `Current Wallet Balance: ₹${fmtMinor(matchedPreselect.balance_minor)}`
      : '';

    const extraCss = `
      .cdn-grid {
        display: grid;
        grid-template-columns: minmax(330px, 1fr) minmax(380px, 1.3fr);
        gap: 12px;
        align-items: start;
      }
      @media (max-width: 1024px) {
        .cdn-grid { grid-template-columns: 1fr; }
      }
      .cdn-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .cdn-card-head {
        padding: 9px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #ffffff;
        font-size: 13px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .cdn-card-body { padding: 13px 15px; }
      .cdn-field { margin-bottom: 11px; }
      .cdn-field label {
        display: block; font-size: 11.5px; font-weight: 800; color: #1e3a5f; margin-bottom: 4px;
      }
      .cdn-field label .req { color: #e11d48; }
      .cdn-control {
        width: 100%; height: 36px; padding: 6px 10px; font-size: 12.5px; font-weight: 600;
        color: #0f2942; background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #cbd9e8; border-radius: 9px; outline: none;
      }
      .cdn-control:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.16); }
      .cdn-sub-hint {
        margin-top: 4px; font-size: 11px; font-weight: 700; color: #0369a1;
        background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 3px 8px; display: inline-block;
      }
      .cdn-words-hint {
        margin-top: 4px; font-size: 11px; font-weight: 700; color: #047857;
        background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 6px; padding: 3px 8px;
      }
      .cdn-actions {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-top: 12px; padding-top: 10px; border-top: 1px dashed #dbe7f4;
      }
      .cdn-btn-save {
        flex: 1; border: none; border-radius: 9px; padding: 9px 16px;
        background: linear-gradient(135deg, #059669, #047857); color: #fff;
        font-size: 12.5px; font-weight: 800; cursor: pointer;
      }
      .cdn-btn-save:disabled { opacity: 0.6; cursor: not-allowed; }
      .cdn-btn-reset {
        border: 1px solid #cbd9e8; border-radius: 9px; padding: 9px 14px;
        background: #f1f5f9; color: #334155; font-size: 12px; font-weight: 700; cursor: pointer;
      }
      .cdn-alert {
        display: none; padding: 8px 11px; border-radius: 9px; font-size: 12px; font-weight: 700; margin-bottom: 10px;
      }
      .cdn-alert.show { display: block; }
      .cdn-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .cdn-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }
      .cdn-table th {
        background: #f1f6fc; color: #334155; font-size: 10.5px; font-weight: 800;
        text-transform: uppercase; padding: 7px 9px; border-top: none;
      }
      .cdn-table td {
        padding: 7px 9px; font-size: 11.5px; vertical-align: middle; border-color: #edf2f7;
      }
    `;

    const bodyHtml = `
      <div class="cdn-grid">
        <section class="cdn-card" aria-label="Credit Debit Note Form">
          <div class="cdn-card-head">
            <span><i class="fa fa-exchange mr-1"></i> Credit / Debit Note</span>
            <span style="font-size:10.5px;opacity:0.9;">Direct Wallet &amp; Ledger Entry</span>
          </div>
          <div class="cdn-card-body">
            <div id="cdnAlert" class="cdn-alert" role="status" aria-live="polite"></div>

            <form id="creditDebitNoteForm" autocomplete="off">
              <div class="cdn-field">
                <label for="cdnUserId">Party Name <span class="req">*</span></label>
                <input type="text" id="cdnUserFilter" class="cdn-control mb-1" style="height:30px;font-size:11.5px;" placeholder="Filter party by name, firm or username...">
                <select id="cdnUserId" name="userId" class="cdn-control" required>
                  <option value="">-- Choose Party / User --</option>
                  ${userOptionsHtml}
                </select>
                <div id="cdnBalanceInfo" class="cdn-sub-hint" style="${matchedPreselect ? '' : 'display:none;'}">${escapeHtml(initialBalanceText)}</div>
              </div>

              <div class="cdn-field">
                <label for="cdnAmount">Amount (₹) <span class="req">*</span></label>
                <input type="number" id="cdnAmount" name="amount" class="cdn-control" min="0.01" max="10000000" step="0.01" placeholder="Enter amount" required>
                <div id="cdnAmountWords" class="cdn-words-hint" style="display:none;"></div>
              </div>

              <div class="cdn-field">
                <label for="cdnType">Type <span class="req">*</span></label>
                <select id="cdnType" name="type" class="cdn-control" required>
                  <option value="credit">Credit (Add to User Wallet)</option>
                  <option value="debit">Debit (Deduct from User Wallet)</option>
                </select>
              </div>

              <div class="cdn-field">
                <label for="cdnRemark">Remark <span class="req">*</span></label>
                <input type="text" id="cdnRemark" name="remark" class="cdn-control" maxlength="300" placeholder="Enter note / remark for ledger" required>
              </div>

              <div class="cdn-actions">
                <button type="button" id="btnCdnReset" class="cdn-btn-reset">Reset</button>
                <button type="submit" id="btnCdnSave" class="cdn-btn-save">
                  <i class="fa fa-save mr-1"></i> Save Credit / Debit Note
                </button>
              </div>
            </form>
          </div>
        </section>

        <section class="cdn-card" aria-label="Recent Credit Debit Notes">
          <div class="cdn-card-head">
            <span><i class="fa fa-list-alt mr-1"></i> Recent Credit / Debit Notes</span>
            <span style="font-size:10.5px;opacity:0.9;">Synced with User Ledger</span>
          </div>
          <div class="table-responsive">
            <table class="table table-hover mb-0 cdn-table">
              <thead>
                <tr>
                  <th>Party / Date</th>
                  <th class="text-center">Type</th>
                  <th class="text-right">Amount</th>
                  <th>Remark / Ledger Narration</th>
                  <th class="text-center">Status</th>
                </tr>
              </thead>
              <tbody id="cdnRecentTbody">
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
          bindAmountWordsDisplay('cdnAmount', 'cdnAmountWords');

          var userSel = document.getElementById('cdnUserId');
          var userFilter = document.getElementById('cdnUserFilter');
          var balInfo = document.getElementById('cdnBalanceInfo');
          var amtInp = document.getElementById('cdnAmount');
          var typeSel = document.getElementById('cdnType');
          var remarkInp = document.getElementById('cdnRemark');
          var form = document.getElementById('creditDebitNoteForm');
          var alertEl = document.getElementById('cdnAlert');
          var saveBtn = document.getElementById('btnCdnSave');
          var resetBtn = document.getElementById('btnCdnReset');
          var recentTbody = document.getElementById('cdnRecentTbody');

          var originalOptions = Array.prototype.slice.call(userSel ? userSel.options : []);

          function esc(v) {
            return String(v == null ? '' : v)
              .replace(/&/g, '&amp;').replace(/</g, '&lt;')
              .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          }

          function showAlert(ok, msg) {
            if (!alertEl) return;
            alertEl.textContent = msg;
            alertEl.className = 'cdn-alert show ' + (ok ? 'ok' : 'err');
          }

          function updateBal() {
            if (!userSel || !balInfo) return;
            var opt = userSel.options[userSel.selectedIndex];
            if (opt && opt.value) {
              balInfo.textContent = 'Current Wallet Balance: ₹' + (opt.getAttribute('data-balance') || '0.00');
              balInfo.style.display = 'inline-block';
            } else {
              balInfo.textContent = '';
              balInfo.style.display = 'none';
            }
          }

          if (userFilter && userSel) {
            userFilter.addEventListener('input', function () {
              var q = String(userFilter.value || '').trim().toLowerCase();
              var curVal = userSel.value;
              userSel.innerHTML = '';
              originalOptions.forEach(function (opt) {
                if (!opt.value || !q || String(opt.textContent || '').toLowerCase().indexOf(q) !== -1) {
                  userSel.appendChild(opt);
                }
              });
              if (curVal) userSel.value = curVal;
              updateBal();
            });
          }

          if (userSel) {
            userSel.addEventListener('change', updateBal);
            updateBal();
          }

          if (resetBtn && form) {
            resetBtn.addEventListener('click', function () {
              form.reset();
              if (alertEl) alertEl.className = 'cdn-alert';
              if (userFilter) {
                userFilter.value = '';
                userSel.innerHTML = '';
                originalOptions.forEach(function (opt) { userSel.appendChild(opt); });
              }
              updateBal();
              if (amtInp && typeof amtInp.__updateWordsDisplay === 'function') amtInp.__updateWordsDisplay();
            });
          }

          if (form) {
            form.addEventListener('submit', async function (e) {
              e.preventDefault();
              if (alertEl) alertEl.className = 'cdn-alert';

              var userId = userSel ? userSel.value.trim() : '';
              var amount = amtInp ? amtInp.value.trim() : '';
              var type = typeSel ? typeSel.value.trim() : '';
              var remark = remarkInp ? remarkInp.value.trim() : '';

              if (!userId) return showAlert(false, 'Please select a party name.');
              if (!amount || Number(amount) <= 0) return showAlert(false, 'Please enter a valid positive amount.');
              if (type !== 'credit' && type !== 'debit') return showAlert(false, 'Please select Credit or Debit.');
              if (!remark) return showAlert(false, 'Please enter a remark.');

              saveBtn.disabled = true;
              saveBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Saving...';

              try {
                var res = await fetch('/api/admin/payments/credit-debit-note', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ userId: userId, amount: amount, type: type, remark: remark })
                });
                var data = await res.json();
                if (!res.ok || !data.ok) {
                  throw new Error(data.error || 'Could not process Credit/Debit note.');
                }

                originalOptions.forEach(function (opt) {
                  if (opt.value === data.userId) {
                    opt.setAttribute('data-balance', data.newBalance);
                  }
                });
                updateBal();

                if (recentTbody) {
                  var emptyRow = document.getElementById('cdnEmptyRow');
                  if (emptyRow) emptyRow.remove();
                  var isDeb = data.type === 'debit';
                  var tr = document.createElement('tr');
                  tr.innerHTML =
                    '<td><div class="font-weight-bold text-dark">' + esc(data.userLabel) + '</div><small class="text-muted">Just now</small></td>' +
                    '<td class="text-center">' + (isDeb
                      ? '<span class="badge badge-danger px-2 py-1"><i class="fa fa-minus-circle mr-1"></i> DEBIT</span>'
                      : '<span class="badge badge-success px-2 py-1"><i class="fa fa-plus-circle mr-1"></i> CREDIT</span>') + '</td>' +
                    '<td class="text-right font-monospace font-weight-bold ' + (isDeb ? 'text-danger' : 'text-success') + '">' + (isDeb ? '-' : '+') + '₹' + esc(data.amount) + '</td>' +
                    '<td><span class="small text-dark">' + esc(data.ledgerDescription) + '</span></td>' +
                    '<td class="text-center"><span class="badge badge-light border text-dark">Posted</span></td>';
                  recentTbody.insertBefore(tr, recentTbody.firstChild);
                }

                showAlert(
                  true,
                  (data.type === 'debit' ? 'Wallet debited ₹' : 'Wallet credited ₹') +
                  data.amount + ' for ' + data.username + ' (New Balance: ₹' + data.newBalance + ').'
                );
                if (amtInp) amtInp.value = '';
                if (amtInp && typeof amtInp.__updateWordsDisplay === 'function') amtInp.__updateWordsDisplay();
                if (remarkInp) remarkInp.value = '';
              } catch (err) {
                showAlert(false, err.message || 'Failed to save Credit/Debit note.');
              } finally {
                saveBtn.disabled = false;
                saveBtn.innerHTML = '<i class="fa fa-save mr-1"></i> Save Credit / Debit Note';
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Credit / Debit Note - Admin Panel',
      activePath: '/admin/payments/credit-debit-note',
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
   * POST /api/admin/payments/credit-debit-note
   * Atomically credits or debits a user's wallet and logs the entry in wallet_entries & admin_audit_logs.
   */
  async function handleAdminCreditDebitNote(request, response, admin, input = {}) {
    const userIdentifier = String(input.userId || '').trim();
    const amountRaw = String(input.amount || '').trim();
    const entryType = String(input.type || '').trim().toLowerCase();
    const remark = String(input.remark || '').trim().slice(0, 300);

    if (!userIdentifier) throw httpError('Party Name is required.', 400);
    if (!['credit', 'debit'].includes(entryType)) {
      throw httpError('Type must be either Credit or Debit.', 400);
    }
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amountRaw)) {
      throw httpError('Amount must be a valid positive number up to 1,00,00,000.', 400);
    }
    const [whole, fraction = ''] = amountRaw.split('.');
    const amountMinor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    if (amountMinor < 1n || amountMinor > 1_000_000_000n) {
      throw httpError('Amount must be between ₹0.01 and ₹1,00,00,000.00.', 400);
    }
    if (!remark) {
      throw httpError('Remark is required.', 400);
    }

    const userRes = await db.query(
      `SELECT id, username, name, COALESCE(business_name, '') AS business_name, email, phone_ciphertext
       FROM users
       WHERE (id::text = $1 OR username = $1) AND role = 'user' AND deleted_at IS NULL
       LIMIT 1`,
      [userIdentifier],
    );
    if (!userRes.rowCount) {
      throw httpError('Selected party was not found.', 404);
    }
    const targetUser = userRes.rows[0];

    const ledgerDescription = entryType === 'debit'
      ? `Wallet Debit — ${remark}`
      : `Wallet Credit — ${remark}`;

    const client = await db.connect();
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

      if (entryType === 'debit' && prevBalanceMinor < amountMinor) {
        throw httpError(`Insufficient wallet balance. Current balance is ₹${fmtMinor(prevBalanceMinor)}.`, 400);
      }

      const deltaMinor = entryType === 'debit' ? -amountMinor : amountMinor;
      const walletUpdate = await client.query(
        `UPDATE wallets
         SET balance_minor = balance_minor + $1::bigint, updated_at = now()
         WHERE id = $2
         RETURNING balance_minor`,
        [deltaMinor.toString(), walletId],
      );
      newBalanceMinor = BigInt(walletUpdate.rows[0].balance_minor ?? (prevBalanceMinor + deltaMinor));

      const idempKey = `cdn_${entryType}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
      await client.query(
        `INSERT INTO wallet_entries
           (wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description)
         VALUES ($1, $2, $3, $4, 'manual_admin_update', $5, $6, $7)`,
        [
          walletId,
          targetUser.id,
          amountMinor.toString(),
          entryType,
          admin.id,
          idempKey,
          ledgerDescription,
        ],
      );

      await client.query(
        `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details)
         VALUES ($1, $2, 'user_wallet', $3, $4)`,
        [
          admin.id,
          `credit_debit_note_${entryType}`,
          targetUser.id,
          JSON.stringify({
            amountMinor: amountMinor.toString(),
            entryType,
            remark,
            prevBalanceMinor: prevBalanceMinor.toString(),
            newBalanceMinor: newBalanceMinor.toString(),
          }),
        ],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (typeof sendNotificationEvent === 'function') {
      try {
        let uMobile = '';
        if (targetUser.phone_ciphertext && typeof decryptMobile === 'function') {
          try { uMobile = decryptMobile(targetUser.phone_ciphertext); } catch (_) {}
        }
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: entryType === 'debit' ? 'debit_note' : 'credit_note',
          userId: targetUser.id,
          userName: targetUser.name || targetUser.username,
          recipientMobile: uMobile || undefined,
          recipientEmail: targetUser.email || undefined,
          params: {
            name: targetUser.name || targetUser.username,
            username: targetUser.username,
            amount: fmtMinor(amountMinor),
            current_balance: fmtMinor(newBalanceMinor),
            remark,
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
      userId: targetUser.id,
      username: targetUser.username,
      userLabel,
      type: entryType,
      amount: fmtMinor(amountMinor),
      prevBalance: fmtMinor(prevBalanceMinor),
      newBalance: fmtMinor(newBalanceMinor),
      remark,
      ledgerDescription,
      message: `${entryType === 'debit' ? 'Debit' : 'Credit'} Note saved successfully for ${targetUser.username}.`,
    });
  }

  return {
    sendAdminCreditDebitNotePage,
    handleAdminCreditDebitNote,
  };
};
