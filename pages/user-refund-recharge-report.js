'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CIRCLES = [
  'All', 'Andhra Pradesh', 'Assam', 'Bihar & Jharkhand', 'Chennai', 'Delhi', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu Kashmir', 'Karnataka', 'Kerala', 'Kolkata',
  'Maharashtra & Goa', 'Mumbai', 'North East', 'Orissa', 'Punjab', 'Rajasthan',
  'Tamil Nadu', 'UP East', 'UP West', 'West Bengal',
];

module.exports = function createUserRefundRechargeReportPage({ db, decryptMobile, formatMinorUnits }) {
  function formatShortDateTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(date).reduce((out, part) => ({ ...out, [part.type]: part.value }), {});
    return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
  }

  async function sendUserRefundRechargeReportPage(user, response, searchParams = new URLSearchParams()) {
    const filters = {
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      circle: String(searchParams.get('circle') || '').trim(),
      amount: String(searchParams.get('amount') || '').trim(),
      searchTerm: String(searchParams.get('searchTerm') || '').trim(),
    };

    const conditions = ['r.user_id = $1', "(LOWER(r.status) = 'refunded' OR LOWER(COALESCE(r.dispute_status, '')) = 'accepted')"];
    const values = [user.id];
    const add = (value) => { values.push(value); return `$${values.length}`; };

    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    if (filters.circle && filters.circle !== 'All') conditions.push(`r.circle_name = ${add(filters.circle)}`);
    if (filters.amount && /^\d{1,8}(?:\.\d{1,2})?$/.test(filters.amount)) {
      const [w, f = ''] = filters.amount.split('.');
      conditions.push(`r.amount_minor = ${add((BigInt(w) * 100n + BigInt(f.padEnd(2, '0'))).toString())}`);
    }
    if (filters.searchTerm) {
      const term = add(`%${filters.searchTerm}%`);
      conditions.push(`(COALESCE(r.mobile_number,'') ILIKE ${term} OR COALESCE(r.idempotency_key,'') ILIKE ${term} OR COALESCE(r.provider_reference,'') ILIKE ${term} OR r.id::text ILIKE ${term})`);
    }

    const [operatorsRes, result] = await Promise.all([
      db.query("SELECT id, operator_name FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC").catch(() => ({ rows: [] })),
      db.query(`
        SELECT r.id, r.mobile_number, r.mobile_ciphertext,
               COALESCE(r.operator_name, op.operator_name, r.operator_code, '-') AS resolved_operator,
               r.operator_code,
               r.circle_name, r.amount_minor, r.margin_minor, r.cost_minor,
               r.status, r.idempotency_key, r.provider_reference, r.request_received_at,
               r.response_at, r.duration_ms, r.created_at, r.updated_at, r.response_payload,
               r.dispute_status, r.dispute_reason, r.dispute_resolution_note, r.dispute_resolved_at
        FROM recharge_orders r
        LEFT JOIN operator_definitions op ON op.id = r.operator_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY COALESCE(r.dispute_resolved_at, r.updated_at, r.created_at) DESC
        LIMIT 150
      `, values).catch(() => ({ rows: [] })),
    ]);

    if (searchParams.get('download') === 'csv') {
      const csvCell = (val) => `"${String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
      const csvLines = [
        ['Refund ID', 'Refund Date', 'Operator', 'Circle', 'Number', 'Gross Amount', 'Reversed Margin', 'Net Refund', 'Opt ID', 'Client ID'].join(','),
        ...(result.rows || []).map((row) => {
          let mobile = row.mobile_number || '';
          if (!mobile && row.mobile_ciphertext && decryptMobile) {
            try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
          }
          const amountMinor = BigInt(row.amount_minor || '0');
          const marginMinor = BigInt(row.margin_minor || '0');
          return [
            csvCell('RCH-' + row.id.replace(/-/g, '').slice(0, 8).toUpperCase()),
            csvCell(formatShortDateTime(row.dispute_resolved_at || row.updated_at || row.created_at)),
            csvCell(row.resolved_operator || '-'),
            csvCell(row.circle_name || 'All'),
            csvCell(mobile),
            csvCell(formatMinorUnits(amountMinor)),
            csvCell(formatMinorUnits(marginMinor)),
            csvCell(formatMinorUnits(row.cost_minor != null ? row.cost_minor : (amountMinor - marginMinor))),
            csvCell(row.provider_reference || '-'),
            csvCell(row.idempotency_key || '-'),
          ].join(',');
        }),
      ];
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="refund-report.csv"',
        'cache-control': 'no-store',
      });
      response.end(csvLines.join('\r\n'));
      return;
    }

    const rowsHtml = (result.rows || []).map((row) => {
      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
      }
      const payload = typeof row.response_payload === 'object' && row.response_payload ? row.response_payload : {};
      const amountMinor = BigInt(row.amount_minor || '0');
      const marginMinor = BigInt(row.margin_minor || '0');
      const grossAmount = formatMinorUnits(amountMinor);
      const reversedMargin = formatMinorUnits(marginMinor);
      const netRefund = formatMinorUnits(row.cost_minor != null ? row.cost_minor : (amountMinor - marginMinor));
      const refundDate = formatShortDateTime(row.dispute_resolved_at || row.updated_at || row.created_at);
      const originalDate = formatShortDateTime(row.request_received_at || row.created_at);
      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
      const shortId = 'RCH-' + row.id.replace(/-/g, '').slice(0, 8).toUpperCase();
      const refundType = row.dispute_status === 'accepted' ? 'Dispute Accepted & Refunded' : 'Recharge Refunded';

      return `
        <tr data-order-id="${escapeHtml(row.id)}">
          <td><div class="rid-val">${escapeHtml(shortId)}</div></td>
          <td class="dt-cell"><div>${escapeHtml(refundDate)}</div><div class="dt-sub">Original: ${escapeHtml(originalDate)}</div></td>
          <td class="op-cell">${escapeHtml(row.resolved_operator || row.operator_name || row.operator_code || '-')}</td>
          <td class="cir-cell">${escapeHtml(row.circle_name || 'All')}</td>
          <td class="num-cell">${escapeHtml(mobile)}</td>
          <td class="amt-cell"><div class="amt-main">₹${escapeHtml(grossAmount)}</div><div class="amt-sub">Gross</div></td>
          <td class="amt-cell"><div class="amt-main">₹${escapeHtml(reversedMargin)}</div><div class="amt-sub">Margin</div></td>
          <td class="amt-cell"><div class="amt-main amt-net">₹${escapeHtml(netRefund)}</div><div class="amt-sub">Net Refund</div></td>
          <td><div class="refund-type">${escapeHtml(refundType)}</div><div class="ids-cell"><div class="id-opt">O : ${escapeHtml(row.provider_reference || '-')}</div><div class="id-sup">S : ${escapeHtml(String(supplierId))}</div><div class="id-cli">C : ${escapeHtml(row.idempotency_key || '-')}</div></div></td>
          <td class="text-center"><span class="st-pill st-refunded">Refunded</span></td>
        </tr>`;
    }).join('') || '<tr><td colspan="10" class="text-center py-4 text-muted font-weight-bold">No refunded recharge transactions found.</td></tr>';

    const operatorOptions = (operatorsRes.rows || []).map((operator) => `<option value="${escapeHtml(operator.id)}"${filters.operatorId === operator.id ? ' selected' : ''}>${escapeHtml(operator.operator_name)}</option>`).join('');
    const circleOptions = CIRCLES.map((circle) => `<option value="${escapeHtml(circle)}"${filters.circle === circle ? ' selected' : ''}>${escapeHtml(circle)}</option>`).join('');

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Refund Report - User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98);--ink-strong:#0f2942}
    html,body{margin:0;padding:0;min-height:100%;background:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%) fixed;color:var(--ink-strong);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    .pr-shell{width:100%;max-width:none;padding:8px 10px 14px;margin:0}.pr-filter-card{background:var(--card-surface);border:1px solid rgba(255,255,255,.95);border-top:2.5px solid #0284c7;border-radius:13px;box-shadow:var(--card-shadow);padding:8px 11px 7px;margin-bottom:8px}
    .pr-filter-grid{display:grid;grid-template-columns:1.05fr 1.05fr 1.05fr 1fr 0.75fr auto;gap:7px;align-items:end}.rr-field label{font-size:10.5px;font-weight:700;color:#51657a;margin-bottom:2px;display:block}.rr-input,.rr-select{width:100%;height:27px;padding:2px 8px;font-size:11px;font-weight:600;color:#0f2942;background:linear-gradient(180deg,#fff,#f4f9ff);border:1px solid #d4e3f3;border-radius:8px;outline:none}
    .pr-btn-group{display:flex;align-items:center;gap:5px}.pr-btn-search,.pr-btn-clear{width:30px;height:27px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:#fff!important;border:1px solid rgba(2,132,199,.25);background:linear-gradient(145deg,#38bdf8,#0284c7);cursor:pointer}.pr-btn-clear{border-color:rgba(225,29,72,.25);background:linear-gradient(145deg,#fb7185,#e11d48);text-decoration:none!important}
    .pr-table-card{background:var(--card-surface);border:1px solid rgba(255,255,255,.95);border-radius:13px;box-shadow:var(--card-shadow);overflow:hidden;width:100%;max-width:100%}.table-recharge{width:100%;border-collapse:collapse;margin:0}.table-recharge thead th{background:#e9f1fa;color:#51657a;font-size:9.5px;font-weight:800;text-transform:uppercase;padding:6px;border-bottom:1px solid #d8e5f3;white-space:nowrap}.table-recharge tbody td{font-size:10.5px;vertical-align:middle;padding:4px 6px;line-height:1.25;border-color:rgba(216,229,243,.85);color:#0f2942}.table-recharge tbody tr:hover{background:rgba(224,242,254,.38)}
    .rid-val,.op-cell,.num-cell,.amt-main,.id-opt{font-weight:800}.rid-val{color:#0f2942;font-size:11px}.dt-cell{white-space:nowrap;color:#475569}.dt-sub,.amt-sub{font-size:9.5px;color:#5b7087;font-weight:600}.cir-cell{color:#475569}.num-cell{font-family:ui-monospace,monospace}.amt-cell{white-space:nowrap}.amt-net{color:#059669}.ids-cell{font-size:10px;max-width:165px}.ids-cell>div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.id-sup{color:#d97706;font-style:italic}.id-cli{color:#0284c7;font-style:italic}.refund-type{font-size:10px;font-weight:800;color:#0369a1;margin-bottom:2px}
    .st-pill{font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;display:inline-block}.st-refunded{color:#0284c7;background:#e0f2fe}
    @media(max-width:1100px){.pr-filter-grid{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}}@media(max-width:991px){.pr-shell{padding:6px}.pr-filter-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:767px){.pr-btn-group{grid-column:1/-1}.pr-table-card{overflow-x:auto}.table-recharge{min-width:980px}}
  </style>
</head>
<body>
  <div class="page"><div class="page-main"><main class="main-content">
    <div class="pr-shell">
      <section class="pr-filter-card" aria-label="Refund Report Filters">
        <form method="GET" action="/reports/refund-report">
          <div class="pr-filter-grid">
            <div class="rr-field"><label for="pfOperator">Operator</label><select id="pfOperator" name="operatorId" class="rr-select"><option value="">Select Operator</option>${operatorOptions}</select></div>
            <div class="rr-field"><label for="pfCircle">Circle</label><select id="pfCircle" name="circle" class="rr-select"><option value="">Select Circle</option>${circleOptions}</select></div>
            <div class="rr-field"><label for="pfAmount">Amount</label><input id="pfAmount" type="number" name="amount" class="rr-input" value="${escapeHtml(filters.amount)}" placeholder="Amount" step="any"></div>
            <div class="rr-field"><label for="pfSearch">Number / Ref No / Operator ID / Client ID</label><input id="pfSearch" type="text" name="searchTerm" class="rr-input" value="${escapeHtml(filters.searchTerm)}" placeholder="Search transaction"></div>
            <div class="rr-field"><label>Status</label><input class="rr-input" value="Refunded" readonly></div>
            <div class="pr-btn-group"><button type="submit" class="pr-btn-search" title="Search"><i class="fa fa-search"></i></button><a href="/reports/refund-report" class="pr-btn-clear" title="Clear"><i class="fa fa-times"></i></a></div>
          </div>
        </form>
      </section>
      <section class="pr-table-card" aria-label="Refund Recharge Table"><div class="table-responsive"><table class="table table-hover table-recharge mb-0"><thead><tr><th>Refund ID</th><th>Refund / Original Date</th><th>Operator</th><th>Circle</th><th>Number</th><th>Gross Amount</th><th>Reversed Margin</th><th>Net Refund</th><th>Refund / IDs</th><th class="text-center">Status</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></section>
    </div>
  </main></div></div>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user', userId: user.id, db, currentPath: '/reports/refund-report',
    });
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserRefundRechargeReportPage };
};
