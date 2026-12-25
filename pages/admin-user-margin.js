'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Admin Per-User Operator Margin Configuration Page (`/admin/users/:id/margin`).
 * Allows Admin to set % (default) or Flat API Margin for a specific user across all
 * operators added in operator_definitions. Saved rules apply directly in buyer_margin_settings
 * for every recharge transaction and appear read-only in User Panel `/reports/my-margin`.
 */
module.exports = function createAdminUserMarginPage({
  db,
  sendJson,
  httpError,
  sendNotificationEvent,
  decryptServiceConfig,
  decryptMobile,
}) {
  function matchServiceCategory(serviceType, filterService) {
    if (!filterService) return true;
    const st = String(serviceType || '').trim().toLowerCase();
    const flt = String(filterService || '').trim().toLowerCase();
    if (flt === 'mobile') {
      return st.includes('mobile') || st === 'prepaid' || st === 'postpaid';
    }
    if (flt === 'dth') {
      return st.includes('dth');
    }
    return st === flt;
  }

  async function sendAdminUserMarginPage(admin, response, targetUserId, searchParams = new URLSearchParams()) {
    if (!UUID_REGEX.test(String(targetUserId || ''))) {
      throw httpError('Invalid user ID.', 400);
    }

    const filterService = String(searchParams.get('service') || '').trim();

    const [userRes, opsRes, marginsRes] = await Promise.all([
      db.query(
        `SELECT id, username, name, business_name, user_type, status
         FROM users
         WHERE id = $1 AND role = 'user' AND deleted_at IS NULL
         LIMIT 1`,
        [targetUserId],
      ),
      db.query(
        `SELECT id, operator_name, operator_code, service_type, status
         FROM operator_definitions
         WHERE deleted_at IS NULL
         ORDER BY operator_name ASC`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, operator_id, commission_percent, margin_type, is_active, circle_name, amount_type
         FROM buyer_margin_settings
         WHERE user_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC`,
        [targetUserId],
      ).catch(() => ({ rows: [] })),
    ]);

    if (!userRes.rowCount) {
      throw httpError('User not found.', 404);
    }

    const targetUser = userRes.rows[0];
    const operators = opsRes.rows || [];

    // Pick general ('All'/'all') rule first per operator, falling back to latest active rule
    const marginByOp = new Map();
    for (const m of marginsRes.rows || []) {
      const existing = marginByOp.get(m.operator_id);
      const isGeneral = String(m.circle_name || '').toLowerCase() === 'all' && m.amount_type === 'all';
      if (!existing || (isGeneral && !(String(existing.circle_name || '').toLowerCase() === 'all' && existing.amount_type === 'all'))) {
        marginByOp.set(m.operator_id, m);
      }
    }

    const rawServices = [...new Set(operators.map((o) => String(o.service_type || '').trim()).filter(Boolean))];
    const extraServices = rawServices.filter((s) => {
      const low = s.toLowerCase();
      return !low.includes('mobile') && !low.includes('dth') && low !== 'postpaid';
    });

    const configuredCount = operators.filter((op) => {
      const m = marginByOp.get(op.id);
      return m && m.is_active !== false;
    }).length;

    const rowsHtml = operators.map((op, idx) => {
      const existing = marginByOp.get(op.id);
      const isActive = Boolean(existing && existing.is_active !== false);
      const marginType = existing && String(existing.margin_type || '').toLowerCase() === 'flat' ? 'flat' : 'percent';
      const valStr = existing && isActive
        ? Number(existing.commission_percent || 0).toFixed(4).replace(/\.?0+$/, (m) => (m === '.' ? '' : ''))
        : '';
      const cleanVal = valStr === '' ? '' : (valStr.includes('.') ? valStr.replace(/\.?0+$/, '') : valStr);
      const visibleByFilter = matchServiceCategory(op.service_type, filterService);
      const svcGroup = (() => {
        const s = String(op.service_type || '').toLowerCase();
        if (s.includes('mobile') || s === 'prepaid' || s === 'postpaid') return 'Mobile';
        if (s.includes('dth')) return 'DTH';
        return op.service_type || 'Other';
      })();

      return `<tr class="um-op-row" data-op-id="${escapeHtml(op.id)}" data-op-code="${escapeHtml(op.operator_code || '')}" data-op-name="${escapeHtml(String(op.operator_name || '').toLowerCase())}" data-service="${escapeHtml(op.service_type || '')}" data-service-group="${escapeHtml(svcGroup)}"${visibleByFilter ? '' : ' style="display:none;"'}>
        <td class="text-center um-sr">${idx + 1}</td>
        <td>
          <div class="um-op-cell">
            <img src="/api/operator-logo/${escapeHtml(op.id)}" class="um-op-logo" alt="" onerror="this.style.display='none'">
            <div>
              <div class="um-op-name">${escapeHtml(op.operator_name)}</div>
              <div class="um-op-meta"><code>${escapeHtml(op.operator_code || '-')}</code> &bull; <span class="um-svc-badge">${escapeHtml(op.service_type || 'Other')}</span></div>
            </div>
          </div>
        </td>
        <td>
          <select class="um-select" data-margin-type aria-label="Margin Type for ${escapeHtml(op.operator_name)}" data-initial-type="${escapeHtml(marginType)}">
            <option value="percent"${marginType === 'percent' ? ' selected' : ''}>%</option>
            <option value="flat"${marginType === 'flat' ? ' selected' : ''}>Flat (₹)</option>
          </select>
        </td>
        <td>
          <input type="number" step="0.0001" min="0" class="um-input" data-api-margin data-initial-val="${escapeHtml(cleanVal)}" value="${escapeHtml(cleanVal)}" placeholder="Enter API margin (e.g. 2.50)">
        </td>
        <td class="text-center">
          <span class="um-st-pill ${isActive ? 'active' : 'unset'}" data-row-status>${isActive ? 'Active' : 'Not Set'}</span>
        </td>
      </tr>`;
    }).join('');

    const extraCss = `
      .um-wrap { width: 100%; padding: 0; }
      .um-top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .um-user-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .um-user-head h4 { margin: 0; font-size: 16px; font-weight: 800; color: #0f2942; }
      .um-user-pill {
        background: #e0f2fe;
        color: #0369a1;
        border: 1px solid #bae6fd;
        border-radius: 99px;
        padding: 3px 11px;
        font-size: 11px;
        font-weight: 800;
      }
      .um-cfg-pill {
        background: #ecfdf5;
        color: #047857;
        border: 1px solid #a7f3d0;
        border-radius: 99px;
        padding: 3px 11px;
        font-size: 11px;
        font-weight: 800;
      }
      .um-btn {
        height: 30px;
        padding: 0 14px;
        border: none;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 800;
        color: #fff !important;
        text-decoration: none !important;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .um-btn-back { background: linear-gradient(145deg, #64748b, #475569); }
      .um-btn-save { background: linear-gradient(145deg, #38bdf8, #0284c7); box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.35); }
      .um-btn-reset { background: #e2e8f0; color: #334155 !important; }
      .um-btn-reset:hover { background: #cbd5e1; }

      .um-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 8px;
      }
      .um-toolbar {
        padding: 8px 12px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .um-flt-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .um-flt-lbl { font-size: 11px; font-weight: 800; color: #1e3a5f; margin: 0; }
      .um-select, .um-input {
        height: 29px;
        padding: 2px 9px;
        font-size: 11.5px;
        font-weight: 700;
        color: #0f2942;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 7px;
        outline: none;
      }
      .um-select:focus, .um-input:focus {
        border-color: #0284c7;
        box-shadow: 0 0 0 2.5px rgba(2, 132, 199, 0.15);
      }
      .um-input { width: 100%; max-width: 210px; }
      input[type=number]::-webkit-inner-spin-button,
      input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
      input[type=number] { -moz-appearance: textfield; }

      .um-table { margin: 0; font-size: 11.5px; }
      .um-table thead th {
        background: #1e293b;
        color: #f8fafc;
        font-size: 10.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 8px 10px;
        border: none;
        white-space: nowrap;
      }
      .um-table tbody td { padding: 6px 10px; vertical-align: middle; border-color: #e2e8f0; }
      .um-table tbody tr:hover { background: rgba(224, 242, 254, 0.35); }
      .um-sr { font-weight: 800; color: #64748b; width: 52px; }
      .um-op-cell { display: flex; align-items: center; gap: 8px; }
      .um-op-logo {
        width: 26px; height: 26px; object-fit: contain; border-radius: 6px;
        border: 1px solid #dbe5f0; background: #fff; flex-shrink: 0;
      }
      .um-op-name { font-weight: 800; color: #0f2942; font-size: 12px; }
      .um-op-meta { font-size: 10px; color: #64748b; }
      .um-op-meta code { background: #f1f5f9; color: #0f2942; padding: 1px 5px; border-radius: 4px; font-weight: 700; }
      .um-svc-badge { font-weight: 700; color: #0369a1; }

      .um-st-pill {
        display: inline-block; padding: 2px 9px; border-radius: 99px; font-size: 10px; font-weight: 800;
      }
      .um-st-pill.active { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
      .um-st-pill.unset { background: #f1f5f9; color: #64748b; border: 1px solid #cbd5e1; }

      .um-foot {
        padding: 9px 13px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98), rgba(232, 242, 253, 0.95));
        border-top: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .um-msg { font-size: 12px; font-weight: 800; min-height: 18px; }
      .um-foot-btns { display: flex; align-items: center; gap: 8px; margin-left: auto; }
    `;

    const bodyHtml = `
      <div class="um-wrap">
        <div class="um-top-bar">
          <div class="um-user-head">
            <h4>User Operator Margin</h4>
            <span class="um-user-pill"><i class="fa fa-user mr-1"></i>${escapeHtml(targetUser.business_name || targetUser.name)} (${escapeHtml(targetUser.username)})</span>
            <span class="um-cfg-pill"><i class="fa fa-check-circle mr-1"></i>${configuredCount} / ${operators.length} Operators Active</span>
          </div>
          <a href="/admin/users/list" class="um-btn um-btn-back"><i class="fa fa-arrow-left"></i> Back to Users List</a>
        </div>

        <section class="um-card" aria-label="User Operator Margin Table">
          <div class="um-toolbar">
            <div class="um-flt-left">
              <label class="um-flt-lbl" for="umServiceFilter">Service:</label>
              <select id="umServiceFilter" name="service" class="um-select">
                <option value=""${filterService === '' ? ' selected' : ''}>All Services</option>
                <option value="Mobile"${filterService.toLowerCase() === 'mobile' ? ' selected' : ''}>Mobile</option>
                <option value="DTH"${filterService.toLowerCase() === 'dth' ? ' selected' : ''}>DTH</option>
                ${extraServices.map((s) => `<option value="${escapeHtml(s)}"${filterService === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
              </select>

              <label class="um-flt-lbl ml-2" for="umOpSearch">Search Operator:</label>
              <input id="umOpSearch" type="text" class="um-input" style="max-width:190px;" placeholder="Operator name or code...">
            </div>
            <div style="font-size:11px;font-weight:700;color:#475569;">
              Leave API Margin blank to disable recharge for that operator.
            </div>
          </div>

          <form id="userMarginForm" autocomplete="off">
            <div class="table-responsive">
              <table class="table table-hover um-table">
                <thead>
                  <tr>
                    <th class="text-center">Sr No</th>
                    <th>Operator</th>
                    <th style="width:160px;">Margin Type</th>
                    <th style="width:230px;">API Margin</th>
                    <th class="text-center" style="width:110px;">Status</th>
                  </tr>
                </thead>
                <tbody id="umTableBody">
                  ${rowsHtml || '<tr><td colspan="5" class="text-center py-4 text-muted font-weight-bold">No operators found. Add operators in Operator List first.</td></tr>'}
                </tbody>
              </table>
            </div>

            <div class="um-foot">
              <div id="umStatusMsg" class="um-msg text-danger" role="status" aria-live="polite"></div>
              <div class="um-foot-btns">
                <button type="button" id="btnResetMargins" class="um-btn um-btn-reset"><i class="fa fa-undo"></i> Reset</button>
                <button type="submit" id="btnSaveMargins" class="um-btn um-btn-save"><i class="fa fa-save"></i> Save</button>
              </div>
            </div>
          </form>
        </section>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var targetUserId = ${JSON.stringify(targetUser.id)};
          var svcSelect = document.getElementById('umServiceFilter');
          var searchInp = document.getElementById('umOpSearch');
          var form = document.getElementById('userMarginForm');
          var msgEl = document.getElementById('umStatusMsg');
          var saveBtn = document.getElementById('btnSaveMargins');
          var resetBtn = document.getElementById('btnResetMargins');
          var rows = Array.prototype.slice.call(document.querySelectorAll('.um-op-row'));

          function applyFilter() {
            var svc = String(svcSelect ? svcSelect.value : '').trim().toLowerCase();
            var q = String(searchInp ? searchInp.value : '').trim().toLowerCase();
            rows.forEach(function (tr) {
              var opSvc = (tr.dataset.service || '').toLowerCase();
              var opGrp = (tr.dataset.serviceGroup || '').toLowerCase();
              var opName = (tr.dataset.opName || '') + ' ' + (tr.dataset.opCode || '').toLowerCase();
              var matchSvc = !svc || (svc === 'mobile' ? opGrp === 'mobile' : (svc === 'dth' ? opGrp === 'dth' : opSvc === svc));
              var matchSearch = !q || opName.indexOf(q) !== -1;
              tr.style.display = (matchSvc && matchSearch) ? '' : 'none';
            });
          }

          if (svcSelect) svcSelect.addEventListener('change', applyFilter);
          if (searchInp) searchInp.addEventListener('input', applyFilter);

          rows.forEach(function (tr) {
            var inp = tr.querySelector('[data-api-margin]');
            var pill = tr.querySelector('[data-row-status]');
            if (inp && pill) {
              inp.addEventListener('input', function () {
                var hasVal = String(inp.value || '').trim() !== '';
                pill.textContent = hasVal ? 'Active' : 'Not Set';
                pill.className = 'um-st-pill ' + (hasVal ? 'active' : 'unset');
              });
            }
          });

          if (resetBtn) {
            resetBtn.addEventListener('click', function () {
              msgEl.textContent = '';
              rows.forEach(function (tr) {
                var sel = tr.querySelector('[data-margin-type]');
                var inp = tr.querySelector('[data-api-margin]');
                var pill = tr.querySelector('[data-row-status]');
                if (sel) sel.value = sel.dataset.initialType || 'percent';
                if (inp) {
                  inp.value = inp.dataset.initialVal || '';
                  var hasVal = String(inp.value || '').trim() !== '';
                  if (pill) {
                    pill.textContent = hasVal ? 'Active' : 'Not Set';
                    pill.className = 'um-st-pill ' + (hasVal ? 'active' : 'unset');
                  }
                }
              });
            });
          }

          if (form) {
            form.addEventListener('submit', async function (e) {
              e.preventDefault();
              msgEl.className = 'um-msg text-danger';
              msgEl.textContent = '';
              var entries = [];
              for (var i = 0; i < rows.length; i++) {
                var tr = rows[i];
                var opId = tr.dataset.opId;
                var opCode = tr.dataset.opCode || '';
                var marginType = tr.querySelector('[data-margin-type]').value || 'percent';
                var rawVal = String(tr.querySelector('[data-api-margin]').value || '').trim();
                if (rawVal !== '') {
                  var num = parseFloat(rawVal);
                  if (isNaN(num) || num < 0) {
                    msgEl.textContent = 'Invalid negative margin entered.';
                    return;
                  }
                  if (marginType === 'percent' && num > 100) {
                    msgEl.textContent = 'Percentage margin cannot exceed 100%.';
                    return;
                  }
                }
                entries.push({
                  operatorId: opId,
                  operatorCode: opCode,
                  marginType: marginType,
                  apiMargin: rawVal,
                });
              }

              saveBtn.disabled = true;
              msgEl.className = 'um-msg text-info';
              msgEl.textContent = 'Saving user operator margins...';

              try {
                var res = await fetch('/api/admin/users/' + targetUserId + '/margins', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ margins: entries }),
                });
                var data = await res.json().catch(function () { return {}; });
                if (!res.ok) throw new Error(data.error || 'Failed to save margins.');
                msgEl.className = 'um-msg text-success';
                msgEl.textContent = data.message || 'User margins saved successfully!';
                setTimeout(function () { location.reload(); }, 800);
              } catch (err) {
                msgEl.className = 'um-msg text-danger';
                msgEl.textContent = err.message;
                saveBtn.disabled = false;
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: `User Margin - ${targetUser.business_name || targetUser.name}`,
      activePath: '/admin/users/list',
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
      'referrer-policy': 'no-referrer',
    });
    response.end(html);
  }

  async function handleSaveAdminUserMargins(request, response, targetUserId, input) {
    if (!UUID_REGEX.test(String(targetUserId || ''))) {
      throw httpError('Invalid user ID.', 400);
    }
    const margins = Array.isArray(input.margins) ? input.margins : null;
    if (!margins) {
      throw httpError('Margins payload is required.', 400);
    }

    const userCheck = await db.query(
      "SELECT id, name, username, email, phone_ciphertext FROM users WHERE id = $1 AND role = 'user' AND deleted_at IS NULL LIMIT 1",
      [targetUserId],
    );
    if (!userCheck.rowCount) {
      throw httpError('User not found.', 404);
    }

    const client = await db.connect();
    let savedCount = 0;
    let clearedCount = 0;
    const marginPreview = [];

    try {
      await client.query('BEGIN');

      for (const item of margins) {
        const opId = String(item.operatorId || '').trim();
        if (!UUID_REGEX.test(opId)) continue;
        const marginType = String(item.marginType || 'percent').trim().toLowerCase() === 'flat' ? 'flat' : 'percent';
        const rawMargin = String(item.apiMargin ?? '').trim();

        const existingRes = await client.query(
          `SELECT id FROM buyer_margin_settings
           WHERE user_id = $1 AND operator_id = $2
             AND LOWER(circle_name) = 'all' AND amount_type = 'all'
             AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
          [targetUserId, opId],
        );

        if (rawMargin === '') {
          if (existingRes.rowCount > 0) {
            await client.query(
              'UPDATE buyer_margin_settings SET deleted_at = now(), is_active = false, updated_at = now() WHERE id = $1',
              [existingRes.rows[0].id],
            );
            clearedCount++;
          }
          continue;
        }

        const parsedNum = Number(rawMargin);
        if (!Number.isFinite(parsedNum) || parsedNum < 0) {
          throw httpError('API Margin must be 0 or greater.', 400);
        }
        if (marginType === 'percent' && parsedNum > 100) {
          throw httpError('Percentage margin cannot exceed 100%.', 400);
        }

        const opCode = String(item.operatorCode || '').trim();
        if (existingRes.rowCount > 0) {
          await client.query(
            `UPDATE buyer_margin_settings
             SET commission_percent = $1, margin_type = $2, is_active = true, is_admin_approved = true, updated_at = now()
             WHERE id = $3`,
            [parsedNum.toFixed(4), marginType, existingRes.rows[0].id],
          );
        } else {
          await client.query(
            `INSERT INTO buyer_margin_settings (
               user_id, operator_id, api_name, circle_name, amount_type,
               commission_percent, margin_type, required_min_roffer_minor, limit_minor,
               limit_type, with_gst, is_active, is_admin_approved, is_roffer, operator_code
             ) VALUES (
               $1, $2, 'Recharge API', 'All', 'all',
               $3, $4, 0, 0,
               'unlimited', false, true, true, 'all', $5
             )`,
            [targetUserId, opId, parsedNum.toFixed(4), marginType, opCode || null],
          );
        }
        savedCount++;
        if (marginPreview.length < 6) {
          marginPreview.push(`${opCode || 'OP'}: ${parsedNum}${marginType === 'percent' ? '%' : ' INR'}`);
        }
      }

      await client.query('COMMIT');

      if (typeof sendNotificationEvent === 'function' && (savedCount > 0 || clearedCount > 0)) {
        const uRow = userCheck.rows[0];
        let mobile = '';
        if (uRow.phone_ciphertext && typeof decryptMobile === 'function') {
          try { mobile = decryptMobile(uRow.phone_ciphertext); } catch (_) {}
        }
        const summaryParts = [];
        if (savedCount > 0) summaryParts.push(`${savedCount} updated (${marginPreview.join(', ')})`);
        if (clearedCount > 0) summaryParts.push(`${clearedCount} cleared`);
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'margin_change_notification',
          userId: uRow.id,
          userName: uRow.name || uRow.username || 'User',
          recipientMobile: mobile || undefined,
          recipientEmail: uRow.email || undefined,
          params: {
            name: uRow.name || uRow.username || 'User',
            username: uRow.username || '',
            updated_count: String(savedCount + clearedCount),
            margin_summary: summaryParts.join('; ') || 'Updated by Admin',
            date_time: new Date().toLocaleString('en-IN'),
          },
        }).catch((err) => console.warn('[Margin Change Notification Error]', err.message));
      }

      sendJson(response, 200, {
        ok: true,
        savedCount,
        clearedCount,
        message: `Margins updated successfully (${savedCount} active operator(s)).`,
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return { sendAdminUserMarginPage, handleSaveAdminUserMargins };
};
