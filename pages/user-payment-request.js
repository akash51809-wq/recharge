'use strict';

const { escapeHtml, useFullWidthContainers } = require('../lib/page-utils');
const { renderUserNavigation } = require('../config/user-panel-menu');
const { addPanelChrome } = require('../lib/panel-chrome');
const { getClientAmountWordsHelperScript } = require('../lib/amount-words');

/**
 * Payment Request page (`/accounts/list-payment-request`) for Buyer / API users.
 * Displays Admin-configured active banks, Fund Request Details submission form,
 * and live history of submitted payment requests.
 */
module.exports = function createUserPaymentRequestPage({
  db,
  formatMinorUnits,
  decryptFundField,
  getGeneralSettings,
}) {
  function getTodayIstDate() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  function formatDateIst(val) {
    if (!val) return '-';
    try {
      return new Date(val).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return String(val).slice(0, 19);
    }
  }

  function formatTxnDateOnly(val) {
    if (!val) return '-';
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return val.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    }
    return String(val).slice(0, 10);
  }

  async function sendUserPaymentRequestPage(user, response, queryParams = new URLSearchParams()) {
    const todayIst = getTodayIstDate();
    const filterStatus = String(queryParams.get('status') || '').trim().toLowerCase();
    const filterSearch = String(queryParams.get('search') || '').trim().toLowerCase();

    const genSettings = typeof getGeneralSettings === 'function' ? await getGeneralSettings() : {};
    const isMinFundEnabled = Boolean(genSettings.fundRequestMinAmountEnabled);
    const minFundAmount = isMinFundEnabled ? Math.max(1, parseFloat(genSettings.fundRequestMinAmount) || 100) : 0.01;

    const [walletRes, bankRes, reqRes] = await Promise.all([
      db.query(
        "SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1",
        [user.id],
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, bank_name, branch_name, account_holder, account_number, ifsc_code,
                billing_info, cash_deposit_charges, upi_id, qr_image_url, bank_logo_url,
                (qr_data IS NOT NULL) AS has_qr_data
         FROM admin_bank_accounts
         WHERE is_active = true
         ORDER BY created_at ASC`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT r.id, r.amount_minor, r.bank_code, r.bank_account_id, r.payment_mode, r.status,
                r.review_note, r.txn_date, r.user_remark, r.proof_mime, r.transaction_id_ciphertext,
                r.created_at,
                COALESCE(b.bank_name, r.bank_name, r.bank_code) AS display_bank,
                COALESCE(b.account_number, r.deposit_account) AS display_account
         FROM wallet_fund_requests r
         LEFT JOIN admin_bank_accounts b ON b.id = r.bank_account_id
         WHERE r.user_id = $1
         ORDER BY r.created_at DESC
         LIMIT 100`,
        [user.id],
      ).catch(() => ({ rows: [] })),
    ]);

    const walletMinor = BigInt(walletRes.rows[0]?.balance_minor || 0);
    const walletBalance = typeof formatMinorUnits === 'function'
      ? formatMinorUnits(walletMinor)
      : `${walletMinor / 100n}.${String(walletMinor % 100n).padStart(2, '0')}`;

    const activeBanks = bankRes.rows || [];
    const allRequests = reqRes.rows || [];

    const pendingCount = allRequests.filter((r) => String(r.status || '').toLowerCase() === 'pending').length;

    const decodedRequests = allRequests.map((r) => {
      let utr = '-';
      if (r.transaction_id_ciphertext && typeof decryptFundField === 'function') {
        try {
          utr = decryptFundField(r.transaction_id_ciphertext, 'transaction') || '-';
        } catch (_) {
          utr = '-';
        }
      }
      return { ...r, decodedUtr: utr };
    });

    const filteredRequests = decodedRequests.filter((r) => {
      if (filterStatus && String(r.status || '').toLowerCase() !== filterStatus) return false;
      if (filterSearch) {
        const hay = `${r.display_bank || ''} ${r.payment_mode || ''} ${r.decodedUtr || ''} ${r.user_remark || ''} ${r.review_note || ''}`.toLowerCase();
        if (!hay.includes(filterSearch)) return false;
      }
      return true;
    });

    const bankOptionsHtml = activeBanks.map((b) => {
      const label = `${b.bank_name}${b.branch_name ? ` (${b.branch_name})` : ''} — ${b.account_number}`;
      const qrSrc = b.has_qr_data ? `/api/bank-qr/${b.id}` : (b.qr_image_url || '');
      return `<option value="${escapeHtml(b.id)}"
        data-name="${escapeHtml(b.bank_name)}"
        data-branch="${escapeHtml(b.branch_name || 'Main Branch')}"
        data-holder="${escapeHtml(b.account_holder)}"
        data-account="${escapeHtml(b.account_number)}"
        data-ifsc="${escapeHtml(b.ifsc_code)}"
        data-upi="${escapeHtml(b.upi_id || '')}"
        data-qr="${escapeHtml(qrSrc)}"
        data-charges="${escapeHtml(b.cash_deposit_charges ? Number(b.cash_deposit_charges).toFixed(2) : '0.00')}"
        data-logo="/api/bank-logo/${escapeHtml(b.id)}">${escapeHtml(label)}</option>`;
    }).join('');

    const bankListRowsHtml = activeBanks.map((b) => {
      const feeText = Number(b.cash_deposit_charges || 0) > 0
        ? `₹${Number(b.cash_deposit_charges).toFixed(2)} fee`
        : 'Zero Fee';
      const qrSrc = b.has_qr_data ? `/api/bank-qr/${b.id}` : (b.qr_image_url || '');
      return `<div class="pr-bank-item" data-pick-bank="${escapeHtml(b.id)}">
        <div class="pr-bank-head">
          <div class="pr-bank-title-wrap">
            <img src="/api/bank-logo/${escapeHtml(b.id)}" class="pr-bank-logo" alt="" onerror="this.style.display='none'">
            <div>
              <div class="pr-bank-name">${escapeHtml(b.bank_name)}</div>
              <div class="pr-bank-sub">${escapeHtml(b.branch_name || 'Main Branch')} • ${escapeHtml(b.account_holder)}</div>
            </div>
          </div>
          <div class="d-flex align-items-center" style="gap:6px;">
            ${qrSrc ? `<a href="${escapeHtml(qrSrc)}" target="_blank" rel="noopener" title="View Bank QR"><img src="${escapeHtml(qrSrc)}" style="width:24px;height:24px;object-fit:contain;border-radius:4px;border:1px solid #bae6fd;background:#fff;" alt="QR" onerror="this.style.display='none'"></a>` : ''}
            <button type="button" class="pr-pick-btn" data-select-bank="${escapeHtml(b.id)}">Select</button>
          </div>
        </div>
        <div class="pr-bank-meta">
          <span class="pr-code-chip">
            <strong>A/C:</strong> <code id="ac_${escapeHtml(b.id)}">${escapeHtml(b.account_number)}</code>
            <button type="button" class="pr-mini-copy" data-copy-text="${escapeHtml(b.account_number)}" title="Copy Account Number"><i class="fa fa-copy"></i></button>
          </span>
          <span class="pr-code-chip">
            <strong>IFSC:</strong> <code>${escapeHtml(b.ifsc_code)}</code>
            <button type="button" class="pr-mini-copy" data-copy-text="${escapeHtml(b.ifsc_code)}" title="Copy IFSC"><i class="fa fa-copy"></i></button>
          </span>
          ${b.upi_id ? `<span class="pr-code-chip"><strong>UPI:</strong> <code>${escapeHtml(b.upi_id)}</code> <button type="button" class="pr-mini-copy" data-copy-text="${escapeHtml(b.upi_id)}" title="Copy UPI ID"><i class="fa fa-copy"></i></button></span>` : ''}
          <span class="pr-fee-tag">${escapeHtml(feeText)}</span>
        </div>
      </div>`;
    }).join('');

    const historyRowsHtml = filteredRequests.map((r, idx) => {
      const minor = BigInt(r.amount_minor || 0);
      const amtStr = typeof formatMinorUnits === 'function'
        ? formatMinorUnits(minor)
        : `${minor / 100n}.${String(minor % 100n).padStart(2, '0')}`;
      const st = String(r.status || 'pending').toLowerCase();
      const statusBadge = st === 'approved'
        ? '<span class="pr-st-badge approved">Approved</span>'
        : (st === 'rejected'
          ? '<span class="pr-st-badge rejected">Rejected</span>'
          : '<span class="pr-st-badge pending">Pending</span>');
      const txnDisplay = r.txn_date ? formatTxnDateOnly(r.txn_date) : formatTxnDateOnly(r.created_at);
      const proofHtml = r.proof_mime
        ? `<a href="/api/fund-requests/proof/${escapeHtml(r.id)}" target="_blank" rel="noopener" class="pr-proof-link"><i class="fa fa-image"></i> View</a>`
        : '<span class="text-muted">—</span>';

      return `<tr>
        <td class="text-center text-muted font-weight-bold">${idx + 1}</td>
        <td class="text-nowrap">${escapeHtml(formatDateIst(r.created_at))}</td>
        <td class="text-nowrap font-weight-bold">${escapeHtml(txnDisplay)}</td>
        <td>
          <div class="d-flex align-items-center" style="gap:6px;">
            ${r.bank_account_id ? `<img src="/api/bank-logo/${escapeHtml(r.bank_account_id)}" style="width:20px;height:20px;object-fit:contain;border-radius:4px;" alt="" onerror="this.style.display='none'">` : ''}
            <div>
              <div class="font-weight-bold text-dark">${escapeHtml(r.display_bank || 'Bank')}</div>
              ${r.display_account ? `<small class="text-muted font-monospace">${escapeHtml(r.display_account)}</small>` : ''}
            </div>
          </div>
        </td>
        <td><span class="pr-mode-tag">${escapeHtml(r.payment_mode || '-')}</span></td>
        <td><code class="pr-utr-code">${escapeHtml(r.decodedUtr || '-')}</code></td>
        <td class="text-right font-weight-bold text-primary">₹${escapeHtml(amtStr)}</td>
        <td class="pr-rem-cell" title="${escapeHtml(r.user_remark || '')}">${escapeHtml(r.user_remark || '—')}</td>
        <td class="text-center">${proofHtml}</td>
        <td class="text-center">${statusBadge}</td>
        <td class="pr-rem-cell" title="${escapeHtml(r.review_note || '')}">${escapeHtml(r.review_note || '—')}</td>
      </tr>`;
    }).join('');

    const navigationHtml = renderUserNavigation('single', '/accounts/list-payment-request');

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no">
  <title>Payment Request - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/css/style.css">
  <link rel="stylesheet" href="/assets/css/icons.css">
  <style>
    .pr-wrap { width: 100%; padding: 2px 0 8px; }
    .pr-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }
    .pr-title-area { display: flex; align-items: center; gap: 8px; }
    .pr-title-area h4 { margin: 0; font-size: 16.5px; font-weight: 800; color: #0f2942; letter-spacing: -0.2px; }
    .pr-sub-pill {
      background: #e0f2fe;
      color: #0369a1;
      border: 1px solid #bae6fd;
      border-radius: 99px;
      padding: 2px 10px;
      font-size: 10.5px;
      font-weight: 800;
    }
    .pr-stats-pills { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pr-bal-pill {
      background: linear-gradient(145deg, #ecfdf5, #d1fae5);
      border: 1px solid #a7f3d0;
      color: #065f46;
      padding: 4px 12px;
      border-radius: 10px;
      font-size: 11.5px;
      font-weight: 800;
      box-shadow: 0 4px 10px -4px rgba(5, 150, 105, 0.25);
    }
    .pr-pend-pill {
      background: linear-gradient(145deg, #fffbeb, #fef3c7);
      border: 1px solid #fde68a;
      color: #92400e;
      padding: 4px 11px;
      border-radius: 10px;
      font-size: 11.5px;
      font-weight: 800;
    }

    .pr-top-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.38fr) minmax(0, 1fr);
      gap: 10px;
      margin-bottom: 10px;
      align-items: start;
    }
    @media (max-width: 991px) {
      .pr-top-grid { grid-template-columns: 1fr; }
    }

    .pr-card {
      background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96) 0%, rgba(242,248,254,0.92) 100%));
      border: 1px solid rgba(255, 255, 255, 0.95);
      border-top: 2.5px solid #0284c7;
      border-radius: 13px;
      box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
      overflow: hidden;
    }
    .pr-card-head {
      padding: 8px 13px;
      background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .pr-card-head h5 {
      margin: 0;
      font-size: 13px;
      font-weight: 800;
      color: #ffffff;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .pr-card-head small { font-size: 10.5px; color: #e0f2fe; font-weight: 600; }
    .pr-card-body { padding: 11px 13px; }

    .pr-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 9px 11px;
    }
    @media (max-width: 575px) {
      .pr-form-grid { grid-template-columns: 1fr; }
    }
    .pr-span-2 { grid-column: 1 / -1; }

    .pr-lbl {
      display: block;
      margin: 0 0 3px;
      font-size: 11px;
      font-weight: 800;
      color: #1e3a5f;
    }
    .pr-lbl .req { color: #dc2626; }
    .pr-input, .pr-select {
      width: 100%;
      height: 32px;
      padding: 4px 9px;
      font-size: 12px;
      font-weight: 600;
      color: #0f2942;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .pr-input:focus, .pr-select:focus {
      border-color: #0284c7;
      box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14);
    }
    input[type=number]::-webkit-inner-spin-button,
    input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
    input[type=number] { -moz-appearance: textfield; }

    .pr-amt-words {
      display: none;
      margin-top: 4px;
      padding: 3px 8px;
      font-size: 10.5px;
      font-weight: 700;
      color: #047857;
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      border-radius: 6px;
      line-height: 1.3;
    }
    .pr-hint { font-size: 10px; color: #64748b; margin-top: 2px; display: block; }

    .pr-selected-bank-box {
      display: none;
      margin-top: 6px;
      padding: 7px 10px;
      background: linear-gradient(145deg, #f0f9ff, #e0f2fe);
      border: 1px solid #bae6fd;
      border-radius: 9px;
      font-size: 11px;
      color: #0f2942;
    }
    .pr-selected-bank-box.show { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }

    .pr-upload-box {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 5px 9px;
      background: #f8fafc;
      border: 1px dashed #94a3b8;
      border-radius: 8px;
      min-height: 36px;
    }
    .pr-upload-box input[type="file"] { font-size: 11px; width: 100%; }
    .pr-proof-thumb {
      display: none;
      width: 34px;
      height: 34px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      flex-shrink: 0;
    }

    .pr-form-foot {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pr-status-msg { font-size: 11.5px; font-weight: 700; min-height: 18px; }
    .pr-btn-row { display: flex; align-items: center; gap: 7px; margin-left: auto; }
    .pr-btn {
      height: 32px;
      padding: 0 15px;
      border: none;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .pr-btn-reset { background: #e2e8f0; color: #334155; }
    .pr-btn-reset:hover { background: #cbd5e1; }
    .pr-btn-submit {
      background: linear-gradient(145deg, #38bdf8, #0284c7);
      color: #ffffff;
      box-shadow: 0 6px 14px -4px rgba(2, 132, 199, 0.45);
    }
    .pr-btn-submit:disabled { opacity: 0.65; cursor: not-allowed; }

    /* Right Panel: Admin Bank List */
    .pr-bank-list { display: flex; flex-direction: column; gap: 7px; max-height: 358px; overflow-y: auto; }
    .pr-bank-item {
      padding: 8px 10px;
      background: #ffffff;
      border: 1px solid #dbe7f3;
      border-radius: 10px;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .pr-bank-item.active-bank {
      border-color: #0284c7;
      background: #f0f9ff;
      box-shadow: 0 4px 12px -4px rgba(2, 132, 199, 0.22);
    }
    .pr-bank-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
    .pr-bank-title-wrap { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .pr-bank-logo { width: 26px; height: 26px; object-fit: contain; border-radius: 5px; border: 1px solid #e2e8f0; background: #fff; flex-shrink: 0; }
    .pr-bank-name { font-size: 12px; font-weight: 800; color: #0f2942; line-height: 1.2; }
    .pr-bank-sub { font-size: 10.5px; color: #64748b; font-weight: 600; }
    .pr-pick-btn {
      padding: 3px 9px;
      font-size: 10.5px;
      font-weight: 800;
      border: 1px solid #bae6fd;
      border-radius: 6px;
      background: #e0f2fe;
      color: #0369a1;
      cursor: pointer;
      flex-shrink: 0;
    }
    .pr-pick-btn:hover { background: #0284c7; color: #ffffff; border-color: #0284c7; }
    .pr-bank-meta { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    .pr-code-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 2px 6px;
      font-size: 10.5px;
      color: #334155;
    }
    .pr-code-chip code { font-weight: 800; color: #0f2942; background: none; padding: 0; }
    .pr-mini-copy { border: none; background: none; color: #0284c7; padding: 0 2px; cursor: pointer; font-size: 10.5px; }
    .pr-fee-tag { font-size: 10px; font-weight: 700; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 1px 6px; border-radius: 99px; }

    /* History Table */
    .pr-toolbar {
      padding: 7px 12px;
      background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
      border-bottom: 1px solid #d8e5f3;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pr-filter-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .pr-flt-input, .pr-flt-select {
      height: 27px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      background: #fff;
      color: #0f2942;
    }
    .pr-table { margin: 0; font-size: 11.5px; }
    .pr-table thead th {
      background: #1e293b;
      color: #f8fafc;
      font-size: 10.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      padding: 7px 9px;
      border: none;
      white-space: nowrap;
    }
    .pr-table tbody td { padding: 6px 9px; vertical-align: middle; border-color: #e2e8f0; }
    .pr-mode-tag {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 6px;
      background: #e0f2fe;
      color: #0369a1;
      font-size: 10.5px;
      font-weight: 800;
      white-space: nowrap;
    }
    .pr-utr-code {
      background: #f1f5f9;
      color: #0f172a;
      padding: 2px 6px;
      border-radius: 5px;
      font-size: 11px;
      font-weight: 700;
    }
    .pr-rem-cell { max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #475569; }
    .pr-proof-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 6px;
      background: #eff6ff;
      color: #1d4ed8 !important;
      border: 1px solid #bfdbfe;
      font-size: 10.5px;
      font-weight: 700;
      text-decoration: none !important;
    }
    .pr-st-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 99px;
      font-size: 10.5px;
      font-weight: 800;
    }
    .pr-st-badge.pending { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
    .pr-st-badge.approved { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
    .pr-st-badge.rejected { background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
    .font-monospace { font-family: SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace; }
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">
    ${navigationHtml}
    <main class="main-content">
      <div class="container-fluid px-2">
        <div class="pr-wrap">
          <div class="pr-header">
            <div class="pr-title-area">
              <h4>Payment Request</h4>
              <span class="pr-sub-pill">Accounts</span>
            </div>
            <div class="pr-stats-pills">
              <span class="pr-bal-pill"><i class="fa fa-wallet mr-1"></i>Wallet Balance: ₹${escapeHtml(walletBalance)}</span>
              <span class="pr-pend-pill"><i class="fa fa-clock-o mr-1"></i>Pending: ${pendingCount}</span>
            </div>
          </div>

          <div class="pr-top-grid">
            <!-- Left: Fund Request Details Form -->
            <section class="pr-card" aria-label="Fund Request Details">
              <div class="pr-card-head">
                <h5><i class="fa fa-send"></i> Fund Request Details</h5>
                <small>${isMinFundEnabled ? `Min Request: ₹${minFundAmount.toFixed(2)}` : 'Instant Verification Queue'}</small>
              </div>
              <div class="pr-card-body">
                <form id="paymentRequestForm" autocomplete="off">
                  <div class="pr-form-grid">
                    <div>
                      <label class="pr-lbl" for="prBankId">Select Bank <span class="req">*</span></label>
                      <select id="prBankId" name="bankId" class="pr-select" required>
                        <option value="">-- Select Company Bank --</option>
                        ${bankOptionsHtml}
                      </select>
                    </div>

                    <div>
                      <label class="pr-lbl" for="prPaymentMode">Payment Mode <span class="req">*</span></label>
                      <select id="prPaymentMode" name="paymentMode" class="pr-select" required>
                        <option value="">-- Select Payment Mode --</option>
                        <option value="IMPS">IMPS</option>
                        <option value="NEFT">NEFT</option>
                        <option value="RTGS">RTGS</option>
                        <option value="UPI">UPI</option>
                        <option value="Cash in Bank">Cash in Bank</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Cash Deposit">Cash Deposit</option>
                      </select>
                    </div>

                    <div id="prSelectedBankInfo" class="pr-selected-bank-box pr-span-2" aria-live="polite"></div>

                    <div>
                      <label class="pr-lbl" for="prAmount">Amount (₹) <span class="req">*</span></label>
                      <input id="prAmount" name="amount" type="number" class="pr-input" min="${minFundAmount}" max="10000000" step="0.01" placeholder="${isMinFundEnabled ? `Min ₹${minFundAmount.toFixed(2)}` : 'Enter amount, e.g. 5000'}" required>
                      <div id="prAmountWords" class="pr-amt-words"></div>
                    </div>

                    <div>
                      <label class="pr-lbl" for="prTxnDate">Txn Date <span class="req">*</span></label>
                      <input id="prTxnDate" name="txnDate" type="date" class="pr-input" value="${escapeHtml(todayIst)}" max="${escapeHtml(todayIst)}" required>
                      <span class="pr-hint">Default today; select previous date via calendar if paid earlier.</span>
                    </div>

                    <div>
                      <label class="pr-lbl" for="prUtr">UTR Number <span class="req">*</span></label>
                      <input id="prUtr" name="transactionId" type="text" class="pr-input font-monospace" maxlength="80" placeholder="Enter unique Bank UTR / Ref Number" required>
                    </div>

                    <div>
                      <label class="pr-lbl" for="prProof">Attach Screenshot <span style="font-weight:500;color:#64748b;">(Max 512 KB)</span></label>
                      <div class="pr-upload-box">
                        <input id="prProof" name="proof" type="file" accept="image/png,image/jpeg,image/webp,image/gif">
                        <img id="prProofPreview" class="pr-proof-thumb" alt="Screenshot Preview">
                      </div>
                    </div>

                    <div class="pr-span-2">
                      <label class="pr-lbl" for="prRemark">Remark <span class="req">*</span></label>
                      <input id="prRemark" name="remark" type="text" class="pr-input" maxlength="300" placeholder="Enter payment remark / depositor reference" required>
                    </div>
                  </div>

                  <div class="pr-form-foot">
                    <div id="prFormMsg" class="pr-status-msg text-danger" role="status" aria-live="polite"></div>
                    <div class="pr-btn-row">
                      <button type="button" id="prResetBtn" class="pr-btn pr-btn-reset"><i class="fa fa-undo"></i> Reset</button>
                      <button type="submit" id="prSubmitBtn" class="pr-btn pr-btn-submit"><i class="fa fa-check-circle"></i> Submit Request</button>
                    </div>
                  </div>
                </form>
              </div>
            </section>

            <!-- Right: Admin Added Bank Details -->
            <section class="pr-card" aria-label="Company Bank Accounts">
              <div class="pr-card-head">
                <h5><i class="fa fa-university"></i> Company Bank Details</h5>
                <small>${activeBanks.length} Active Bank(s)</small>
              </div>
              <div class="pr-card-body">
                <div class="pr-bank-list">
                  ${bankListRowsHtml || '<div class="text-center py-4 text-muted font-weight-bold">No active bank account configured by Admin yet.</div>'}
                </div>
              </div>
            </section>
          </div>

          <!-- Bottom: Payment Request History -->
          <section class="pr-card" aria-label="Payment Request History">
            <div class="pr-toolbar">
              <div style="font-size:12.5px;font-weight:800;color:#0f2942;">
                <i class="fa fa-history text-primary mr-1"></i> Recent Payment Requests (${filteredRequests.length})
              </div>
              <form method="GET" action="/accounts/list-payment-request" class="pr-filter-row">
                <input type="text" name="search" class="pr-flt-input" value="${escapeHtml(filterSearch)}" placeholder="Search UTR / Bank / Remark...">
                <select name="status" class="pr-flt-select">
                  <option value="">All Status</option>
                  <option value="pending"${filterStatus === 'pending' ? ' selected' : ''}>Pending</option>
                  <option value="approved"${filterStatus === 'approved' ? ' selected' : ''}>Approved</option>
                  <option value="rejected"${filterStatus === 'rejected' ? ' selected' : ''}>Rejected</option>
                </select>
                <button type="submit" class="pr-btn pr-btn-submit" style="height:27px;padding:0 11px;font-size:11px;">Filter</button>
                <a href="/accounts/list-payment-request" class="pr-btn pr-btn-reset" style="height:27px;padding:0 10px;font-size:11px;text-decoration:none;">Reset</a>
              </form>
            </div>
            <div class="table-responsive">
              <table class="table table-hover pr-table">
                <thead>
                  <tr>
                    <th class="text-center">#</th>
                    <th>Requested At</th>
                    <th>Txn Date</th>
                    <th>Bank</th>
                    <th>Payment Mode</th>
                    <th>UTR Number</th>
                    <th class="text-right">Amount</th>
                    <th>Remark</th>
                    <th class="text-center">Screenshot</th>
                    <th class="text-center">Status</th>
                    <th>Admin Note</th>
                  </tr>
                </thead>
                <tbody>
                  ${historyRowsHtml || '<tr><td colspan="11" class="text-center py-4 text-muted font-weight-bold">No payment request submitted yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  </div>
</div>

<script src="/assets/js/jquery-3.5.1.min.js"></script>
<script src="/assets/plugins/bootstrap/js/bootstrap.bundle.min.js"></script>
<script src="/auth-client.js"></script>
<script>
(function () {
  ${getClientAmountWordsHelperScript()}
  bindAmountWordsDisplay('prAmount', 'prAmountWords');

  var defaultTxnDate = ${JSON.stringify(todayIst)};
  var minFundAmount = ${JSON.stringify(minFundAmount)};
  var isMinFundEnabled = ${JSON.stringify(isMinFundEnabled)};

  var bankSel = document.getElementById('prBankId');
  var bankInfoBox = document.getElementById('prSelectedBankInfo');
  var proofInput = document.getElementById('prProof');
  var proofPreview = document.getElementById('prProofPreview');
  var form = document.getElementById('paymentRequestForm');
  var msgEl = document.getElementById('prFormMsg');
  var submitBtn = document.getElementById('prSubmitBtn');
  var resetBtn = document.getElementById('prResetBtn');

  function esc(v) {
    return String(v || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function updateSelectedBankPreview() {
    var val = bankSel ? bankSel.value : '';
    document.querySelectorAll('.pr-bank-item').forEach(function (el) {
      el.classList.toggle('active-bank', el.dataset.pickBank === val);
    });
    if (!val || !bankSel) {
      bankInfoBox.classList.remove('show');
      bankInfoBox.innerHTML = '';
      return;
    }
    var opt = bankSel.options[bankSel.selectedIndex];
    if (!opt) return;
    var acc = opt.dataset.account || '';
    var ifsc = opt.dataset.ifsc || '';
    var holder = opt.dataset.holder || '';
    var upi = opt.dataset.upi || '';
    var logo = opt.dataset.logo || '';
    var qr = opt.dataset.qr || '';
    bankInfoBox.innerHTML =
      '<div class="d-flex align-items-center" style="gap:8px;">' +
        (logo ? '<img src="' + esc(logo) + '" style="width:28px;height:28px;object-fit:contain;border-radius:5px;background:#fff;border:1px solid #bae6fd;" onerror="this.style.display=\\'none\\'">' : '') +
        '<div><strong>' + esc(opt.dataset.name) + '</strong> (' + esc(holder) + ')<br>' +
        '<span>A/C: <code>' + esc(acc) + '</code> &bull; IFSC: <code>' + esc(ifsc) + '</code>' + (upi ? ' &bull; UPI: <code>' + esc(upi) + '</code>' : '') + '</span></div>' +
      '</div>' +
      '<div class="d-flex align-items-center" style="gap:7px;">' +
        (qr ? '<a href="' + esc(qr) + '" target="_blank" rel="noopener" title="Scan QR"><img src="' + esc(qr) + '" style="width:32px;height:32px;object-fit:contain;border-radius:5px;background:#fff;border:1px solid #bae6fd;"></a>' : '') +
        '<span class="pr-fee-tag">Fee: ₹' + esc(opt.dataset.charges || '0.00') + '</span>' +
      '</div>';
    bankInfoBox.classList.add('show');
  }

  if (bankSel) bankSel.addEventListener('change', updateSelectedBankPreview);

  document.querySelectorAll('[data-select-bank]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (bankSel) {
        bankSel.value = btn.dataset.selectBank;
        updateSelectedBankPreview();
        bankSel.focus();
      }
    });
  });

  document.querySelectorAll('[data-copy-text]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var txt = btn.dataset.copyText || '';
      if (!txt) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).catch(function () {});
      }
      var ico = btn.querySelector('i');
      if (ico) {
        ico.className = 'fa fa-check text-success';
        setTimeout(function () { ico.className = 'fa fa-copy'; }, 1100);
      }
    });
  });

  if (proofInput) {
    proofInput.addEventListener('change', function () {
      var file = proofInput.files && proofInput.files[0];
      if (!file) {
        proofPreview.style.display = 'none';
        proofPreview.src = '';
        return;
      }
      if (file.size > 524288) {
        msgEl.className = 'pr-status-msg text-danger';
        msgEl.textContent = 'Screenshot must be 512 KB or smaller.';
        proofInput.value = '';
        proofPreview.style.display = 'none';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        proofPreview.src = String(reader.result || '');
        proofPreview.style.display = 'block';
      };
      reader.readAsDataURL(file);
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      form.reset();
      document.getElementById('prTxnDate').value = defaultTxnDate;
      proofPreview.style.display = 'none';
      proofPreview.src = '';
      msgEl.textContent = '';
      updateSelectedBankPreview();
      var amtEl = document.getElementById('prAmount');
      if (amtEl && typeof amtEl.__updateWordsDisplay === 'function') amtEl.__updateWordsDisplay();
    });
  }

  if (form) {
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      msgEl.className = 'pr-status-msg text-danger';
      msgEl.textContent = '';

      var bankId = bankSel ? bankSel.value : '';
      var opt = bankSel ? bankSel.options[bankSel.selectedIndex] : null;
      var bankName = opt ? (opt.dataset.name || '') : '';
      var paymentMode = document.getElementById('prPaymentMode').value;
      var amountStr = String(document.getElementById('prAmount').value || '').trim();
      var amountNum = parseFloat(amountStr);
      var txnDate = document.getElementById('prTxnDate').value;
      var utr = String(document.getElementById('prUtr').value || '').trim();
      var remark = String(document.getElementById('prRemark').value || '').trim();

      if (!bankId) { msgEl.textContent = 'Please select a bank.'; return; }
      if (!paymentMode) { msgEl.textContent = 'Please select payment mode.'; return; }
      if (isNaN(amountNum) || amountNum <= 0) { msgEl.textContent = 'Please enter a valid amount.'; return; }
      if (isMinFundEnabled && amountNum < minFundAmount) {
        msgEl.textContent = 'Minimum fund request amount is ₹' + minFundAmount.toFixed(2) + '.';
        return;
      }
      if (!txnDate) { msgEl.textContent = 'Please select transaction date.'; return; }
      if (txnDate > defaultTxnDate) { msgEl.textContent = 'Transaction date cannot be in the future.'; return; }
      if (!utr) { msgEl.textContent = 'UTR Number is required.'; return; }
      if (!remark) { msgEl.textContent = 'Remark is required.'; return; }

      var proof = null;
      var file = proofInput && proofInput.files ? proofInput.files[0] : null;
      if (file) {
        if (file.size > 524288) {
          msgEl.textContent = 'Screenshot image must be under 512 KB.';
          return;
        }
        proof = {
          mime: file.type,
          base64: await new Promise(function (resolve, reject) {
            var rd = new FileReader();
            rd.onload = function () { resolve(String(rd.result || '').split(',')[1] || ''); };
            rd.onerror = reject;
            rd.readAsDataURL(file);
          }),
        };
      }

      submitBtn.disabled = true;
      msgEl.className = 'pr-status-msg text-info';
      msgEl.textContent = 'Submitting payment request...';

      try {
        var res = await fetch('/api/fund-requests', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            bankId: bankId,
            bankCode: bankName || bankId,
            paymentMode: paymentMode,
            amount: amountStr,
            walletType: 'Prepaid',
            txnDate: txnDate,
            transactionId: utr,
            remark: remark,
            requireRemark: true,
            proof: proof,
          }),
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to submit payment request.');

        msgEl.className = 'pr-status-msg text-success';
        msgEl.textContent = data.message || 'Payment request submitted successfully!';
        setTimeout(function () { location.reload(); }, 950);
      } catch (err) {
        msgEl.className = 'pr-status-msg text-danger';
        msgEl.textContent = err.message;
        submitBtn.disabled = false;
      }
    });
  }
})();
</script>
</body>
</html>`;

    const fullHtml = useFullWidthContainers(html);
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    response.end(await addPanelChrome(fullHtml, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/accounts/list-payment-request',
    }));
  }

  return { sendUserPaymentRequestPage, getTodayIstDate };
};
