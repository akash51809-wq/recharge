'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

/**
 * User Panel Ledger Page (`/accounts/ledger`).
 * Supports From Date / To Date filters and 3 actions:
 *   1. Show Summary: Opening Balance, Added Balance, Success Recharge Value, Refund Value, Earn Margin, Closing Balance.
 *   2. Show Details: Chronological wallet ledger with Opening Balance first row, every debit/credit/commission/refund row, and Closing Balance last row.
 *   3. Download: CSV export of the selected Summary or Details view.
 */
module.exports = function createUserLedgerPage({ db, formatMinorUnits }) {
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
    const numStr = typeof formatMinorUnits === 'function'
      ? formatMinorUnits(abs)
      : `${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
    const tag = val >= 0n ? 'Cr' : 'Dr';
    return `₹${numStr} (${tag})`;
  }

  function formatIstDateTime(value) {
    if (!value) return '-';
    const d = new Date(value);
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

  function csvCell(val) {
    return `"${String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
  }

  function buildNarration(row) {
    const ref = String(row.reference_type || '').toLowerCase();
    const entry = String(row.entry_type || '').toLowerCase();
    const desc = String(row.description || '').trim();
    if (desc) {
      if (ref === 'buyer_margin') return `Commission / Margin Earned — ${desc}`;
      return desc;
    }
    if (ref === 'fund_request') return 'Wallet Topup Approved (Fund Request)';
    if (ref === 'incoming_sms_auto_credit') return 'Wallet Auto-Credited (Bank SMS)';
    if (ref === 'manual_admin_update') return entry === 'debit' ? 'Wallet Debited by Admin' : 'Wallet Credited by Admin';
    if (ref === 'recharge_order') return 'Recharge Debit';
    if (ref === 'buyer_margin') return 'Commission / Margin Earned on Recharge';
    if (ref === 'fail_recharge') return 'Recharge Failed Auto-Refund';
    if (ref === 'admin_failed_refund') return 'Refund for Failed Recharge';
    if (ref === 'recharge_dispute_refund') return 'Dispute Accepted & Refunded';
    if (entry === 'refund') return 'Wallet Refund Credit';
    return row.reference_type || (entry === 'debit' ? 'Wallet Debit' : 'Wallet Credit');
  }

  async function computeLedgerData(userId, fromDate, toDate) {
    const startTs = `${fromDate} 00:00:00+05:30`;
    const endTs = `${toDate} 23:59:59.999+05:30`;

    const [openRes, periodEntriesRes, successRechRes, walletRes] = await Promise.all([
      db.query(
        `SELECT COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN -amount_minor ELSE amount_minor END), 0)::text AS opening_minor
         FROM wallet_entries
         WHERE user_id = $1 AND created_at < $2::timestamptz`,
        [userId, startTs],
      ).catch(() => ({ rows: [{ opening_minor: '0' }] })),
      db.query(
        `SELECT id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description, created_at
         FROM wallet_entries
         WHERE user_id = $1 AND created_at >= $2::timestamptz AND created_at <= $3::timestamptz
         ORDER BY created_at ASC, id ASC`,
        [userId, startTs, endTs],
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT COUNT(*)::int AS cnt,
                COALESCE(SUM(amount_minor), 0)::text AS gross_minor,
                COALESCE(SUM(margin_minor), 0)::text AS order_margin_minor
         FROM recharge_orders
         WHERE user_id = $1
           AND LOWER(status) = 'successful'
           AND created_at >= $2::timestamptz
           AND created_at <= $3::timestamptz`,
        [userId, startTs, endTs],
      ).catch(() => ({ rows: [{ cnt: 0, gross_minor: '0', order_margin_minor: '0' }] })),
      db.query(
        "SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1",
        [userId],
      ).catch(() => ({ rows: [{ balance_minor: '0' }] })),
    ]);

    const openingMinor = BigInt(openRes.rows[0]?.opening_minor || 0);
    const entries = periodEntriesRes.rows || [];

    let addedBalanceMinor = 0n;
    let refundValueMinor = 0n;
    let earnMarginMinor = 0n;
    let totalPeriodCreditMinor = 0n;
    let totalPeriodDebitMinor = 0n;
    let totalRechargeDebitMinor = 0n;
    let manualDebitMinor = 0n;

    let runningBal = openingMinor;
    const detailRows = entries.map((row, idx) => {
      const amt = BigInt(row.amount_minor || 0);
      const entry = String(row.entry_type || '').toLowerCase();
      const ref = String(row.reference_type || '').toLowerCase();
      const isDebit = entry === 'debit';

      if (isDebit) {
        runningBal -= amt;
        totalPeriodDebitMinor += amt;
        if (ref === 'recharge_order') totalRechargeDebitMinor += amt;
        else manualDebitMinor += amt;
      } else {
        runningBal += amt;
        totalPeriodCreditMinor += amt;
        if (entry === 'refund' || ref.includes('refund') || ref === 'fail_recharge') {
          refundValueMinor += amt;
        } else if (ref === 'buyer_margin' || ref === 'recharge_commission' || ref === 'commission') {
          earnMarginMinor += amt;
        } else {
          addedBalanceMinor += amt;
        }
      }

      return {
        slNo: idx + 1,
        createdAt: row.created_at,
        narration: buildNarration(row),
        refType: row.reference_type || '',
        idempotencyKey: row.idempotency_key || '',
        debitMinor: isDebit ? amt : 0n,
        creditMinor: !isDebit ? amt : 0n,
        balanceMinor: runningBal,
      };
    });

    const closingMinor = openingMinor + totalPeriodCreditMinor - totalPeriodDebitMinor;
    const successRechargeMinor = BigInt(successRechRes.rows[0]?.gross_minor || 0);
    const successRechargeCount = Number(successRechRes.rows[0]?.cnt || 0);
    const currentWalletMinor = BigInt(walletRes.rows[0]?.balance_minor || 0);

    // Other debits (e.g. pending/failed order debits not yet refunded, or manual admin debits)
    // so Summary reconciles cleanly alongside Success Recharge Value.
    const otherDebitMinor = totalPeriodDebitMinor > successRechargeMinor
      ? (totalPeriodDebitMinor - successRechargeMinor)
      : 0n;

    return {
      openingMinor,
      addedBalanceMinor,
      successRechargeMinor,
      successRechargeCount,
      refundValueMinor,
      earnMarginMinor,
      totalPeriodCreditMinor,
      totalPeriodDebitMinor,
      totalRechargeDebitMinor,
      manualDebitMinor,
      otherDebitMinor,
      closingMinor,
      currentWalletMinor,
      detailRows,
    };
  }

  async function sendUserLedgerPage(user, response, searchParams = new URLSearchParams()) {
    const todayIst = getTodayIstDate();
    const rawFrom = String(searchParams.get('fromDate') || todayIst).trim();
    const rawTo = String(searchParams.get('toDate') || todayIst).trim();
    const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : todayIst;
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : todayIst;
    const finalFrom = fromDate <= toDate ? fromDate : toDate;
    const finalTo = fromDate <= toDate ? toDate : fromDate;

    const rawMode = String(searchParams.get('mode') || 'summary').trim().toLowerCase();
    const mode = rawMode === 'details' ? 'details' : 'summary';

    const data = await computeLedgerData(user.id, finalFrom, finalTo);

    if (searchParams.get('download') === 'csv') {
      if (mode === 'details') {
        const lines = [
          ['Sl No', 'Date Time', 'Narration / Detail', 'Debit (INR)', 'Credit (INR)', 'Balance'].join(','),
          [
            csvCell('—'),
            csvCell(`${finalFrom} 00:00:00 IST`),
            csvCell(`Opening Balance (${data.openingMinor >= 0n ? 'Cr' : 'Dr'})`),
            csvCell(data.openingMinor < 0n ? fmtMinor(-data.openingMinor) : ''),
            csvCell(data.openingMinor >= 0n ? fmtMinor(data.openingMinor) : ''),
            csvCell(fmtBalWithSign(data.openingMinor)),
          ].join(','),
          ...data.detailRows.map((r) => [
            csvCell(r.slNo),
            csvCell(formatIstDateTime(r.createdAt)),
            csvCell(r.narration),
            csvCell(r.debitMinor > 0n ? fmtMinor(r.debitMinor) : ''),
            csvCell(r.creditMinor > 0n ? fmtMinor(r.creditMinor) : ''),
            csvCell(fmtBalWithSign(r.balanceMinor)),
          ].join(',')),
          [
            csvCell('—'),
            csvCell(`${finalTo} 23:59:59 IST`),
            csvCell(`Closing Balance (${data.closingMinor >= 0n ? 'Cr' : 'Dr'})`),
            csvCell(data.totalPeriodDebitMinor > 0n ? fmtMinor(data.totalPeriodDebitMinor) : '0.00'),
            csvCell(data.totalPeriodCreditMinor > 0n ? fmtMinor(data.totalPeriodCreditMinor) : '0.00'),
            csvCell(fmtBalWithSign(data.closingMinor)),
          ].join(','),
        ];
        response.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="ledger-details-${finalFrom}-to-${finalTo}.csv"`,
          'cache-control': 'no-store',
        });
        response.end(lines.join('\r\n'));
        return;
      }

      const summaryCsvRows = [
        ['Particular', 'Amount (INR)'],
        ['Opening Balance', fmtBalWithSign(data.openingMinor)],
        ['Added Balance', data.addedBalanceMinor > 0n ? fmtMinor(data.addedBalanceMinor) : ''],
        ['Success Recharge Value', data.successRechargeMinor > 0n ? fmtMinor(data.successRechargeMinor) : ''],
        ['Refund Value', data.refundValueMinor > 0n ? fmtMinor(data.refundValueMinor) : ''],
        ['Earn Margin', data.earnMarginMinor > 0n ? fmtMinor(data.earnMarginMinor) : ''],
        ...(data.otherDebitMinor > 0n ? [['Pending / Failed / Other Debits', fmtMinor(data.otherDebitMinor)]] : []),
        ['Closing Balance', fmtBalWithSign(data.closingMinor)],
      ];
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="ledger-summary-${finalFrom}-to-${finalTo}.csv"`,
        'cache-control': 'no-store',
      });
      response.end(summaryCsvRows.map((row) => row.map(csvCell).join(',')).join('\r\n'));
      return;
    }

    const summaryRows = [
      {
        label: 'Opening Balance',
        sub: `Balance before ${finalFrom} 00:00 IST`,
        valHtml: `<span class="lg-val lg-open">${escapeHtml(fmtBalWithSign(data.openingMinor))}</span>`,
        type: 'open',
      },
      {
        label: 'Today Add Balance',
        sub: 'Approved Fund Requests, SMS Auto-Credits & Admin Credits',
        valHtml: data.addedBalanceMinor > 0n
          ? `<span class="lg-val lg-credit">+ ₹${escapeHtml(fmtMinor(data.addedBalanceMinor))}</span>`
          : '',
        type: 'credit',
      },
      {
        label: 'Today Success Recharge Value',
        sub: data.successRechargeCount > 0 ? `${data.successRechargeCount} successful recharge(s)` : 'Successful recharges in selected period',
        valHtml: data.successRechargeMinor > 0n
          ? `<span class="lg-val lg-debit">- ₹${escapeHtml(fmtMinor(data.successRechargeMinor))}</span>`
          : '',
        type: 'debit',
      },
      {
        label: 'Today Refund Value',
        sub: 'Failed recharge auto-refunds & accepted dispute refunds',
        valHtml: data.refundValueMinor > 0n
          ? `<span class="lg-val lg-credit">+ ₹${escapeHtml(fmtMinor(data.refundValueMinor))}</span>`
          : '',
        type: 'credit',
      },
      {
        label: 'Today Earn Margin',
        sub: 'Commission earned on successful recharge transactions',
        valHtml: data.earnMarginMinor > 0n
          ? `<span class="lg-val lg-margin">+ ₹${escapeHtml(fmtMinor(data.earnMarginMinor))}</span>`
          : '',
        type: 'margin',
      },
    ];

    if (data.otherDebitMinor > 0n) {
      summaryRows.push({
        label: 'Other / Pending / Failed Debits',
        sub: 'Pending/failed order debits & manual adjustments',
        valHtml: `<span class="lg-val lg-debit">- ₹${escapeHtml(fmtMinor(data.otherDebitMinor))}</span>`,
        type: 'debit',
      });
    }

    summaryRows.push({
      label: 'Closing Balance',
      sub: `Calculated ending balance as of ${finalTo} 23:59 IST`,
      valHtml: `<span class="lg-val lg-close">${escapeHtml(fmtBalWithSign(data.closingMinor))}</span>`,
      type: 'close',
    });

    const summaryTableHtml = `
      <section class="lg-card" aria-label="Ledger Summary">
        <div class="lg-card-head">
          <h5><i class="fa fa-calculator mr-1"></i> Ledger Summary (${escapeHtml(finalFrom)} to ${escapeHtml(finalTo)})</h5>
          <span class="lg-live-bal">Live Wallet: ₹${escapeHtml(fmtMinor(data.currentWalletMinor))}</span>
        </div>
        <div class="table-responsive">
          <table class="table lg-sum-table">
            <thead>
              <tr>
                <th style="width:60px;" class="text-center">Sl No</th>
                <th>Particulars</th>
                <th class="text-right" style="width:240px;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${summaryRows.map((r, i) => `
                <tr class="lg-sum-row ${r.type}">
                  <td class="text-center font-weight-bold text-muted">${i + 1}</td>
                  <td>
                    <div class="lg-sum-lbl">${escapeHtml(r.label)}</div>
                    <div class="lg-sum-sub">${escapeHtml(r.sub)}</div>
                  </td>
                  <td class="text-right">${r.valHtml}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>`;

    const detailTableHtml = `
      <section class="lg-card" aria-label="Ledger Details">
        <div class="lg-card-head">
          <h5><i class="fa fa-list-alt mr-1"></i> Ledger Details (${escapeHtml(finalFrom)} to ${escapeHtml(finalTo)})</h5>
          <span class="lg-live-bal">${data.detailRows.length} Entry(s) &bull; Live Wallet: ₹${escapeHtml(fmtMinor(data.currentWalletMinor))}</span>
        </div>
        <div class="table-responsive">
          <table class="table table-hover lg-det-table">
            <thead>
              <tr>
                <th class="text-center" style="width:55px;">Sl No</th>
                <th style="min-width:155px;">Date Time</th>
                <th>Narration / Detail</th>
                <th class="text-right">Debit</th>
                <th class="text-right">Credit</th>
                <th class="text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr class="lg-open-row">
                <td class="text-center font-weight-bold">—</td>
                <td class="text-nowrap font-monospace">${escapeHtml(finalFrom)} 00:00:00 IST</td>
                <td><strong>Opening Balance (${data.openingMinor >= 0n ? 'Cr' : 'Dr'})</strong></td>
                <td class="text-right font-monospace">${data.openingMinor < 0n ? `₹${escapeHtml(fmtMinor(-data.openingMinor))}` : ''}</td>
                <td class="text-right font-monospace">${data.openingMinor >= 0n ? `₹${escapeHtml(fmtMinor(data.openingMinor))}` : ''}</td>
                <td class="text-right font-monospace font-weight-bold">${escapeHtml(fmtBalWithSign(data.openingMinor))}</td>
              </tr>
              ${data.detailRows.map((r) => `
                <tr>
                  <td class="text-center text-muted font-weight-bold">${r.slNo}</td>
                  <td class="text-nowrap font-monospace text-muted">${escapeHtml(formatIstDateTime(r.createdAt))}</td>
                  <td>
                    <div class="font-weight-bold text-dark">${escapeHtml(r.narration)}</div>
                    ${r.idempotencyKey ? `<small class="text-muted font-monospace">Ref: ${escapeHtml(r.idempotencyKey)}</small>` : ''}
                  </td>
                  <td class="text-right font-monospace font-weight-bold text-danger">${r.debitMinor > 0n ? `₹${escapeHtml(fmtMinor(r.debitMinor))}` : ''}</td>
                  <td class="text-right font-monospace font-weight-bold text-success">${r.creditMinor > 0n ? `₹${escapeHtml(fmtMinor(r.creditMinor))}` : ''}</td>
                  <td class="text-right font-monospace font-weight-bold text-primary">${escapeHtml(fmtBalWithSign(r.balanceMinor))}</td>
                </tr>`).join('') || '<tr><td colspan="6" class="text-center py-3 text-muted font-weight-bold">No transactions recorded in selected date range.</td></tr>'}
              <tr class="lg-close-row">
                <td class="text-center font-weight-bold">—</td>
                <td class="text-nowrap font-monospace">${escapeHtml(finalTo)} 23:59:59 IST</td>
                <td><strong>Closing Balance (${data.closingMinor >= 0n ? 'Cr' : 'Dr'})</strong></td>
                <td class="text-right font-monospace font-weight-bold text-danger">₹${escapeHtml(fmtMinor(data.totalPeriodDebitMinor))}</td>
                <td class="text-right font-monospace font-weight-bold text-success">₹${escapeHtml(fmtMinor(data.totalPeriodCreditMinor))}</td>
                <td class="text-right font-monospace font-weight-bold">${escapeHtml(fmtBalWithSign(data.closingMinor))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>`;

    const downloadParams = new URLSearchParams({
      fromDate: finalFrom,
      toDate: finalTo,
      mode,
      download: 'csv',
    });

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Ledger - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--bg-canvas:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%);--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{background:var(--bg-canvas)!important;color:#0f2942;font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    .lg-wrap{width:100%;padding:0}
    .lg-card{background:var(--card-surface);border:1px solid rgba(255,255,255,.95);border-top:2.5px solid #0284c7;border-radius:13px;box-shadow:var(--card-shadow);overflow:hidden;margin-bottom:9px}
    .lg-card-head{padding:7px 13px;background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .lg-card-head h5{margin:0;font-size:13px;font-weight:800;color:#fff}
    .lg-live-bal{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.32);border-radius:99px;padding:2px 10px;font-size:11px;font-weight:800;color:#fff}
    .lg-flt-body{padding:8px 12px}
    .lg-flt-grid{display:grid;grid-template-columns:165px 165px auto;gap:9px;align-items:end}
    @media(max-width:720px){.lg-flt-grid{grid-template-columns:1fr 1fr}.lg-btn-group{grid-column:1/-1}}
    .lg-lbl{display:block;margin:0 0 2px;font-size:10.5px;font-weight:800;color:#51657a}
    .lg-input{width:100%;height:30px;padding:2px 9px;font-size:11.5px;font-weight:700;color:#0f2942;background:#fff;border:1px solid #cbd5e1;border-radius:7px;outline:none}
    .lg-input:focus{border-color:#0284c7;box-shadow:0 0 0 2px rgba(2,132,199,.16)}
    .lg-btn-group{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
    .lg-btn{height:30px;padding:0 14px;border:none;border-radius:8px;font-size:11.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none!important}
    .lg-btn-sum{background:linear-gradient(145deg,#38bdf8,#0284c7);color:#fff!important;box-shadow:0 4px 10px -3px rgba(2,132,199,.4)}
    .lg-btn-det{background:linear-gradient(145deg,#6366f1,#4f46e5);color:#fff!important;box-shadow:0 4px 10px -3px rgba(79,70,229,.4)}
    .lg-btn-dl{background:linear-gradient(145deg,#34d399,#059669);color:#fff!important;box-shadow:0 4px 10px -3px rgba(5,150,105,.4)}
    .lg-btn.active{outline:2px solid #0f2942;outline-offset:1px}
    .lg-sum-table,.lg-det-table{margin:0;font-size:11.5px}
    .lg-sum-table thead th,.lg-det-table thead th{background:#1e293b;color:#f8fafc;font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:.3px;padding:8px 11px;border:none;white-space:nowrap}
    .lg-sum-table tbody td{padding:9px 12px;vertical-align:middle;border-color:#e2e8f0}
    .lg-sum-row.open{background:#f0f9ff}
    .lg-sum-row.close{background:#ecfdf5;border-top:2px solid #059669}
    .lg-sum-lbl{font-size:12.5px;font-weight:800;color:#0f2942}
    .lg-sum-sub{font-size:10.5px;color:#64748b;font-weight:600}
    .lg-val{font-size:13.5px;font-weight:800;font-family:ui-monospace,monospace}
    .lg-open{color:#0369a1}.lg-credit{color:#059669}.lg-debit{color:#dc2626}.lg-margin{color:#0284c7}.lg-close{color:#065f46;font-size:14.5px}
    .lg-det-table tbody td{padding:7px 10px;vertical-align:middle;border-color:#e2e8f0}
    .lg-open-row{background:#eff6ff;color:#1e3a8a}
    .lg-close-row{background:#ecfdf5;color:#065f46;border-top:2px solid #10b981}
    .font-monospace{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">
    <main class="main-content">
      <div class="container-fluid px-2 pt-2">
        <div class="lg-wrap">
          <section class="lg-card" aria-label="Ledger Filters">
            <form method="GET" action="/accounts/ledger" class="lg-flt-body">
              <div class="lg-flt-grid">
                <div>
                  <label class="lg-lbl" for="lgFromDate">From Date</label>
                  <input id="lgFromDate" type="date" name="fromDate" class="lg-input" value="${escapeHtml(finalFrom)}">
                </div>
                <div>
                  <label class="lg-lbl" for="lgToDate">To Date</label>
                  <input id="lgToDate" type="date" name="toDate" class="lg-input" value="${escapeHtml(finalTo)}">
                </div>
                <div class="lg-btn-group">
                  <button type="submit" name="mode" value="summary" class="lg-btn lg-btn-sum${mode === 'summary' ? ' active' : ''}"><i class="fa fa-pie-chart"></i> Show Summary</button>
                  <button type="submit" name="mode" value="details" class="lg-btn lg-btn-det${mode === 'details' ? ' active' : ''}"><i class="fa fa-list"></i> Show Details</button>
                  <a href="/accounts/ledger?${escapeHtml(downloadParams.toString())}" class="lg-btn lg-btn-dl" id="btnLedgerDownload"><i class="fa fa-download"></i> Download</a>
                </div>
              </div>
            </form>
          </section>

          ${mode === 'details' ? detailTableHtml : summaryTableHtml}
        </div>
      </div>
    </main>
  </div>
</div>
<script src="/auth-client.js"></script>
<script>
  (function () {
    var dl = document.getElementById('btnLedgerDownload');
    if (dl) {
      dl.addEventListener('click', function () {
        var f = document.getElementById('lgFromDate');
        var t = document.getElementById('lgToDate');
        var p = new URLSearchParams();
        if (f && f.value) p.set('fromDate', f.value);
        if (t && t.value) p.set('toDate', t.value);
        p.set('mode', ${JSON.stringify(mode)});
        p.set('download', 'csv');
        dl.href = '/accounts/ledger?' + p.toString();
      });
    }
  })();
</script>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/accounts/ledger',
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserLedgerPage, computeLedgerData, getTodayIstDate };
};
