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

const SERVICE_TYPES = [
  'Mobile Recharge', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'Insurance', 'FASTag', 'Other',
];

module.exports = function createUserRechargeReportPage({ db, decryptMobile, formatMinorUnits } = {}) {
  function fmtMinor(minorVal) {
    const val = BigInt(minorVal || 0);
    if (typeof formatMinorUnits === 'function') return formatMinorUnits(val);
    return `${val / 100n}.${String(val % 100n).padStart(2, '0')}`;
  }

  function formatShortDateTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date).reduce((out, part) => ({ ...out, [part.type]: part.value }), {});
    return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
  }

  function decryptOrderMobile(row) {
    let mobile = row.mobile_number || '';
    if (!mobile && row.mobile_ciphertext && typeof decryptMobile === 'function') {
      try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
    }
    return mobile || '-';
  }

  function statusHtml(status) {
    const value = String(status || '').toLowerCase();
    if (value === 'successful') return '<span class="st-pill st-success">Success</span>';
    if (value === 'pending' || value === 'processing' || value === 'in_process') return '<span class="st-pill st-pending">Pending</span>';
    if (value === 'failed') return '<span class="st-pill st-failed">Failure</span>';
    if (value === 'refunded') return '<span class="st-pill st-refunded">Refunded</span>';
    return '<span class="st-pill st-unknown">Unknown</span>';
  }

  function csvCell(val) {
    const s = String(val ?? '').replace(/\r?\n/g, ' ');
    return `"${s.replace(/"/g, '""')}"`;
  }

  async function sendUserRechargeReportPage(user, response, searchParams = new URLSearchParams()) {
    const limitRaw = parseInt(String(searchParams.get('limit') || '50'), 10);
    const limit = [10, 20, 25, 50, 100, 500].includes(limitRaw) ? limitRaw : 50;

    const filters = {
      limit,
      fromDate: String(searchParams.get('fromDate') || '').trim(),
      toDate: String(searchParams.get('toDate') || '').trim(),
      serviceType: String(searchParams.get('serviceType') || '').trim(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      circle: String(searchParams.get('circle') || '').trim(),
      status: String(searchParams.get('status') || '').trim().toLowerCase(),
      searchTerm: String(searchParams.get('searchTerm') || '').trim(),
      amount: String(searchParams.get('amount') || '').trim(),
      mode: String(searchParams.get('mode') || '').trim(),
    };

    const conditions = ['r.user_id = $1'];
    const values = [user.id];
    const add = (value) => { values.push(value); return `$${values.length}`; };

    if (filters.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.fromDate)) {
      conditions.push(`r.created_at >= (${add(filters.fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.toDate)) {
      conditions.push(`r.created_at < (((${add(filters.toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.serviceType) {
      conditions.push(`LOWER(COALESCE(op.service_type, '')) = LOWER(${add(filters.serviceType)})`);
    }
    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) {
      conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    }
    if (filters.circle && filters.circle !== 'All') {
      conditions.push(`r.circle_name = ${add(filters.circle)}`);
    }
    if (filters.status) {
      if (filters.status === 'pending') {
        conditions.push("LOWER(r.status) IN ('pending', 'processing', 'in_process')");
      } else if (['successful', 'failed', 'refunded'].includes(filters.status)) {
        conditions.push(`LOWER(r.status) = ${add(filters.status)}`);
      }
    }
    if (filters.amount && /^\d{1,8}(?:\.\d{1,2})?$/.test(filters.amount)) {
      const [w, f = ''] = filters.amount.split('.');
      const minorStr = (BigInt(w) * 100n + BigInt(f.padEnd(2, '0'))).toString();
      conditions.push(`r.amount_minor = ${add(minorStr)}`);
    }
    if (filters.mode) {
      conditions.push(`LOWER(COALESCE(r.response_payload->>'mode', r.response_payload->'inbound_request'->>'mode', 'API')) = LOWER(${add(filters.mode)})`);
    }
    if (filters.searchTerm) {
      const term = add(`%${filters.searchTerm}%`);
      conditions.push(`(COALESCE(r.mobile_number,'') ILIKE ${term} OR COALESCE(r.idempotency_key,'') ILIKE ${term} OR COALESCE(r.provider_reference,'') ILIKE ${term} OR r.id::text ILIKE ${term})`);
    }

    const whereSql = conditions.join(' AND ');
    const queryValues = [...values, limit];

    const [operatorsRes, summaryRes, ordersRes] = db
      ? await Promise.all([
          db.query(
            'SELECT id, operator_name, service_type FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC',
          ).catch(() => ({ rows: [] })),
          db.query(
            `SELECT LOWER(r.status) AS status, COUNT(*)::int AS cnt, COALESCE(SUM(r.amount_minor), 0)::text AS total_minor
             FROM recharge_orders r
             LEFT JOIN operator_definitions op ON op.id = r.operator_id
             WHERE ${whereSql}
             GROUP BY LOWER(r.status)`,
            values,
          ).catch(() => ({ rows: [] })),
          db.query(
            `SELECT r.id, r.mobile_number, r.mobile_ciphertext,
                    COALESCE(r.operator_name, op.operator_name, r.operator_code, '-') AS resolved_operator,
                    r.operator_code, r.circle_name, r.amount_minor, r.margin_minor, r.buyer_margin_percent,
                    r.status, r.idempotency_key, r.provider_reference, r.dispute_status,
                    r.request_received_at, r.response_at, r.duration_ms, r.created_at, r.updated_at, r.response_payload
             FROM recharge_orders r
             LEFT JOIN operator_definitions op ON op.id = r.operator_id
             WHERE ${whereSql}
             ORDER BY r.created_at DESC
             LIMIT $${queryValues.length}`,
            queryValues,
          ).catch(() => ({ rows: [] })),
        ])
      : [{ rows: [] }, { rows: [] }, { rows: [] }];

    const rows = ordersRes.rows || [];

    if (searchParams.get('download') === 'csv') {
      const csvLines = [
        ['Recharge ID', 'Date Time', 'Operator', 'Circle', 'Number', 'Amount', 'Margin', 'Status', 'Opt ID', 'Supplier ID', 'Client ID', 'Mode'].join(','),
        ...rows.map((row) => {
          const payload = typeof row.response_payload === 'object' && row.response_payload ? row.response_payload : {};
          const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
          const modeVal = String(payload.mode || payload.inbound_request?.mode || 'API').toUpperCase();
          return [
            csvCell(row.id.replace(/-/g, '').slice(0, 8).toUpperCase()),
            csvCell(formatShortDateTime(row.request_received_at || row.created_at)),
            csvCell(row.resolved_operator || '-'),
            csvCell(row.circle_name || 'All'),
            csvCell(decryptOrderMobile(row)),
            csvCell(fmtMinor(row.amount_minor || 0)),
            csvCell(fmtMinor(row.margin_minor || 0)),
            csvCell(row.status || '-'),
            csvCell(row.provider_reference || '-'),
            csvCell(supplierId),
            csvCell(row.idempotency_key || '-'),
            csvCell(modeVal),
          ].join(',');
        }),
      ];
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="recharge-report.csv"',
        'cache-control': 'no-store',
      });
      response.end(csvLines.join('\r\n'));
      return;
    }

    const stats = {
      successful: { count: 0, minor: 0n },
      pending: { count: 0, minor: 0n },
      failed: { count: 0, minor: 0n },
      refunded: { count: 0, minor: 0n },
    };
    for (const s of summaryRes.rows || []) {
      const st = String(s.status || '').toLowerCase();
      const cnt = Number(s.cnt || 0);
      const minor = BigInt(s.total_minor || 0);
      if (st === 'successful') {
        stats.successful.count += cnt;
        stats.successful.minor += minor;
      } else if (st === 'pending' || st === 'processing' || st === 'in_process') {
        stats.pending.count += cnt;
        stats.pending.minor += minor;
      } else if (st === 'failed') {
        stats.failed.count += cnt;
        stats.failed.minor += minor;
      } else if (st === 'refunded') {
        stats.refunded.count += cnt;
        stats.refunded.minor += minor;
      }
    }

    const rowsHtml = rows.map((row) => {
      const mobile = decryptOrderMobile(row);
      const payload = typeof row.response_payload === 'object' && row.response_payload ? row.response_payload : {};
      const amountMinor = BigInt(row.amount_minor || 0);
      const marginMinor = BigInt(row.margin_minor || 0);
      const marginPct = row.buyer_margin_percent != null && Number(row.buyer_margin_percent) > 0
        ? Number(row.buyer_margin_percent).toFixed(2)
        : (amountMinor > 0n && marginMinor > 0n ? ((Number(marginMinor) / Number(amountMinor)) * 100).toFixed(2) : '0.00');
      const closingBalance = payload.closing_balance || payload.closingBalance || '-';
      const reqTime = formatShortDateTime(row.request_received_at || row.created_at);
      const resTime = formatShortDateTime(row.response_at || row.updated_at || row.created_at);
      const duration = row.duration_ms != null
        ? (Number(row.duration_ms) >= 1000 ? `${Math.round(Number(row.duration_ms) / 1000)} sec` : `${row.duration_ms} ms`)
        : '1 sec';
      const shortId = row.id.replace(/-/g, '').slice(0, 7).toUpperCase();
      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
      const modeVal = String(payload.mode || payload.inbound_request?.mode || 'API').toUpperCase();
      const canDispute = String(row.status || '').toLowerCase() === 'successful'
        && (!row.dispute_status || row.dispute_status === 'none');
      const actionHtml = canDispute
        ? `<a href="/buyer/recharge-dispute" class="btn-act-disp" title="Raise Dispute / Complaint">Dispute</a>`
        : (row.dispute_status && row.dispute_status !== 'none'
          ? `<a href="/reports/complain-report" class="btn-act-disp cmp">${escapeHtml(String(row.dispute_status).toUpperCase())}</a>`
          : '<span class="text-muted">—</span>');

      return `
        <tr data-order-id="${escapeHtml(row.id)}">
          <td><div class="rid-val">${escapeHtml(shortId)}</div></td>
          <td class="dt-cell"><div>${escapeHtml(reqTime)}</div><div>${escapeHtml(resTime)}</div><div class="dt-dur">${escapeHtml(duration)}</div></td>
          <td class="op-cell">${escapeHtml(row.resolved_operator || '-')}</td>
          <td class="cir-cell">${escapeHtml(row.circle_name || 'All')}</td>
          <td class="num-cell">${escapeHtml(mobile)}</td>
          <td class="amt-cell"><div class="amt-main">${escapeHtml(fmtMinor(amountMinor))}</div><div class="amt-sub">M : ${escapeHtml(fmtMinor(marginMinor))} (${escapeHtml(marginPct)}%)</div><div class="amt-sub">B : ${escapeHtml(String(closingBalance))}</div></td>
          <td class="text-center">${statusHtml(row.status)}</td>
          <td class="ids-cell"><div class="id-opt">O : ${escapeHtml(row.provider_reference || '-')}</div><div class="id-sup">S : ${escapeHtml(String(supplierId))}</div><div class="id-cli">C : ${escapeHtml(row.idempotency_key || '-')}</div></td>
          <td class="text-center mode-cell">${escapeHtml(modeVal)}</td>
          <td class="text-center">${actionHtml}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="10" class="text-center py-4 text-muted font-weight-bold">No recharge transactions found.</td></tr>';

    const operatorOptions = (operatorsRes.rows || []).map((op) => {
      const sel = filters.operatorId === op.id ? ' selected' : '';
      return `<option value="${escapeHtml(op.id)}"${sel}>${escapeHtml(op.operator_name)}</option>`;
    }).join('');

    const serviceOptions = SERVICE_TYPES.map((st) => {
      const sel = filters.serviceType === st ? ' selected' : '';
      return `<option value="${escapeHtml(st)}"${sel}>${escapeHtml(st)}</option>`;
    }).join('');

    const circleOptions = CIRCLES.map((c) => {
      const sel = filters.circle === c ? ' selected' : '';
      return `<option value="${escapeHtml(c)}"${sel}>${escapeHtml(c)}</option>`;
    }).join('');

    const downloadParams = new URLSearchParams(searchParams);
    downloadParams.set('download', 'csv');

    const bodyHtml = `
      <div class="rr-wrap">
        <section class="rr-card-3d" aria-label="Recharge Report Filters">
          <div class="rr-card-head"><span>Filters</span></div>
          <div class="rr-filter-body">
            <form method="GET" action="/reports/recharge-report" id="filterForm">
              <div class="rr-grid-row1">
                <div class="rr-field">
                  <label for="fLimit">Show</label>
                  <select id="fLimit" name="limit" class="rr-select">
                    ${[10, 20, 25, 50, 100, 500].map((n) => `<option value="${n}"${filters.limit === n ? ' selected' : ''}>${n}</option>`).join('')}
                  </select>
                </div>
                <div class="rr-field"><label for="fFromDate">From Date</label><input id="fFromDate" type="date" name="fromDate" class="rr-input" value="${escapeHtml(filters.fromDate)}"></div>
                <div class="rr-field"><label for="fToDate">To Date</label><input id="fToDate" type="date" name="toDate" class="rr-input" value="${escapeHtml(filters.toDate)}"></div>
                <div class="rr-field"><label for="fServiceType">Service Type</label><select id="fServiceType" name="serviceType" class="rr-select"><option value="">All Services</option>${serviceOptions}</select></div>
                <div class="rr-field"><label for="fOperator">Operator</label><select id="fOperator" name="operatorId" class="rr-select"><option value="">Select Operator</option>${operatorOptions}</select></div>
              </div>

              <div class="rr-grid-row2">
                <div class="rr-field"><label for="fCircle">Circle</label><select id="fCircle" name="circle" class="rr-select">${circleOptions}</select></div>
                <div class="rr-field">
                  <label for="fStatus">Status</label>
                  <select id="fStatus" name="status" class="rr-select">
                    <option value="">All Status</option>
                    <option value="successful"${filters.status === 'successful' ? ' selected' : ''}>Success</option>
                    <option value="pending"${filters.status === 'pending' ? ' selected' : ''}>Pending</option>
                    <option value="failed"${filters.status === 'failed' ? ' selected' : ''}>Failure</option>
                    <option value="refunded"${filters.status === 'refunded' ? ' selected' : ''}>Refunded</option>
                  </select>
                </div>
                <div class="rr-field rr-search-field"><label for="fSearchTerm">Number / Ref No / Operator ID / Client ID</label><input id="fSearchTerm" type="text" name="searchTerm" class="rr-input" value="${escapeHtml(filters.searchTerm)}" placeholder="Enter mobile number, supplier ref, opt ID or client ID"></div>
                <div class="rr-field"><label for="fAmount">Amount</label><input id="fAmount" type="number" name="amount" class="rr-input" value="${escapeHtml(filters.amount)}" placeholder="Amount" step="any"></div>
                <div class="rr-field">
                  <label for="fMode">Mode</label>
                  <select id="fMode" name="mode" class="rr-select">
                    <option value="">All Modes</option>
                    <option value="API"${filters.mode.toUpperCase() === 'API' ? ' selected' : ''}>API</option>
                    <option value="Web"${filters.mode.toLowerCase() === 'web' ? ' selected' : ''}>Web</option>
                    <option value="App"${filters.mode.toLowerCase() === 'app' ? ' selected' : ''}>App</option>
                  </select>
                </div>
                <div class="rr-btn-col">
                  <button type="submit" class="btn-3d-search">Search</button>
                  <a href="/reports/recharge-report" class="btn-3d-reset">Reset</a>
                  <a href="/reports/recharge-report?${escapeHtml(downloadParams.toString())}" class="btn-3d-download" id="btnDownload">Download</a>
                </div>
              </div>
            </form>
          </div>
        </section>

        <section class="rr-card-3d" aria-label="List of Transactions">
          <div class="rr-card-head"><span>List of Transactions</span><span class="rr-record-count">Showing ${rows.length} record(s)</span></div>
          <div class="rr-pills-row">
            <div class="rr-stat-pill rr-pill-success">Success : ₹${escapeHtml(fmtMinor(stats.successful.minor))} (${stats.successful.count})</div>
            <div class="rr-stat-pill rr-pill-pending">Pending : ₹${escapeHtml(fmtMinor(stats.pending.minor))} (${stats.pending.count})</div>
            <div class="rr-stat-pill rr-pill-fail">Failure : ₹${escapeHtml(fmtMinor(stats.failed.minor))} (${stats.failed.count})</div>
            <div class="rr-stat-pill rr-pill-refund">Refunded : ₹${escapeHtml(fmtMinor(stats.refunded.minor))} (${stats.refunded.count})</div>
          </div>
          <div class="table-responsive">
            <table class="table table-hover table-recharge">
              <thead>
                <tr>
                  <th>RECHARGE ID</th>
                  <th>DATE &amp; TIME</th>
                  <th>OPERATOR</th>
                  <th>CIRCLE</th>
                  <th>NUMBER</th>
                  <th>AMOUNT</th>
                  <th class="text-center">STATUS</th>
                  <th>OPT ID / <span class="hdr-sup">SUPPLIER ID</span> / <span class="hdr-cli">CLIENT ID</span></th>
                  <th class="text-center">MODE</th>
                  <th class="text-center">ACTION</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no">
  <title>Recharge Report - User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--bg-canvas:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%);--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98);--ink-strong:#0f2942;--ink-muted:#5b7087}
    body{background:var(--bg-canvas)!important;color:var(--ink-strong);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif}
    .rr-wrap{width:100%;padding:0}.rr-card-3d{background:var(--card-surface);border:1px solid rgba(255,255,255,.95);border-top:2.5px solid #0284c7;border-radius:14px;box-shadow:var(--card-shadow);overflow:hidden;margin-bottom:8px}
    .rr-card-head{background:linear-gradient(180deg,rgba(246,250,255,.98),rgba(232,242,253,.92));color:var(--ink-strong);font-size:12px;font-weight:800;text-transform:uppercase;padding:6px 12px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #d8e5f3}
    .rr-card-head::before{content:"";width:7px;height:7px;border-radius:50%;background:linear-gradient(145deg,#38bdf8,#0284c7);box-shadow:0 0 0 3px rgba(14,165,233,.16);margin-right:7px}.rr-card-head span:first-child{margin-right:auto}.rr-record-count{font-size:11px;font-weight:600;opacity:.9}
    .rr-filter-body{padding:7px 11px 8px}.rr-grid-row1{display:grid;grid-template-columns:70px minmax(126px,1fr) minmax(126px,1fr) minmax(150px,1.25fr) minmax(136px,1.25fr);gap:6px;align-items:end}.rr-grid-row2{display:grid;grid-template-columns:minmax(130px,1fr) minmax(120px,1fr) minmax(200px,1.65fr) minmax(90px,.7fr) minmax(105px,.8fr) auto;gap:6px;align-items:start;margin-top:6px}
    .rr-field label{font-size:10.5px;font-weight:700;color:#51657a;margin-bottom:2px;display:block;white-space:nowrap}.rr-input,.rr-select{width:100%;height:27px;padding:2px 8px;font-size:11px;font-weight:600;color:#0f2942;background:linear-gradient(180deg,#fff,#f4f9ff);border:1px solid #d4e3f3;border-radius:8px;box-shadow:inset 0 1px 2px rgba(24,58,102,.06)}
    .rr-input:focus,.rr-select:focus{border-color:#0ea5e9;box-shadow:0 0 0 2px rgba(14,165,233,.18);outline:none}.rr-btn-col{display:flex;align-items:center;gap:5px;padding-top:16px;white-space:nowrap}
    .btn-3d-search{height:27px;padding:0 12px;border:1px solid rgba(5,150,105,.25);border-radius:8px;background:linear-gradient(145deg,#34d399,#059669);color:#fff;font-size:11.5px;font-weight:700;cursor:pointer}
    .btn-3d-reset{height:27px;padding:0 10px;border-radius:8px;background:#e2e8f0;color:#334155!important;font-size:11px;font-weight:700;display:inline-flex;align-items:center;text-decoration:none!important}
    .btn-3d-download{height:27px;padding:0 12px;border:1px solid rgba(2,132,199,.25);border-radius:8px;background:linear-gradient(145deg,#38bdf8,#0284c7);color:#fff!important;font-size:11.5px;font-weight:700;display:inline-flex;align-items:center;text-decoration:none!important}
    .rr-pills-row{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;padding:6px 10px;background:linear-gradient(180deg,rgba(244,249,255,.8),rgba(236,245,254,.65));border-bottom:1px solid #d8e5f3}.rr-stat-pill{display:flex;align-items:center;padding:5px 12px;border-radius:999px;font-size:11.5px;font-weight:800;white-space:nowrap}.rr-pill-success{background:linear-gradient(145deg,#f0fdf4,#dcfce7);border:1px solid #86efac;color:#059669}.rr-pill-pending{background:linear-gradient(145deg,#fffaf0,#fef3c7);border:1px solid #fed18a;color:#d97706}.rr-pill-fail{background:linear-gradient(145deg,#fff5f6,#ffe4e6);border:1px solid #fda4af;color:#dc2626}.rr-pill-refund{background:linear-gradient(145deg,#f0f9ff,#e0f2fe);border:1px solid #9adcf9;color:#0284c7}
    .table-recharge{width:100%;margin-bottom:0}.table-recharge thead th{background:#e9f1fa;color:#51657a;font-size:9.5px;font-weight:800;text-transform:uppercase;letter-spacing:.3px;white-space:nowrap;padding:6px;border-bottom:1px solid #d8e5f3}.table-recharge tbody td{font-size:10.5px;vertical-align:middle;padding:4px 6px;border-color:rgba(216,229,243,.85);color:#0f2942}.table-recharge tbody tr:hover{background:rgba(224,242,254,.38)}.hdr-sup{color:#d97706}.hdr-cli{color:#0284c7}
    .rid-val,.op-cell,.num-cell,.amt-main,.id-opt{font-weight:800}.dt-cell{white-space:nowrap;color:#475569}.dt-dur,.amt-sub{font-size:9.5px;color:#5b7087;font-weight:600}.num-cell{font-family:ui-monospace,monospace}.amt-cell{white-space:nowrap}.ids-cell{font-size:10px;max-width:170px}.ids-cell>div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.id-sup{color:#d97706;font-style:italic}.id-cli{color:#0284c7;font-style:italic}.mode-cell{font-weight:700}
    .st-pill{font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;display:inline-block}.st-success{color:#059669;background:#d1fae5}.st-pending{color:#b45309;background:#fef3c7}.st-failed{color:#dc2626;background:#ffe4e6}.st-refunded{color:#0284c7;background:#e0f2fe}.st-unknown{color:#475569;background:#e2e8f0}
    .btn-act-disp{display:inline-block;padding:2px 8px;border-radius:6px;background:#e0f2fe;color:#0369a1!important;border:1px solid #bae6fd;font-size:10px;font-weight:800;text-decoration:none!important}
    .btn-act-disp.cmp{background:#fef3c7;color:#92400e!important;border-color:#fde68a}
    @media(max-width:1199px){.rr-grid-row1{grid-template-columns:repeat(3,minmax(130px,1fr))}.rr-grid-row2{grid-template-columns:repeat(3,minmax(140px,1fr))}}@media(max-width:767px){.rr-pills-row{grid-template-columns:repeat(2,1fr)}.rr-grid-row1,.rr-grid-row2{grid-template-columns:repeat(2,minmax(0,1fr))}.rr-btn-col{grid-column:1/-1}.table-responsive{overflow-x:auto}.rr-wrap{min-width:0}}
  </style>
</head>
<body>
  <div class="page"><div class="page-main"><main class="main-content"><div class="container-fluid px-2 pt-2">${bodyHtml}</div></main></div></div>
  <script src="/auth-client.js"></script>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/reports/recharge-report',
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserRechargeReportPage };
};
