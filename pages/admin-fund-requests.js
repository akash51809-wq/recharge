'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

/**
 * Pending / All Fund Request Management Page
 * (`/admin/payments/pending-fund-request` and `/admin/payment/fund-request`).
 * Compact 3D Frosted Ice-Blue UI minimizing vertical spacing while maximizing data visibility.
 */
module.exports = function createPageModule({ db, formatMinorUnits, decryptFundField }) {
  async function sendAdminFundRequestsPage(admin, response, requestPath = '/admin/payment/fund-request') {
    const isPendingView = requestPath === '/admin/payments/pending-fund-request';
    const currentPath = isPendingView ? '/admin/payments/pending-fund-request' : '/admin/payment/fund-request';
    const result = await db.query(
      `SELECT r.id, r.amount_minor, r.bank_code, r.payment_mode, r.wallet_type, r.proof_mime,
              r.source_account_ciphertext, r.transaction_id_ciphertext,
              r.status, r.review_note, r.txn_date, r.user_remark, r.created_at, r.bank_account_id, u.username, u.name,
              COALESCE(b.bank_name, r.bank_name, r.bank_code) as bank_display,
              COALESCE(b.account_number, r.deposit_account) as deposit_account_num
       FROM wallet_fund_requests r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN admin_bank_accounts b ON b.id = r.bank_account_id
       ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 500`,
    );

    let pendingCount = 0;
    let pendingAmountMinor = 0n;
    let approvedCount = 0;
    let approvedAmountMinor = 0n;
    let rejectedCount = 0;
    let rejectedAmountMinor = 0n;
    const totalCount = result.rows.length;
    let totalAmountMinor = 0n;

    for (const r of result.rows) {
      const amt = BigInt(r.amount_minor || 0);
      totalAmountMinor += amt;
      const st = String(r.status || '').toLowerCase();
      if (st === 'pending') {
        pendingCount++;
        pendingAmountMinor += amt;
      } else if (st === 'approved') {
        approvedCount++;
        approvedAmountMinor += amt;
      } else if (st === 'rejected') {
        rejectedCount++;
        rejectedAmountMinor += amt;
      }
    }

    const rows = result.rows.map((row, idx) => {
      const proof = row.proof_mime
        ? `<a class="btn btn-xs btn-outline-info py-0 px-1 text-nowrap" target="_blank" rel="noopener" href="/admin/payment/fund-request/proof/${row.id}">
             <i class="fa fa-image mr-1"></i>View Slip
           </a>`
        : '<span class="text-muted">—</span>';

      const accountNumber = row.source_account_ciphertext ? decryptFundField(row.source_account_ciphertext, 'account') : '—';
      const transactionId = row.transaction_id_ciphertext ? decryptFundField(row.transaction_id_ciphertext, 'transaction') : '—';

      const isPending = row.status === 'pending';
      const isApproved = row.status === 'approved';

      let statusBadge = '<span class="badge badge-danger px-2 py-1"><i class="fa fa-times-circle mr-1"></i>Rejected</span>';
      if (isPending) {
        statusBadge = '<span class="badge badge-warning text-dark px-2 py-1"><i class="fa fa-clock-o mr-1"></i>Pending</span>';
      } else if (isApproved) {
        statusBadge = '<span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i>Approved</span>';
      }

      const actions = isPending
        ? `<div class="d-inline-flex" style="gap:4px;">
             <button type="button" class="btn btn-success btn-xs px-2 py-1 font-weight-bold" data-action="approve" data-id="${row.id}" title="Approve Request">
               <i class="fa fa-check mr-1"></i>Approve
             </button>
             <button type="button" class="btn btn-danger btn-xs px-2 py-1 font-weight-bold" data-action="reject" data-id="${row.id}" title="Reject Request">
               <i class="fa fa-times mr-1"></i>Reject
             </button>
           </div>`
        : statusBadge;

      const mode = String(row.payment_mode || 'UPI').toUpperCase();
      let modeBadge = `<span class="badge badge-secondary px-2 py-0">${escapeHtml(mode)}</span>`;
      if (mode.includes('UPI')) {
        modeBadge = '<span class="badge px-2 py-0 text-white" style="background:#7c3aed;">UPI</span>';
      } else if (mode.includes('IMPS')) {
        modeBadge = '<span class="badge px-2 py-0 text-white" style="background:#0284c7;">IMPS</span>';
      } else if (mode.includes('NEFT')) {
        modeBadge = '<span class="badge px-2 py-0 text-white" style="background:#0d9488;">NEFT</span>';
      } else if (mode.includes('RTGS')) {
        modeBadge = '<span class="badge px-2 py-0 text-white" style="background:#4f46e5;">RTGS</span>';
      } else if (mode.includes('CASH')) {
        modeBadge = '<span class="badge px-2 py-0 text-dark" style="background:#f59e0b;">Cash</span>';
      }

      const wallet = 'wallet';
      const dateStr = new Date(row.created_at).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      return `<tr class="fund-row" data-status="${escapeHtml(row.status || '')}" data-mode="${escapeHtml(mode)}" data-wallet="${escapeHtml(wallet)}" data-search="${escapeHtml((row.username + ' ' + row.name + ' ' + (row.bank_display || '') + ' ' + accountNumber + ' ' + transactionId).toLowerCase())}">
        <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
        <td>
          <strong class="text-dark">${escapeHtml(row.name)}</strong>
          <small class="text-muted d-block">${escapeHtml(row.username)}</small>
        </td>
        <td>
          <strong class="text-primary">${escapeHtml(row.bank_display || 'Admin Bank')}</strong>
          ${row.deposit_account_num ? `<small class="text-muted font-monospace d-block">${escapeHtml(row.deposit_account_num)}</small>` : ''}
        </td>
        <td class="text-right">
          <span class="pfr-amt-pill">₹${formatMinorUnits(row.amount_minor)}</span>
        </td>
        <td>${modeBadge}</td>
        <td><span class="badge badge-light border text-success px-2 py-0">Main Wallet</span></td>
        <td><span class="font-monospace text-muted">${escapeHtml(accountNumber)}</span></td>
        <td>
          ${transactionId !== '—' ? `
            <div class="d-inline-flex align-items-center">
              <code class="text-dark font-weight-bold mr-1">${escapeHtml(transactionId)}</code>
              <button type="button" class="btn btn-xs btn-light border py-0 px-1 copy-btn" data-copy="${escapeHtml(transactionId)}" title="Copy UTR/TxID">
                <i class="fa fa-copy text-muted"></i>
              </button>
            </div>` : '<span class="text-muted">—</span>'}
        </td>
        <td class="text-center">${proof}</td>
        <td class="text-nowrap">
          <div class="text-dark">${escapeHtml(dateStr)}</div>
          ${row.txn_date ? `<small class="text-muted">Txn: ${escapeHtml(String(row.txn_date).slice(0, 10))}</small>` : ''}
          ${row.user_remark ? `<small class="text-info d-block text-truncate" style="max-width:165px;" title="${escapeHtml(row.user_remark)}">${escapeHtml(row.user_remark)}</small>` : ''}
        </td>
        <td class="text-nowrap">
          ${actions}
          ${row.review_note ? `<small class="text-muted d-block font-italic mt-1" title="${escapeHtml(row.review_note)}">${escapeHtml(row.review_note)}</small>` : ''}
        </td>
      </tr>`;
    }).join('');

    const extraCss = `
      .pfr-top-strip {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
        gap: 6px; margin-bottom: 7px;
      }
      .pfr-pills-bar {
        display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
      }
      .pfr-kpi-pill {
        display: inline-flex; align-items: center; gap: 6px;
        padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 800;
        background: var(--card-surface); border: 1px solid rgba(255,255,255,0.95);
        box-shadow: 0 3px 8px rgba(15,41,66,0.06);
      }
      .pfr-kpi-pend { border-left: 3.5px solid #f59e0b; color: #b45309; }
      .pfr-kpi-app { border-left: 3.5px solid #10b981; color: #047857; }
      .pfr-kpi-rej { border-left: 3.5px solid #ef4444; color: #b91c1c; }
      .pfr-kpi-tot { border-left: 3.5px solid #0284c7; color: #0369a1; }

      .pfr-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .pfr-toolbar {
        padding: 6px 10px;
        background: linear-gradient(180deg, #f8fbff 0%, #eef5fc 100%);
        border-bottom: 1px solid #d8e5f3;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
      }
      .fund-tab-btn {
        border: 1px solid transparent; background: transparent;
        font-size: 11.5px; font-weight: 800; padding: 3px 9px;
        border-radius: 7px; color: #475569; cursor: pointer;
      }
      .fund-tab-btn.active {
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #ffffff; box-shadow: 0 2px 6px rgba(2,132,199,0.28);
      }
      .fund-tab-btn .badge { font-size: 10px; margin-left: 3px; }
      .pfr-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .pfr-search {
        height: 28px; width: 220px; padding: 2px 9px; font-size: 11.5px; font-weight: 600;
        border: 1px solid #cbd9e8; border-radius: 7px; background: #fff; color: #0f2942; outline: none;
      }
      .pfr-mode {
        height: 28px; padding: 2px 8px; font-size: 11.5px; font-weight: 700;
        border: 1px solid #cbd9e8; border-radius: 7px; background: #fff; color: #0f2942;
      }
      .table-fund thead th {
        background: #f1f6fc; color: #1e3a5f; border-top: none; border-bottom: 1px solid #d8e5f3;
        font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.25px;
        padding: 6px 8px; white-space: nowrap;
      }
      .table-fund td {
        padding: 5px 8px; font-size: 11.5px; vertical-align: middle; border-color: #edf2f7;
      }
      .table-fund tbody tr:hover { background-color: #f8fbff; }
      .pfr-amt-pill {
        font-size: 11.5px; font-weight: 800; color: #047857;
        background: #ecfdf5; border: 1px solid #a7f3d0;
        border-radius: 6px; padding: 2px 6px; white-space: nowrap; font-family: ui-monospace, Menlo, monospace;
      }
    `;

    const bodyHtml = `
      <div class="pfr-top-strip">
        <div class="pfr-pills-bar">
          <span class="pfr-kpi-pill pfr-kpi-pend">Pending Approval: <b>${pendingCount}</b> · ₹${formatMinorUnits(pendingAmountMinor)}</span>
          <span class="pfr-kpi-pill pfr-kpi-app">Approved Requests: <b>${approvedCount}</b> · ₹${formatMinorUnits(approvedAmountMinor)}</span>
          <span class="pfr-kpi-pill pfr-kpi-rej">Rejected Requests: <b>${rejectedCount}</b> · ₹${formatMinorUnits(rejectedAmountMinor)}</span>
          <span class="pfr-kpi-pill pfr-kpi-tot">Total Volume: <b>${totalCount}</b> · ₹${formatMinorUnits(totalAmountMinor)}</span>
        </div>
        <button id="refresh-requests" class="btn btn-xs btn-primary font-weight-bold" type="button">
          <i class="fa fa-refresh mr-1"></i> Refresh Requests
        </button>
      </div>

      <div id="fund-message" role="status" aria-live="polite"></div>

      <section class="pfr-card">
        <div class="pfr-toolbar">
          <div class="d-flex align-items-center flex-wrap" style="gap:4px;">
            <button type="button" class="fund-tab-btn active" data-filter-status="all">
              All Requests <span class="badge badge-secondary">${totalCount}</span>
            </button>
            <button type="button" class="fund-tab-btn" data-filter-status="pending">
              Pending <span class="badge badge-warning text-dark">${pendingCount}</span>
            </button>
            <button type="button" class="fund-tab-btn" data-filter-status="approved">
              Approved <span class="badge badge-success">${approvedCount}</span>
            </button>
            <button type="button" class="fund-tab-btn" data-filter-status="rejected">
              Rejected <span class="badge badge-danger">${rejectedCount}</span>
            </button>
          </div>

          <div class="pfr-controls">
            <input type="text" id="fundTableSearch" class="pfr-search" placeholder="Search user, bank, UTR...">
            <select id="fundModeFilter" class="pfr-mode">
              <option value="">All Modes</option>
              <option value="UPI">UPI</option>
              <option value="IMPS">IMPS</option>
              <option value="NEFT">NEFT</option>
              <option value="RTGS">RTGS</option>
              <option value="CASH">Cash</option>
            </select>
          </div>
        </div>

        <div class="table-responsive">
          <table class="table table-hover table-fund mb-0" id="fundRequestsTable">
            <thead>
              <tr>
                <th class="text-center" style="width:36px;">#</th>
                <th>User Details</th>
                <th>Bank</th>
                <th class="text-right">Amount</th>
                <th>Mode</th>
                <th>Wallet</th>
                <th>Account</th>
                <th>UTR / Txn ID</th>
                <th class="text-center">Slip</th>
                <th>Requested At</th>
                <th>Action / Status</th>
              </tr>
            </thead>
            <tbody>
              ${rows || '<tr><td colspan="11" class="text-center py-4 text-muted font-weight-bold">No wallet fund requests found.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;

    const extraScripts = `
      <script>
        document.getElementById('refresh-requests').addEventListener('click', function () { location.reload(); });

        document.querySelectorAll('.copy-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var text = btn.getAttribute('data-copy');
            if (!text) return;
            navigator.clipboard.writeText(text).then(function () {
              var original = btn.innerHTML;
              btn.innerHTML = '<i class="fa fa-check text-success"></i>';
              setTimeout(function () { btn.innerHTML = original; }, 1500);
            }).catch(function () {});
          });
        });

        var tableRows = document.querySelectorAll('.fund-row');
        let currentStatus = ${JSON.stringify(isPendingView ? 'pending' : 'all')};

        if (currentStatus !== 'all') {
          document.querySelectorAll('.fund-tab-btn').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-filter-status') === currentStatus);
          });
        }

        function filterFundRows() {
          var query = (document.getElementById('fundTableSearch').value || '').trim().toLowerCase();
          var mode = (document.getElementById('fundModeFilter').value || '').toLowerCase();

          tableRows.forEach(function (row) {
            var rowStatus = (row.getAttribute('data-status') || '').toLowerCase();
            var rowMode = (row.getAttribute('data-mode') || '').toLowerCase();
            var rowSearch = row.getAttribute('data-search') || '';

            var match = true;
            if (currentStatus !== 'all' && rowStatus !== currentStatus) match = false;
            if (mode && !rowMode.includes(mode)) match = false;
            if (query && !rowSearch.includes(query)) match = false;

            row.style.display = match ? '' : 'none';
          });
        }

        document.querySelectorAll('.fund-tab-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            document.querySelectorAll('.fund-tab-btn').forEach(function (b) { b.classList.remove('active'); });
            btn.classList.add('active');
            currentStatus = btn.getAttribute('data-filter-status') || 'all';
            filterFundRows();
          });
        });

        document.getElementById('fundTableSearch').addEventListener('input', filterFundRows);
        document.getElementById('fundModeFilter').addEventListener('change', filterFundRows);
        filterFundRows();

        document.querySelectorAll('[data-action]').forEach(function (button) {
          button.addEventListener('click', async function () {
            var action = button.dataset.action;
            var note = '';
            if (action === 'reject') {
              note = prompt('Rejection reason / note for user:');
              if (note === null) return;
            } else {
              if (!confirm('Are you sure you want to approve this fund request and credit the wallet balance?')) {
                return;
              }
            }
            button.disabled = true;
            try {
              var response = await fetch('/api/admin/fund-requests/' + button.dataset.id + '/decision', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: action, note: note }),
              });
              var body = await response.json();
              if (!response.ok) throw new Error(body.error || 'Action could not be completed.');
              location.reload();
            } catch (error) {
              var msgEl = document.getElementById('fund-message');
              msgEl.className = 'alert alert-danger py-2 px-3 mb-2';
              msgEl.textContent = error.message;
              button.disabled = false;
            }
          });
        });
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Fund Requests - Admin Panel',
      activePath: currentPath,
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
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    });
    response.end(html);
  }

  return { sendAdminFundRequestsPage };
};
