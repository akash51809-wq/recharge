'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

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
 * Fund Transfer Report Page (`/admin/payments/fund-transfer-report`).
 * Filters: From Date, To Date, User, Payment Mode + Submit & Download buttons.
 * Defaults to current IST date on initial load.
 * Table columns: SL No, User Name, Date with Time, Payment Mode, Amount, UTR No + footer Amount total.
 */
module.exports = function createAdminFundTransferReportPage({
  db,
  formatMinorUnits,
  decryptFundField,
}) {
  function getTodayIstDate() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  function formatIstDateTime(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  }

  function fmtMinor(minorVal) {
    const val = BigInt(minorVal || 0);
    if (typeof formatMinorUnits === 'function') {
      return formatMinorUnits(val);
    }
    const sign = val < 0n ? '-' : '';
    const abs = val < 0n ? -val : val;
    return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
  }

  function parseFilters(searchParams = new URLSearchParams()) {
    const todayIst = getTodayIstDate();
    const hasExplicitDateParams = searchParams.has('fromDate') || searchParams.has('toDate');
    const rawFrom = String(searchParams.get('fromDate') || '').trim();
    const rawTo = String(searchParams.get('toDate') || '').trim();

    const fromDate = hasExplicitDateParams ? (/^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : '') : todayIst;
    const toDate = hasExplicitDateParams ? (/^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : '') : todayIst;
    const userId = String(searchParams.get('userId') || '').trim();
    const paymentMode = String(searchParams.get('paymentMode') || '').trim();

    return {
      fromDate,
      toDate,
      userId,
      paymentMode,
    };
  }

  async function queryReportRows(filters) {
    const conditions = ["r.status = 'approved'"];
    const values = [];
    const add = (val) => {
      values.push(val);
      return `$${values.length}`;
    };

    if (filters.fromDate) {
      conditions.push(`r.created_at >= (${add(filters.fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.toDate) {
      conditions.push(`r.created_at < (((${add(filters.toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.userId) {
      if (UUID_REGEX.test(filters.userId)) {
        conditions.push(`r.user_id = ${add(filters.userId)}`);
      } else {
        const uLike = add(`%${filters.userId}%`);
        conditions.push(`(u.username ILIKE ${uLike} OR COALESCE(u.name, '') ILIKE ${uLike} OR COALESCE(u.business_name, '') ILIKE ${uLike})`);
      }
    }
    if (filters.paymentMode) {
      conditions.push(`LOWER(COALESCE(r.payment_mode, '')) = LOWER(${add(filters.paymentMode)})`);
    }

    const query = `
      SELECT r.id, r.user_id, r.amount_minor, r.payment_mode, r.transaction_id_ciphertext,
             r.user_remark, r.created_at,
             COALESCE(b.bank_name, r.bank_name, r.bank_code) AS bank_display,
             u.username, u.name, COALESCE(u.business_name, '') AS business_name
      FROM wallet_fund_requests r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN admin_bank_accounts b ON b.id = r.bank_account_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY r.created_at DESC
      LIMIT 2000
    `;
    const res = await db.query(query, values);
    return res.rows || [];
  }

  function decodeUtr(row) {
    if (!row.transaction_id_ciphertext || typeof decryptFundField !== 'function') return '-';
    try {
      return decryptFundField(row.transaction_id_ciphertext, 'transaction') || '-';
    } catch (_) {
      return '-';
    }
  }

  function csvCell(v) {
    return `"${String(v ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
  }

  function streamCsv(rows, filters, response) {
    let totalMinor = 0n;
    const header = ['SL No', 'User Name', 'Date with Time (IST)', 'Payment Mode', 'Amount (INR)', 'UTR No'].join(',') + '\r\n';
    const body = rows.map((row, idx) => {
      const amtMinor = BigInt(row.amount_minor || 0);
      totalMinor += amtMinor;
      const userLabel = row.business_name
        ? `${row.business_name} (${row.username})`
        : `${row.name || row.username} (${row.username})`;
      return [
        csvCell(idx + 1),
        csvCell(userLabel),
        csvCell(formatIstDateTime(row.created_at)),
        csvCell(row.payment_mode || '-'),
        csvCell(fmtMinor(amtMinor)),
        csvCell(decodeUtr(row)),
      ].join(',');
    }).join('\r\n');

    const totalRow = `\r\n${csvCell('TOTAL')},${csvCell('')},${csvCell('')},${csvCell('')},${csvCell(fmtMinor(totalMinor))},${csvCell('')}\r\n`;
    const filename = `fund-transfer-report-${filters.fromDate || 'all'}_to_${filters.toDate || 'all'}.csv`;

    response.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    });
    response.end('\uFEFF' + header + body + (rows.length > 0 ? totalRow : ''));
  }

  async function sendAdminFundTransferReportPage(admin, response, searchParams = new URLSearchParams()) {
    const filters = parseFilters(searchParams);
    const isDownload = searchParams.get('download') === 'csv' || searchParams.get('format') === 'csv';

    const [usersRes, rows] = await Promise.all([
      isDownload
        ? Promise.resolve({ rows: [] })
        : db.query(
          `SELECT id, username, name, COALESCE(business_name, '') AS business_name
           FROM users
           WHERE role = 'user' AND deleted_at IS NULL
           ORDER BY COALESCE(NULLIF(business_name, ''), name, username) ASC`,
        ).catch(() => ({ rows: [] })),
      queryReportRows(filters),
    ]);

    if (isDownload) {
      return streamCsv(rows, filters, response);
    }

    let totalMinor = 0n;
    const rowsHtml = rows.length === 0
      ? '<tr><td colspan="6" class="text-center py-4 text-muted font-weight-bold">No fund transfer records found for selected filters.</td></tr>'
      : rows.map((row, idx) => {
          const amtMinor = BigInt(row.amount_minor || 0);
          totalMinor += amtMinor;
          const userLabel = row.business_name
            ? `${row.business_name} (${row.username})`
            : `${row.name || row.username} (${row.username})`;
          const utr = decodeUtr(row);
          const mode = String(row.payment_mode || '-');
          return `
            <tr>
              <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
              <td>
                <strong class="text-dark">${escapeHtml(userLabel)}</strong>
                ${row.bank_display ? `<small class="text-muted d-block">${escapeHtml(row.bank_display)}</small>` : ''}
              </td>
              <td class="text-nowrap font-monospace">${escapeHtml(formatIstDateTime(row.created_at))}</td>
              <td><span class="badge badge-info px-2 py-1">${escapeHtml(mode)}</span></td>
              <td class="text-right font-weight-bold text-success font-monospace">₹${escapeHtml(fmtMinor(amtMinor))}</td>
              <td><code class="text-dark font-weight-bold">${escapeHtml(utr)}</code></td>
            </tr>
          `;
        }).join('');

    const totalFormatted = fmtMinor(totalMinor);
    const downloadParams = new URLSearchParams();
    downloadParams.set('fromDate', filters.fromDate);
    downloadParams.set('toDate', filters.toDate);
    if (filters.userId) downloadParams.set('userId', filters.userId);
    if (filters.paymentMode) downloadParams.set('paymentMode', filters.paymentMode);
    downloadParams.set('download', 'csv');
    const downloadUrl = `/admin/payments/fund-transfer-report?${downloadParams.toString()}`;

    const userOptionsHtml = (usersRes.rows || []).map((u) => {
      const label = u.business_name
        ? `${u.business_name} (${u.username})`
        : `${u.name || u.username} (${u.username})`;
      const sel = filters.userId === u.id ? ' selected' : '';
      return `<option value="${escapeHtml(u.id)}"${sel}>${escapeHtml(label)}</option>`;
    }).join('');

    const modeOptionsHtml = ALLOWED_PAYMENT_MODES.map((m) => {
      const sel = filters.paymentMode.toLowerCase() === m.toLowerCase() ? ' selected' : '';
      return `<option value="${escapeHtml(m)}"${sel}>${escapeHtml(m)}</option>`;
    }).join('');

    const extraCss = `
      .ftr-filter-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        padding: 9px 12px;
        margin-bottom: 8px;
      }
      .ftr-filter-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(135px, 1fr)) auto;
        gap: 8px;
        align-items: end;
      }
      @media (max-width: 980px) {
        .ftr-filter-grid { grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); }
      }
      .ftr-field label {
        display: block; font-size: 10.5px; font-weight: 800; color: #334155;
        margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.25px;
      }
      .ftr-input {
        width: 100%; height: 31px; padding: 3px 9px; font-size: 12px; font-weight: 600;
        color: #0f2942; background: #ffffff; border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
      }
      .ftr-input:focus { border-color: #0284c7; box-shadow: 0 0 0 2.5px rgba(2,132,199,0.16); }
      .ftr-btns { display: flex; align-items: center; gap: 6px; }
      .ftr-btn-submit {
        height: 31px; padding: 0 14px; border: none; border-radius: 8px;
        background: linear-gradient(135deg, #059669, #047857); color: #fff;
        font-size: 12px; font-weight: 800; cursor: pointer;
      }
      .ftr-btn-download {
        height: 31px; padding: 0 13px; border-radius: 8px;
        background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff !important;
        font-size: 12px; font-weight: 800; display: inline-flex; align-items: center; text-decoration: none !important;
      }
      .ftr-table-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .ftr-table th {
        background: #f1f6fc; color: #1e3a5f; font-size: 11px; font-weight: 800;
        text-transform: uppercase; letter-spacing: 0.3px; padding: 7px 10px; border-top: none;
      }
      .ftr-table td {
        padding: 6px 10px; font-size: 12px; vertical-align: middle; border-color: #edf2f7;
      }
      .ftr-table tfoot td {
        background: linear-gradient(180deg, #eff6ff 0%, #e0f2fe 100%);
        border-top: 2px solid #93c5fd;
        font-size: 13px; font-weight: 900; color: #0f2942; padding: 8px 10px;
      }
    `;

    const bodyHtml = `
      <section class="ftr-filter-card" aria-label="Fund Transfer Report Filters">
        <form method="GET" action="/admin/payments/fund-transfer-report" id="fundTransferReportFilterForm">
          <div class="ftr-filter-grid">
            <div class="ftr-field">
              <label for="ftrFromDate">From Date</label>
              <input type="date" id="ftrFromDate" name="fromDate" class="ftr-input" value="${escapeHtml(filters.fromDate)}">
            </div>
            <div class="ftr-field">
              <label for="ftrToDate">To Date</label>
              <input type="date" id="ftrToDate" name="toDate" class="ftr-input" value="${escapeHtml(filters.toDate)}">
            </div>
            <div class="ftr-field">
              <label for="ftrUserId">User</label>
              <select id="ftrUserId" name="userId" class="ftr-input">
                <option value="">All Users</option>
                ${userOptionsHtml}
              </select>
            </div>
            <div class="ftr-field">
              <label for="ftrPaymentMode">Payment Mode</label>
              <select id="ftrPaymentMode" name="paymentMode" class="ftr-input">
                <option value="">All Payment Modes</option>
                ${modeOptionsHtml}
              </select>
            </div>
            <div class="ftr-btns">
              <button type="submit" class="ftr-btn-submit"><i class="fa fa-search mr-1"></i> Submit</button>
              <a href="${escapeHtml(downloadUrl)}" class="ftr-btn-download" id="btnFtrDownload"><i class="fa fa-download mr-1"></i> Download</a>
            </div>
          </div>
        </form>
      </section>

      <section class="ftr-table-card" aria-label="Fund Transfer Report Table">
        <div class="table-responsive">
          <table class="table table-hover mb-0 ftr-table">
            <thead>
              <tr>
                <th class="text-center" style="width:65px;">SL No</th>
                <th>User Name</th>
                <th>Date with Time</th>
                <th>Payment Mode</th>
                <th class="text-right">Amount</th>
                <th>UTR No</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="4" class="text-right">Total Amount (${rows.length} entries):</td>
                <td class="text-right font-monospace text-success" id="ftrTotalAmount">₹${escapeHtml(totalFormatted)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    `;

    const html = renderAdminShellPage({
      title: 'Fund Transfer Report - Admin Panel',
      activePath: '/admin/payments/fund-transfer-report',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });
    response.end(html);
  }

  return {
    sendAdminFundTransferReportPage,
  };
};
