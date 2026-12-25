'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

module.exports = function createUserMyMarginPage({ db, formatMinorUnits, getGeneralSettings }) {
  async function sendUserMyMarginPage(user, response, searchParams = new URLSearchParams()) {
    const genSettings = typeof getGeneralSettings === 'function' ? await getGeneralSettings().catch(() => ({})) : {};
    const showMarginEnabled = genSettings?.showMarginEnabled !== false;
    const filters = {
      service: String(searchParams.get('service') || '').trim(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      circle: String(searchParams.get('circle') || '').trim(),
    };

    const [operatorRes, marginRes, circleRes] = await Promise.all([
      db.query("SELECT id, operator_name, operator_code, service_type FROM operator_definitions WHERE status='active' AND deleted_at IS NULL ORDER BY operator_name ASC").catch(() => ({ rows: [] })),
      db.query(`
        SELECT m.id, m.operator_id, m.circle_name, m.commission_percent, m.margin_type,
               m.required_min_roffer_minor, m.is_active, m.is_admin_approved,
               o.operator_name, o.operator_code, o.service_type
        FROM buyer_margin_settings m
        JOIN operator_definitions o ON o.id = m.operator_id
        WHERE m.user_id = $1 AND m.deleted_at IS NULL AND m.is_active = true
        ORDER BY o.operator_name ASC, m.circle_name ASC
      `, [user.id]).catch(() => ({ rows: [] })),
      db.query("SELECT DISTINCT circle_name FROM buyer_margin_settings WHERE user_id=$1 AND deleted_at IS NULL AND is_active = true ORDER BY circle_name ASC", [user.id]).catch(() => ({ rows: [] })),
    ]);

    const operators = operatorRes.rows || [];
    const rawServices = [...new Set(operators.map((row) => row.service_type).filter(Boolean))];
    const serviceChoices = [];
    const seenChoices = new Set();
    for (const s of ['Mobile', 'DTH', ...rawServices]) {
      if (!seenChoices.has(s)) {
        seenChoices.add(s);
        serviceChoices.push(s);
      }
    }
    const circles = (circleRes.rows || []).map((row) => row.circle_name).filter(Boolean);

    const operatorIds = new Set(operators.map((row) => row.id));
    const filteredRows = (marginRes.rows || []).filter((row) => {
      if (row.is_active === false) return false;
      if (filters.service) {
        const svc = String(row.service_type || '').toLowerCase();
        const flt = filters.service.toLowerCase();
        if (flt === 'mobile') {
          if (!svc.includes('mobile') && svc !== 'prepaid' && svc !== 'postpaid') return false;
        } else if (flt === 'dth') {
          if (!svc.includes('dth')) return false;
        } else if (row.service_type !== filters.service) {
          return false;
        }
      }
      if (filters.operatorId && operatorIds.has(filters.operatorId) && row.operator_id !== filters.operatorId) return false;
      if (filters.circle && row.circle_name !== filters.circle) return false;
      return true;
    });

    const rowsHtml = !showMarginEnabled
      ? '<tr><td colspan="6" class="empty-row">Margin viewing is currently disabled by Administrator in General Settings.</td></tr>'
      : (filteredRows.length
        ? filteredRows.map((row, index) => {
          const isFlat = String(row.margin_type || 'percent').toLowerCase() === 'flat';
          const margin = Number(row.commission_percent || 0).toFixed(4).replace(/\.?0+$/, '');
          const marginTypeLabel = isFlat ? 'Flat (₹)' : '%';
          const marginValLabel = isFlat ? `₹${margin || '0'}` : `${margin || '0'}%`;
          const surcharge = row.required_min_roffer_minor != null
            ? formatMinorUnits(row.required_min_roffer_minor)
            : '0.00';
          return `
            <tr>
              <td class="text-center">${index + 1}</td>
              <td class="operator-name"><span class="operator-dot"></span>${escapeHtml(row.operator_name || 'Unknown Operator')}${row.operator_code ? ` <small class="text-muted font-monospace">(${escapeHtml(row.operator_code)})</small>` : ''}</td>
              <td>${escapeHtml(row.service_type || 'Other')}</td>
              <td class="text-center"><span class="value-pill type">${escapeHtml(marginTypeLabel)}</span></td>
              <td class="text-center"><span class="value-pill margin">${escapeHtml(marginValLabel)}</span></td>
              <td class="text-center"><span class="value-pill surcharge">₹${escapeHtml(surcharge)}</span></td>
            </tr>`;
        }).join('')
        : '<tr><td colspan="6" class="empty-row">No margin records found. Contact admin to configure operator margins.</td></tr>');

    const selected = (actual, expected) => actual === expected ? ' selected' : '';
    const serviceOptions = serviceChoices.map((service) => `<option value="${escapeHtml(service)}"${selected(filters.service, service)}>${escapeHtml(service)}</option>`).join('');
    const operatorOptions = operators.map((operator) => `<option value="${escapeHtml(operator.id)}"${selected(filters.operatorId, operator.id)}>${escapeHtml(operator.operator_name)} · ${escapeHtml(operator.service_type || '')}</option>`).join('');
    const circleOptions = circles.map((circle) => `<option value="${escapeHtml(circle)}"${selected(filters.circle, circle)}>${escapeHtml(circle)}</option>`).join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My Margin - User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--ink:#0f2942;--muted:#5b7087;--card:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{color:var(--ink);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif}
    .margin-page{width:100%;padding:6px 8px 16px}
    .filter-card,.table-card{background:var(--card);border:1px solid rgba(255,255,255,.95);border-top:2.5px solid #0284c7;border-radius:10px;box-shadow:var(--shadow);overflow:hidden;margin-bottom:8px}
    .card-head{height:38px;padding:0 12px;display:flex;align-items:center;justify-content:space-between;background:linear-gradient(180deg,rgba(246,250,255,.98),rgba(232,242,253,.92));border-bottom:1px solid #d8e5f3;color:var(--ink);font-size:12px;font-weight:800;text-transform:uppercase}
    .card-head-left{display:flex;align-items:center;gap:7px}.card-head-left i{color:#0284c7}.record-count{font-size:10.5px;font-weight:700;text-transform:none;color:var(--muted)}
    .filter-body{padding:8px 10px}.filter-grid{display:grid;grid-template-columns:minmax(160px,1fr) minmax(220px,1.35fr) minmax(180px,1fr) auto;gap:8px;align-items:end}
    .filter-field label{display:block;margin-bottom:3px;color:#51657a;font-size:10.5px;font-weight:800}.filter-field select{width:100%;height:31px;border:1px solid #d4e3f3;border-radius:7px;background:linear-gradient(180deg,#fff,#f4f9ff);color:var(--ink);font-size:11.5px;font-weight:700;padding:3px 8px}
    .filter-actions{display:flex;gap:6px}.search-btn,.clear-btn{height:31px;min-width:34px;border-radius:7px;border:1px solid #89c9e8;background:linear-gradient(145deg,#38bdf8,#0284c7);color:#fff!important;font-size:11px;font-weight:800;text-decoration:none!important;display:inline-flex;align-items:center;justify-content:center;padding:0 11px}.clear-btn{border-color:#efb0ba;background:linear-gradient(145deg,#fb7185,#e11d48)}
    .margin-table{width:100%;margin:0;border-collapse:collapse}.margin-table thead th{height:34px;padding:7px 10px;background:#e9f1fa;color:#51657a;font-size:9.5px;font-weight:800;text-transform:uppercase;letter-spacing:.3px;border:1px solid #d8e5f3;white-space:nowrap}.margin-table tbody td{height:43px;padding:7px 10px;border:1px solid rgba(216,229,243,.88);font-size:11.5px;color:var(--ink);vertical-align:middle}.margin-table tbody tr:nth-child(even){background:rgba(246,250,255,.72)}.margin-table tbody tr:hover{background:#edf7ff}
    .operator-name{font-weight:800;white-space:nowrap}.operator-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:linear-gradient(145deg,#38bdf8,#0284c7);box-shadow:0 0 0 3px rgba(14,165,233,.12);margin-right:8px}.value-pill{display:inline-flex;min-width:58px;height:25px;align-items:center;justify-content:center;border-radius:999px;font-size:10.5px;font-weight:800;padding:0 10px}.value-pill.type{background:#f1f5f9;color:#334155;border:1px solid #cbd5e1}.value-pill.margin{background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd}.value-pill.surcharge{background:#ecfdf5;color:#047857;border:1px solid #a7f3d0}.empty-row{text-align:center;height:90px!important;color:#64748b;font-weight:700}
    @media(max-width:991px){.margin-page{padding:6px}.filter-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.filter-actions{grid-column:1/-1}.table-card{overflow-x:auto}.margin-table{min-width:720px}}
  </style>
</head>
<body>
  <div class="page"><div class="page-main"><main class="main-content"><div class="margin-page">
    <section class="filter-card">
      <div class="card-head"><div class="card-head-left"><i class="fa fa-filter"></i><span>My Margin Filters</span></div></div>
      <form method="GET" action="/reports/my-margin" class="filter-body">
        <div class="filter-grid">
          <div class="filter-field"><label for="serviceFilter">Services</label><select id="serviceFilter" name="service"><option value="">All Services</option>${serviceOptions}</select></div>
          <div class="filter-field"><label for="operatorFilter">Operator</label><select id="operatorFilter" name="operatorId"><option value="">All Operators</option>${operatorOptions}</select></div>
          <div class="filter-field"><label for="circleFilter">Circle</label><select id="circleFilter" name="circle"><option value="">All Circles</option>${circleOptions}</select></div>
          <div class="filter-actions"><button type="submit" class="search-btn"><i class="fa fa-search mr-1"></i>Search</button><a href="/reports/my-margin" class="clear-btn"><i class="fa fa-times mr-1"></i>Clear</a></div>
        </div>
      </form>
    </section>

    <section class="table-card">
      <div class="card-head"><div class="card-head-left"><i class="fa fa-table"></i><span>Operator Margin Details</span></div><span class="record-count">Read-Only View &bull; Showing ${filteredRows.length} record(s)</span></div>
      <div class="table-responsive"><table class="margin-table"><thead><tr><th class="text-center">Sr No</th><th>Operator Name</th><th>Service Type</th><th class="text-center">Margin Type</th><th class="text-center">API Margin</th><th class="text-center">Surcharge</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
    </section>
  </div></main></div></div>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/reports/my-margin',
    });
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserMyMarginPage };
};
