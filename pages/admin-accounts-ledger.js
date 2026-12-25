'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Admin Accounts Ledger Page (`/admin/accounts/ledger`).
 * Filters: From Date, To Date, User + Quick View, Detail, Download (Excel .xls).
 * Quick View: clear summary of Opening Balance, Purchase, Recharge Value, Earn Commission, Debit, Credit, Closing Balance.
 * Detail: full chronological 1-by-1 ledger starting with Opening Balance and ending with Closing Balance.
 */
module.exports = function createAdminAccountsLedgerPage({ db, formatMinorUnits }) {
  function getTodayIstDate() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  function fmtMinor(minorVal) {
    const val = BigInt(minorVal || 0);
    const abs = val < 0n ? -val : val;
    if (typeof formatMinorUnits === 'function') {
      return (val < 0n ? '-' : '') + formatMinorUnits(abs);
    }
    return `${val < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
  }

  function fmtBalWithSign(minorVal) {
    const val = BigInt(minorVal || 0);
    const abs = val < 0n ? -val : val;
    const str = typeof formatMinorUnits === 'function'
      ? formatMinorUnits(abs)
      : `${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
    const tag = val >= 0n ? 'Cr' : 'Dr';
    return `₹${str} (${tag})`;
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

  function buildNarration(row) {
    const ref = String(row.reference_type || '').toLowerCase();
    const entry = String(row.entry_type || '').toLowerCase();
    const desc = String(row.description || '').trim();
    if (desc) {
      if (ref === 'buyer_margin') return `Commission / Margin Earned — ${desc}`;
      return desc;
    }
    if (ref === 'fund_request') return 'Purchase / Wallet Added (Fund Request)';
    if (ref === 'incoming_sms_auto_credit') return 'Wallet Auto-Credited (Bank SMS)';
    if (ref === 'manual_admin_update') return entry === 'debit' ? 'Wallet Debit by Admin' : 'Wallet Credit by Admin';
    if (ref === 'recharge_order') return 'Recharge Debit';
    if (ref === 'buyer_margin') return 'Commission / Margin Earned on Recharge';
    if (ref === 'fail_recharge' || ref === 'admin_failed_refund' || ref === 'recharge_dispute_refund') {
      return 'Recharge Refund Credit';
    }
    if (entry === 'refund') return 'Wallet Refund Credit';
    return row.reference_type || (entry === 'debit' ? 'Wallet Debit' : 'Wallet Credit');
  }

  function excelCellSafe(val) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return escapeHtml(s);
  }

  async function computeLedgerData(selectedUserId, fromDate, toDate) {
    const startTs = `${fromDate} 00:00:00+05:30`;
    const endTs = `${toDate} 23:59:59.999+05:30`;
    const hasSpecificUser = Boolean(selectedUserId && selectedUserId !== 'all' && UUID_REGEX.test(selectedUserId));

    const openValues = [startTs];
    const openUserCond = hasSpecificUser ? ` AND w.user_id = $2` : '';
    if (hasSpecificUser) openValues.push(selectedUserId);

    const periodValues = [startTs, endTs];
    const periodUserCond = hasSpecificUser ? ` AND w.user_id = $3` : '';
    const rechargeUserCond = hasSpecificUser ? ` AND r.user_id = $3` : '';
    if (hasSpecificUser) periodValues.push(selectedUserId);

    const walletValues = hasSpecificUser ? [selectedUserId] : [];
    const walletSql = hasSpecificUser
      ? `SELECT COALESCE(balance_minor, 0)::text AS balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1`
      : `SELECT COALESCE(SUM(w.balance_minor), 0)::text AS balance_minor FROM wallets w JOIN users u ON u.id = w.user_id WHERE w.currency = 'INR' AND u.role = 'user' AND u.deleted_at IS NULL`;

    const [openRes, periodEntriesRes, successRechRes, walletRes] = await Promise.all([
      db.query(
        `SELECT COALESCE(SUM(CASE WHEN w.entry_type = 'debit' THEN -w.amount_minor ELSE w.amount_minor END), 0)::text AS opening_minor
         FROM wallet_entries w
         JOIN users u ON u.id = w.user_id
         WHERE u.role = 'user' AND u.deleted_at IS NULL
           AND w.created_at < $1::timestamptz${openUserCond}`,
        openValues,
      ).catch(() => ({ rows: [{ opening_minor: '0' }] })),
      db.query(
        `SELECT w.id, w.user_id, w.amount_minor, w.entry_type, w.reference_type, w.reference_id,
                w.idempotency_key, w.description, w.created_at,
                u.username, u.name, COALESCE(u.business_name, '') AS business_name
         FROM wallet_entries w
         JOIN users u ON u.id = w.user_id
         WHERE u.role = 'user' AND u.deleted_at IS NULL
           AND w.created_at >= $1::timestamptz AND w.created_at <= $2::timestamptz${periodUserCond}
         ORDER BY w.created_at ASC, w.id ASC`,
        periodValues,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT COUNT(*)::int AS cnt,
                COALESCE(SUM(r.amount_minor), 0)::text AS gross_minor,
                COALESCE(SUM(r.margin_minor), 0)::text AS order_margin_minor
         FROM recharge_orders r
         JOIN users u ON u.id = r.user_id
         WHERE u.role = 'user' AND u.deleted_at IS NULL
           AND LOWER(r.status) = 'successful'
           AND r.created_at >= $1::timestamptz AND r.created_at <= $2::timestamptz${rechargeUserCond}`,
        periodValues,
      ).catch(() => ({ rows: [{ cnt: 0, gross_minor: '0', order_margin_minor: '0' }] })),
      db.query(walletSql, walletValues).catch(() => ({ rows: [{ balance_minor: '0' }] })),
    ]);

    const openingMinor = BigInt(openRes.rows[0]?.opening_minor || 0);
    const entries = periodEntriesRes.rows || [];

    let purchaseAddedMinor = 0n;
    let earnCommissionMinor = 0n;
    let refundMinor = 0n;
    let totalDebitMinor = 0n;
    let totalCreditMinor = 0n;
    let runningBal = openingMinor;

    const detailRows = entries.map((row, idx) => {
      const amt = BigInt(row.amount_minor || 0);
      const entry = String(row.entry_type || '').toLowerCase();
      const ref = String(row.reference_type || '').toLowerCase();
      const isDebit = entry === 'debit';

      if (isDebit) {
        runningBal -= amt;
        totalDebitMinor += amt;
      } else {
        runningBal += amt;
        totalCreditMinor += amt;
        if (ref === 'buyer_margin' || ref === 'recharge_commission' || ref === 'commission') {
          earnCommissionMinor += amt;
        } else if (entry === 'refund' || ref.includes('refund') || ref === 'fail_recharge') {
          refundMinor += amt;
        } else {
          purchaseAddedMinor += amt;
        }
      }

      const userLabel = row.business_name
        ? `${row.business_name} (${row.username})`
        : `${row.name || row.username} (${row.username})`;

      return {
        slNo: idx + 1,
        createdAt: row.created_at,
        userLabel,
        narration: buildNarration(row),
        entryType: isDebit ? 'Debit' : 'Credit',
        debitMinor: isDebit ? amt : 0n,
        creditMinor: !isDebit ? amt : 0n,
        balanceMinor: runningBal,
      };
    });

    const closingMinor = openingMinor + totalCreditMinor - totalDebitMinor;
    const rechargeValueMinor = BigInt(successRechRes.rows[0]?.gross_minor || 0);
    const rechargeCount = Number(successRechRes.rows[0]?.cnt || 0);
    const currentWalletMinor = BigInt(walletRes.rows[0]?.balance_minor || 0);

    return {
      openingMinor,
      purchaseAddedMinor,
      rechargeValueMinor,
      rechargeCount,
      earnCommissionMinor,
      refundMinor,
      totalDebitMinor,
      totalCreditMinor,
      closingMinor,
      currentWalletMinor,
      detailRows,
    };
  }

  function streamExcelDownload(data, selectedUserLabel, fromDate, toDate, response) {
    const filename = `admin-ledger-${fromDate}_to_${toDate}.xls`;
    const detailHtmlRows = data.detailRows.map((r) => `
      <tr>
        <td>${r.slNo}</td>
        <td>${excelCellSafe(formatIstDateTime(r.createdAt))}</td>
        <td>${excelCellSafe(r.userLabel)}</td>
        <td>${excelCellSafe(r.narration)}</td>
        <td>${excelCellSafe(r.entryType)}</td>
        <td style="text-align:right;">${r.debitMinor > 0n ? fmtMinor(r.debitMinor) : ''}</td>
        <td style="text-align:right;">${r.creditMinor > 0n ? fmtMinor(r.creditMinor) : ''}</td>
        <td style="text-align:right;">${excelCellSafe(fmtBalWithSign(r.balanceMinor))}</td>
      </tr>
    `).join('');

    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="UTF-8"></head>
<body>
  <table border="1" cellspacing="0" cellpadding="4">
    <tr><th colspan="8" style="background:#0284c7;color:#ffffff;">Account Ledger Summary — ${excelCellSafe(selectedUserLabel)} (${excelCellSafe(fromDate)} to ${excelCellSafe(toDate)})</th></tr>
    <tr>
      <th>Opening Balance</th>
      <th>Purchase (Added)</th>
      <th>Recharge Value (${data.rechargeCount})</th>
      <th>Earn Commission</th>
      <th>Refund</th>
      <th>Total Debit</th>
      <th>Total Credit</th>
      <th>Closing Balance</th>
    </tr>
    <tr>
      <td>${excelCellSafe(fmtBalWithSign(data.openingMinor))}</td>
      <td>${fmtMinor(data.purchaseAddedMinor)}</td>
      <td>${fmtMinor(data.rechargeValueMinor)}</td>
      <td>${fmtMinor(data.earnCommissionMinor)}</td>
      <td>${fmtMinor(data.refundMinor)}</td>
      <td>${fmtMinor(data.totalDebitMinor)}</td>
      <td>${fmtMinor(data.totalCreditMinor)}</td>
      <td>${excelCellSafe(fmtBalWithSign(data.closingMinor))}</td>
    </tr>
  </table>
  <br>
  <table border="1" cellspacing="0" cellpadding="4">
    <tr style="background:#e2e8f0;">
      <th>SL No</th>
      <th>Date &amp; Time (IST)</th>
      <th>User / Party</th>
      <th>Narration / Detail</th>
      <th>Type</th>
      <th>Debit (INR)</th>
      <th>Credit (INR)</th>
      <th>Balance (INR)</th>
    </tr>
    <tr>
      <td>-</td>
      <td>${excelCellSafe(fromDate)} 00:00:00</td>
      <td>${excelCellSafe(selectedUserLabel)}</td>
      <td><strong>Opening Balance</strong></td>
      <td>Opening</td>
      <td></td>
      <td></td>
      <td style="text-align:right;"><strong>${excelCellSafe(fmtBalWithSign(data.openingMinor))}</strong></td>
    </tr>
    ${detailHtmlRows}
    <tr>
      <td>-</td>
      <td>${excelCellSafe(toDate)} 23:59:59</td>
      <td>${excelCellSafe(selectedUserLabel)}</td>
      <td><strong>Closing Balance</strong></td>
      <td>Closing</td>
      <td style="text-align:right;"><strong>${fmtMinor(data.totalDebitMinor)}</strong></td>
      <td style="text-align:right;"><strong>${fmtMinor(data.totalCreditMinor)}</strong></td>
      <td style="text-align:right;"><strong>${excelCellSafe(fmtBalWithSign(data.closingMinor))}</strong></td>
    </tr>
  </table>
</body>
</html>`;

    response.writeHead(200, {
      'content-type': 'application/vnd.ms-excel; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    });
    response.end('\uFEFF' + html);
  }

  async function sendAdminAccountsLedgerPage(admin, response, searchParams = new URLSearchParams()) {
    const todayIst = getTodayIstDate();
    const rawFrom = String(searchParams.get('fromDate') || todayIst).trim();
    const rawTo = String(searchParams.get('toDate') || todayIst).trim();
    const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : todayIst;
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : todayIst;
    const rawView = String(searchParams.get('view') || 'summary').trim().toLowerCase();
    const activeView = rawView === 'detail' ? 'detail' : 'summary';
    const isDownload = searchParams.get('download') === 'excel' || searchParams.get('format') === 'excel' || searchParams.get('download') === 'csv';

    const usersRes = await db.query(
      `SELECT id, username, name, COALESCE(business_name, '') AS business_name
       FROM users
       WHERE role = 'user' AND deleted_at IS NULL
       ORDER BY COALESCE(NULLIF(business_name, ''), name, username) ASC`,
    ).catch(() => ({ rows: [] }));
    const usersList = usersRes.rows || [];

    const selectedUserId = String(searchParams.get('userId') || (usersList[0]?.id || 'all')).trim();
    const selectedUserObj = usersList.find((u) => u.id === selectedUserId) || null;
    const selectedUserLabel = selectedUserObj
      ? (selectedUserObj.business_name
        ? `${selectedUserObj.business_name} (${selectedUserObj.username})`
        : `${selectedUserObj.name || selectedUserObj.username} (${selectedUserObj.username})`)
      : 'All Users';

    const data = await computeLedgerData(selectedUserId, fromDate, toDate);

    if (isDownload) {
      return streamExcelDownload(data, selectedUserLabel, fromDate, toDate, response);
    }

    const userOptionsHtml = usersList.map((u) => {
      const label = u.business_name
        ? `${u.business_name} (${u.name || u.username} · ${u.username})`
        : `${u.name || u.username} (${u.username})`;
      const sel = selectedUserId === u.id ? ' selected' : '';
      return `<option value="${escapeHtml(u.id)}"${sel}>${escapeHtml(label)}</option>`;
    }).join('');

    const excelParams = new URLSearchParams();
    excelParams.set('fromDate', fromDate);
    excelParams.set('toDate', toDate);
    excelParams.set('userId', selectedUserId);
    excelParams.set('view', activeView);
    excelParams.set('download', 'excel');
    const excelUrl = `/admin/accounts/ledger?${excelParams.toString()}`;

    const summarySectionHtml = `
      <section class="al-card" aria-label="Quick View Summary">
        <div class="al-card-head">
          <span><i class="fa fa-calculator mr-1"></i> Account Quick View Summary — ${escapeHtml(selectedUserLabel)}</span>
          <span class="al-head-sub">${escapeHtml(fromDate)} to ${escapeHtml(toDate)} (IST)</span>
        </div>
        <div class="al-summary-grid">
          <div class="al-sum-row">
            <span class="al-sum-lbl">Opening Balance <small>(Before ${escapeHtml(fromDate)})</small></span>
            <strong class="al-sum-val text-primary font-monospace">${escapeHtml(fmtBalWithSign(data.openingMinor))}</strong>
          </div>
          <div class="al-sum-row">
            <span class="al-sum-lbl">Purchase <small>(Fund Transfers, Approved Topups &amp; Admin Credits)</small></span>
            <strong class="al-sum-val text-success font-monospace">+₹${escapeHtml(fmtMinor(data.purchaseAddedMinor))}</strong>
          </div>
          <div class="al-sum-row">
            <span class="al-sum-lbl">Recharge Value <small>(${data.rechargeCount} Successful Recharge${data.rechargeCount === 1 ? '' : 's'})</small></span>
            <strong class="al-sum-val text-dark font-monospace">₹${escapeHtml(fmtMinor(data.rechargeValueMinor))}</strong>
          </div>
          <div class="al-sum-row">
            <span class="al-sum-lbl">Earn Commission <small>(Margin / Commission Credited)</small></span>
            <strong class="al-sum-val text-info font-monospace">+₹${escapeHtml(fmtMinor(data.earnCommissionMinor))}</strong>
          </div>
          <div class="al-sum-row">
            <span class="al-sum-lbl">Total Debit <small>(Recharges + Wallet Debits)</small></span>
            <strong class="al-sum-val text-danger font-monospace">-₹${escapeHtml(fmtMinor(data.totalDebitMinor))}</strong>
          </div>
          <div class="al-sum-row">
            <span class="al-sum-lbl">Total Credit <small>(Purchase + Commission + Refunds)</small></span>
            <strong class="al-sum-val text-success font-monospace">+₹${escapeHtml(fmtMinor(data.totalCreditMinor))}</strong>
          </div>
          <div class="al-sum-row al-sum-closing">
            <span class="al-sum-lbl">Closing Balance <small>(Opening + Credit − Debit)</small></span>
            <strong class="al-sum-val text-primary font-monospace" id="alClosingBalVal">${escapeHtml(fmtBalWithSign(data.closingMinor))}</strong>
          </div>
        </div>
      </section>
    `;

    const detailRowsHtml = data.detailRows.map((r) => `
      <tr>
        <td class="text-center font-weight-bold text-muted">${r.slNo}</td>
        <td class="font-monospace text-nowrap">${escapeHtml(formatIstDateTime(r.createdAt))}</td>
        <td><strong class="text-dark">${escapeHtml(r.userLabel)}</strong></td>
        <td>${escapeHtml(r.narration)}</td>
        <td class="text-center">
          ${r.entryType === 'Debit'
            ? '<span class="badge badge-danger px-2 py-0">Debit</span>'
            : '<span class="badge badge-success px-2 py-0">Credit</span>'}
        </td>
        <td class="text-right font-monospace font-weight-bold text-danger">
          ${r.debitMinor > 0n ? `₹${escapeHtml(fmtMinor(r.debitMinor))}` : '-'}
        </td>
        <td class="text-right font-monospace font-weight-bold text-success">
          ${r.creditMinor > 0n ? `₹${escapeHtml(fmtMinor(r.creditMinor))}` : '-'}
        </td>
        <td class="text-right font-monospace font-weight-bold text-primary">
          ${escapeHtml(fmtBalWithSign(r.balanceMinor))}
        </td>
      </tr>
    `).join('');

    const detailSectionHtml = `
      <section class="al-card" aria-label="Detail Ledger Entries">
        <div class="al-card-head">
          <span><i class="fa fa-list-alt mr-1"></i> Detailed Ledger Statement — ${escapeHtml(selectedUserLabel)}</span>
          <span class="al-head-sub">${data.detailRows.length} Entry(ies)</span>
        </div>
        <div class="table-responsive">
          <table class="table table-hover mb-0 al-table">
            <thead>
              <tr>
                <th class="text-center" style="width:55px;">SL No</th>
                <th>Date &amp; Time (IST)</th>
                <th>User</th>
                <th>Narration / Detail</th>
                <th class="text-center">Type</th>
                <th class="text-right">Debit (₹)</th>
                <th class="text-right">Credit (₹)</th>
                <th class="text-right">Balance (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr class="al-row-special">
                <td class="text-center font-weight-bold">—</td>
                <td class="font-monospace">${escapeHtml(fromDate)} 00:00:00</td>
                <td><strong>${escapeHtml(selectedUserLabel)}</strong></td>
                <td><strong>Opening Balance</strong></td>
                <td class="text-center"><span class="badge badge-info px-2 py-0">Opening</span></td>
                <td class="text-right font-monospace">-</td>
                <td class="text-right font-monospace">-</td>
                <td class="text-right font-monospace font-weight-bold text-primary">${escapeHtml(fmtBalWithSign(data.openingMinor))}</td>
              </tr>
              ${detailRowsHtml || '<tr><td colspan="8" class="text-center py-4 text-muted font-weight-bold">No transactions recorded in this date range.</td></tr>'}
              <tr class="al-row-special al-row-closing">
                <td class="text-center font-weight-bold">—</td>
                <td class="font-monospace">${escapeHtml(toDate)} 23:59:59</td>
                <td><strong>${escapeHtml(selectedUserLabel)}</strong></td>
                <td><strong>Closing Balance</strong></td>
                <td class="text-center"><span class="badge badge-primary px-2 py-0">Closing</span></td>
                <td class="text-right font-monospace font-weight-bold text-danger">₹${escapeHtml(fmtMinor(data.totalDebitMinor))}</td>
                <td class="text-right font-monospace font-weight-bold text-success">₹${escapeHtml(fmtMinor(data.totalCreditMinor))}</td>
                <td class="text-right font-monospace font-weight-bold text-primary">${escapeHtml(fmtBalWithSign(data.closingMinor))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    `;

    const extraCss = `
      .al-filter-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        padding: 9px 12px;
        margin-bottom: 9px;
      }
      .al-filter-grid {
        display: grid;
        grid-template-columns: 150px 150px minmax(220px, 1fr) auto;
        gap: 8px;
        align-items: end;
      }
      @media (max-width: 980px) {
        .al-filter-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
      }
      .al-field label {
        display: block; font-size: 10.5px; font-weight: 800; color: #334155;
        margin-bottom: 2px; text-transform: uppercase;
      }
      .al-input {
        width: 100%; height: 31px; padding: 3px 9px; font-size: 12px; font-weight: 600;
        color: #0f2942; background: #fff; border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
      }
      .al-btns { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .al-btn {
        height: 31px; padding: 0 13px; border: none; border-radius: 8px;
        font-size: 12px; font-weight: 800; color: #fff !important;
        display: inline-flex; align-items: center; gap: 5px; cursor: pointer; text-decoration: none !important;
      }
      .al-btn-quick { background: linear-gradient(135deg, #0284c7, #0369a1); }
      .al-btn-detail { background: linear-gradient(135deg, #4f46e5, #4338ca); }
      .al-btn-excel { background: linear-gradient(135deg, #059669, #047857); }
      .al-btn.active { box-shadow: 0 0 0 3px rgba(14,165,233,0.3); }

      .al-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .al-card-head {
        padding: 8px 13px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #ffffff; font-size: 12.5px; font-weight: 800;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      }
      .al-head-sub { font-size: 11px; opacity: 0.92; font-weight: 600; }

      .al-summary-grid { padding: 4px 14px 8px; }
      .al-sum-row {
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
        padding: 9px 4px; border-bottom: 1px solid #e2e8f0;
      }
      .al-sum-row:last-child { border-bottom: none; }
      .al-sum-lbl { font-size: 12.5px; font-weight: 700; color: #1e293b; }
      .al-sum-lbl small { color: #64748b; font-weight: 600; margin-left: 4px; }
      .al-sum-val { font-size: 14px; font-weight: 900; }
      .al-sum-closing {
        background: linear-gradient(90deg, #eff6ff 0%, #e0f2fe 100%);
        padding: 10px 10px; border-radius: 8px; margin-top: 4px; border: 1px solid #bfdbfe;
      }

      .al-table th {
        background: #f1f6fc; color: #1e3a5f; font-size: 10.5px; font-weight: 800;
        text-transform: uppercase; padding: 6px 9px; border-top: none;
      }
      .al-table td {
        padding: 6px 9px; font-size: 11.5px; vertical-align: middle; border-color: #edf2f7;
      }
      .al-row-special { background: #f0f9ff; }
      .al-row-closing { background: #e0f2fe; border-top: 2px solid #93c5fd; }
    `;

    const bodyHtml = `
      <section class="al-filter-card" aria-label="Account Ledger Filters">
        <form method="GET" action="/admin/accounts/ledger" id="adminLedgerFilterForm">
          <div class="al-filter-grid">
            <div class="al-field">
              <label for="alFromDate">From Date</label>
              <input type="date" id="alFromDate" name="fromDate" class="al-input" value="${escapeHtml(fromDate)}">
            </div>
            <div class="al-field">
              <label for="alToDate">To Date</label>
              <input type="date" id="alToDate" name="toDate" class="al-input" value="${escapeHtml(toDate)}">
            </div>
            <div class="al-field">
              <label for="alUserId">User</label>
              <select id="alUserId" name="userId" class="al-input">
                <option value="all"${selectedUserId === 'all' ? ' selected' : ''}>All Users</option>
                ${userOptionsHtml}
              </select>
            </div>
            <div class="al-btns">
              <button type="submit" name="view" value="summary" class="al-btn al-btn-quick${activeView === 'summary' ? ' active' : ''}" id="btnAlQuickView">
                <i class="fa fa-eye"></i> Quick View
              </button>
              <button type="submit" name="view" value="detail" class="al-btn al-btn-detail${activeView === 'detail' ? ' active' : ''}" id="btnAlDetail">
                <i class="fa fa-list"></i> Detail
              </button>
              <a href="${escapeHtml(excelUrl)}" class="al-btn al-btn-excel" id="btnAlDownload">
                <i class="fa fa-file-excel-o"></i> Download
              </a>
            </div>
          </div>
        </form>
      </section>

      ${activeView === 'detail' ? detailSectionHtml : summarySectionHtml}
    `;

    const html = renderAdminShellPage({
      title: 'Accounts Ledger - Admin Panel',
      activePath: '/admin/accounts/ledger',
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
    sendAdminAccountsLedgerPage,
    computeLedgerData,
  };
};
