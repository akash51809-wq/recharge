'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = function createUserComplaintReportPage({ db, formatMinorUnits, decryptMobile }) {
  function getTodayString() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatDateTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
    });
  }

  async function sendUserComplaintReportPage(user, response, searchParams = new URLSearchParams()) {
    const today = getTodayString();
    const filters = {
      fromDate: String(searchParams.get('fromDate') || '').trim(),
      toDate: String(searchParams.get('toDate') || '').trim(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      status: String(searchParams.get('status') || 'all').trim().toLowerCase(),
    };

    const conditions = [
      'r.user_id = $1',
      "((r.dispute_status IS NOT NULL AND r.dispute_status NOT IN ('none', '')) OR d.id IS NOT NULL)",
    ];
    const values = [user.id];
    const add = (value) => { values.push(value); return `$${values.length}`; };

    if (filters.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.fromDate)) {
      conditions.push(`COALESCE(r.dispute_created_at, d.created_at, r.created_at) >= (${add(filters.fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.toDate)) {
      conditions.push(`COALESCE(r.dispute_created_at, d.created_at, r.created_at) < (((${add(filters.toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) {
      conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    }
    if (filters.status !== 'all') {
      const status = filters.status === 'success' ? 'accepted' : filters.status;
      if (['pending', 'accepted', 'rejected'].includes(status)) {
        conditions.push(`LOWER(COALESCE(r.dispute_status, d.status, 'pending')) = ${add(status)}`);
      }
    }

    const [operatorRes, result] = await Promise.all([
      db.query("SELECT id, operator_name, service_type FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC").catch(() => ({ rows: [] })),
      db.query(`
        SELECT r.id AS order_id, r.mobile_number, r.mobile_ciphertext,
               COALESCE(r.operator_name, op.operator_name, r.operator_code, '-') AS resolved_operator,
               r.circle_name, r.amount_minor,
               r.status AS recharge_status, r.idempotency_key, r.provider_reference,
               COALESCE(r.dispute_status, d.status, 'pending') AS dispute_status,
               COALESCE(r.dispute_reason, d.reason, 'No reason specified') AS dispute_reason,
               COALESCE(r.dispute_resolution_note, d.resolution_note, '') AS dispute_resolution_note,
               COALESCE(r.dispute_created_at, d.created_at, r.created_at) AS dispute_created_at,
               COALESCE(r.dispute_resolved_at, d.resolved_at) AS dispute_resolved_at,
               d.dispute_code
        FROM recharge_orders r
        LEFT JOIN recharge_disputes d ON d.order_id = r.id
        LEFT JOIN operator_definitions op ON op.id = r.operator_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY COALESCE(r.dispute_created_at, d.created_at, r.created_at) DESC
        LIMIT 500
      `, values).catch(() => ({ rows: [] })),
    ]);

    if (searchParams.get('download') === 'csv') {
      const csvCell = (val) => `"${String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
      const csvLines = [
        ['Complaint ID', 'Ref ID', 'Mobile', 'Operator', 'Circle', 'Amount', 'Reason', 'Status', 'Complaint Date', 'Resolution'].join(','),
        ...(result.rows || []).map((row) => {
          let mobile = row.mobile_number || '';
          if (!mobile && row.mobile_ciphertext && decryptMobile) {
            try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
          }
          const code = row.dispute_code || `CMP-${row.order_id.slice(0, 8).toUpperCase()}`;
          return [
            csvCell(code),
            csvCell(row.idempotency_key || '-'),
            csvCell(mobile),
            csvCell(row.resolved_operator || '-'),
            csvCell(row.circle_name || 'All'),
            csvCell(formatMinorUnits(row.amount_minor || 0)),
            csvCell(row.dispute_reason || 'Recharge issue'),
            csvCell(row.dispute_status || 'pending'),
            csvCell(formatDateTime(row.dispute_created_at)),
            csvCell(row.dispute_resolution_note || '-'),
          ].join(',');
        }),
      ];
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="complaint-report.csv"',
        'cache-control': 'no-store',
      });
      response.end(csvLines.join('\r\n'));
      return;
    }

    let pendingCount = 0;
    let successCount = 0;
    let rejectedCount = 0;

    const rowsHtml = (result.rows || []).map((row, index) => {
      const status = String(row.dispute_status || 'pending').toLowerCase();
      if (status === 'pending') pendingCount++;
      else if (status === 'accepted') successCount++;
      else if (status === 'rejected') rejectedCount++;

      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
      }

      let statusHtml = '<span class="st-pill st-pending">Pending</span>';
      if (status === 'accepted') statusHtml = '<span class="st-pill st-success"><i class="fa fa-check-circle mr-1"></i>Accepted / Refunded</span>';
      if (status === 'rejected') statusHtml = '<span class="st-pill st-rejected"><i class="fa fa-times-circle mr-1"></i>Rejected</span>';

      const complaintCode = row.dispute_code || `CMP-${row.order_id.slice(0, 8).toUpperCase()}`;
      return `
        <tr>
          <td class="text-center index-cell">${index + 1}</td>
          <td><div class="complaint-code">${escapeHtml(complaintCode)}</div><small class="ref-code">Ref: ${escapeHtml(row.idempotency_key || '-')}</small></td>
          <td class="number-cell">${escapeHtml(mobile)}</td>
          <td><div class="operator-name">${escapeHtml(row.resolved_operator || row.operator_name || '-')}</div><small class="circle-name">${escapeHtml(row.circle_name || 'All')}</small></td>
          <td class="amount-cell">₹${escapeHtml(formatMinorUnits(row.amount_minor || 0))}</td>
          <td class="reason-cell">${escapeHtml(row.dispute_reason || 'Recharge issue')}</td>
          <td class="text-center">${statusHtml}</td>
          <td class="date-cell"><div>${escapeHtml(formatDateTime(row.dispute_created_at))}</div><small>${row.dispute_resolved_at ? `Resolved: ${escapeHtml(formatDateTime(row.dispute_resolved_at))}` : 'Resolution pending'}</small></td>
          <td class="resolution-cell">${escapeHtml(row.dispute_resolution_note || '-')}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="9" class="empty-row">No complaints found.</td></tr>';

    const operatorOptions = (operatorRes.rows || []).map((operator) => `<option value="${escapeHtml(operator.id)}"${filters.operatorId === operator.id ? ' selected' : ''}>${escapeHtml(operator.operator_name)} (${escapeHtml(operator.service_type || '')})</option>`).join('');

    const exportParams = new URLSearchParams();
    if (filters.fromDate) exportParams.set('fromDate', filters.fromDate);
    if (filters.toDate) exportParams.set('toDate', filters.toDate);
    if (filters.operatorId) exportParams.set('operatorId', filters.operatorId);
    if (filters.status !== 'all') exportParams.set('status', filters.status);
    exportParams.set('download', 'csv');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Complain Report - User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--ink:#0f2942;--muted:#5b7087;--card:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{color:var(--ink);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    .complaint-page{width:100%;padding:6px 8px 16px}.kpi-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:8px}.kpi-card,.filter-card,.table-card{background:var(--card);border:1px solid rgba(255,255,255,.95);border-radius:9px;box-shadow:var(--shadow)}
    .kpi-card{min-height:62px;padding:8px 10px;border-left:3px solid #0284c7}.kpi-card.pending{border-left-color:#f59e0b}.kpi-card.success{border-left-color:#10b981}.kpi-card.rejected{border-left-color:#ef4444}.kpi-label{font-size:9.5px;font-weight:800;text-transform:uppercase;color:#64748b}.kpi-value{font-size:19px;font-weight:800;margin-top:2px}
    .filter-card,.table-card{border-top:2.5px solid #0284c7;overflow:hidden;margin-bottom:8px}.card-head{height:38px;padding:0 11px;display:flex;align-items:center;justify-content:space-between;background:linear-gradient(180deg,rgba(246,250,255,.98),rgba(232,242,253,.92));border-bottom:1px solid #d8e5f3;color:var(--ink);font-size:11.5px;font-weight:800;text-transform:uppercase}.card-head i{color:#0284c7;margin-right:6px}.record-count{font-size:10.5px;text-transform:none;color:var(--muted)}
    .filter-body{padding:8px 10px}.filter-grid{display:grid;grid-template-columns:repeat(4,minmax(130px,1fr)) auto;gap:7px;align-items:end}.filter-field label{display:block;font-size:10.5px;font-weight:800;color:#51657a;margin-bottom:3px}.filter-field input,.filter-field select{width:100%;height:31px;border:1px solid #d4e3f3;border-radius:7px;background:linear-gradient(180deg,#fff,#f4f9ff);font-size:11.5px;font-weight:700;color:var(--ink);padding:3px 8px}.filter-actions{display:flex;gap:6px}.search-btn,.download-btn,.clear-btn{height:31px;border-radius:7px;border:1px solid #89c9e8;background:linear-gradient(145deg,#38bdf8,#0284c7);color:#fff!important;font-size:11px;font-weight:800;text-decoration:none!important;display:inline-flex;align-items:center;justify-content:center;padding:0 10px}.download-btn{border-color:#86efac;background:linear-gradient(145deg,#34d399,#059669)}.clear-btn{border-color:#efb0ba;background:linear-gradient(145deg,#fb7185,#e11d48)}
    .table-responsive{width:100%;overflow:auto}.complaint-table{width:100%;min-width:980px;margin:0;border-collapse:collapse}.complaint-table thead th{height:34px;padding:7px 9px;background:#e9f1fa;color:#51657a;font-size:9.5px;font-weight:800;text-transform:uppercase;border:1px solid #d8e5f3;white-space:nowrap}.complaint-table tbody td{height:43px;padding:7px 9px;border:1px solid rgba(216,229,243,.88);font-size:10.5px;vertical-align:middle;color:var(--ink)}.complaint-table tbody tr:nth-child(even){background:rgba(246,250,255,.72)}.complaint-table tbody tr:hover{background:#edf7ff}
    .index-cell{width:42px;font-weight:800;color:#64748b}.complaint-code,.operator-name,.amount-cell{font-weight:800}.complaint-code{color:#0369a1}.ref-code,.circle-name,.date-cell small{font-size:9.5px;color:#64748b}.number-cell{font-family:ui-monospace,monospace;font-weight:800}.reason-cell,.resolution-cell{max-width:200px;line-height:1.35}.st-pill{display:inline-flex;height:24px;align-items:center;border-radius:999px;padding:0 8px;font-size:9.5px;font-weight:800;white-space:nowrap}.st-pending{background:#fef3c7;color:#b45309}.st-success{background:#d1fae5;color:#047857}.st-rejected{background:#ffe4e6;color:#dc2626}.empty-row{text-align:center;height:90px!important;color:#64748b;font-weight:700}
    @media(max-width:991px){.complaint-page{padding:6px}.kpi-row{grid-template-columns:1fr}.filter-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.filter-actions{grid-column:1/-1}.table-card{overflow-x:auto}}
  </style>
</head>
<body>
  <div class="page"><div class="page-main"><main class="main-content"><div class="complaint-page">
    <div class="kpi-row">
      <div class="kpi-card pending"><div class="kpi-label">Pending Complaints</div><div class="kpi-value text-warning">${pendingCount}</div></div>
      <div class="kpi-card success"><div class="kpi-label">Accepted / Refunded</div><div class="kpi-value text-success">${successCount}</div></div>
      <div class="kpi-card rejected"><div class="kpi-label">Rejected</div><div class="kpi-value text-danger">${rejectedCount}</div></div>
    </div>

    <section class="filter-card">
      <div class="card-head"><div><i class="fa fa-filter"></i>Complaint Report Filters</div></div>
      <form method="GET" action="/reports/complain-report" class="filter-body">
        <div class="filter-grid">
          <div class="filter-field"><label for="fromDate">Date From</label><input id="fromDate" type="date" name="fromDate" value="${escapeHtml(filters.fromDate)}"></div>
          <div class="filter-field"><label for="toDate">Date To</label><input id="toDate" type="date" name="toDate" value="${escapeHtml(filters.toDate)}"></div>
          <div class="filter-field"><label for="operatorFilter">Operator</label><select id="operatorFilter" name="operatorId"><option value="">All Operators</option>${operatorOptions}</select></div>
          <div class="filter-field"><label for="statusFilter">Status</label><select id="statusFilter" name="status"><option value="all"${filters.status === 'all' ? ' selected' : ''}>All Status</option><option value="pending"${filters.status === 'pending' ? ' selected' : ''}>Pending</option><option value="success"${filters.status === 'success' ? ' selected' : ''}>Success / Accepted</option><option value="rejected"${filters.status === 'rejected' ? ' selected' : ''}>Rejected</option></select></div>
          <div class="filter-actions"><button type="submit" class="search-btn"><i class="fa fa-search mr-1"></i>Search</button><a href="/reports/complain-report?${escapeHtml(exportParams.toString())}" class="download-btn"><i class="fa fa-download mr-1"></i>Download</a></div>
        </div>
      </form>
    </section>

    <section class="table-card">
      <div class="card-head"><div><i class="fa fa-list-alt"></i>Complaint List</div><span class="record-count">Showing ${(result.rows || []).length} record(s)</span></div>
      <div class="table-responsive"><table class="complaint-table"><thead><tr><th class="text-center">#</th><th>Complaint ID</th><th>Mobile</th><th>Operator</th><th class="text-right">Amount</th><th>Reason</th><th class="text-center">Status</th><th>Complaint Date</th><th>Resolution</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
    </section>
  </div></main></div></div>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user', userId: user.id, db, currentPath: '/reports/complain-report',
    });
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserComplaintReportPage };
};
