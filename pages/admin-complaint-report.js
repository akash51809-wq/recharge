'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

module.exports = function createAdminComplaintReportPage({ db, formatMinorUnits, decryptMobile, sendJson, httpError }) {

  function formatDateTime(isoString) {
    if (!isoString) return '-';
    try {
      const d = new Date(isoString);
      return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
    } catch {
      return String(isoString).replace('T', ' ').slice(0, 19);
    }
  }

  function buildConditions(params) {
    const fromDate = String(params.get('fromDate') || '').trim();
    const toDate = String(params.get('toDate') || '').trim();
    const user = String(params.get('user') || params.get('buyer') || '').trim();
    const operatorId = String(params.get('operatorId') || '').trim();
    const status = String(params.get('status') || '').trim().toLowerCase();
    const search = String(params.get('search') || '').trim();
    const limit = String(params.get('limit') || '50').trim().toLowerCase();

    const conditions = ["(r.dispute_status IS NOT NULL AND r.dispute_status NOT IN ('none', '') OR d.id IS NOT NULL)"];
    const values = [];
    const add = (val) => { values.push(val); return `$${values.length}`; };

    if (fromDate) {
      conditions.push(`COALESCE(r.dispute_created_at, d.created_at, r.created_at) >= (${add(fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (toDate) {
      conditions.push(`COALESCE(r.dispute_created_at, d.created_at, r.created_at) < (((${add(toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (user) {
      const uLike = add(`%${user}%`);
      conditions.push(`(b.username ILIKE ${uLike} OR COALESCE(b.name, '') ILIKE ${uLike} OR COALESCE(b.email, '') ILIKE ${uLike})`);
    }
    if (operatorId && /^[0-9a-f-]{36}$/i.test(operatorId)) {
      conditions.push(`r.operator_id = ${add(operatorId)}`);
    }
    if (status && status !== 'all') {
      const normalizedStatus = status === 'refund' || status === 'refunded' ? 'accepted' : status;
      conditions.push(`LOWER(COALESCE(r.dispute_status, d.status, 'pending')) = ${add(normalizedStatus)}`);
    }
    if (search) {
      const q = add(`%${search}%`);
      conditions.push(`(r.mobile_number ILIKE ${q} OR COALESCE(r.idempotency_key, '') ILIKE ${q} OR r.id::text ILIKE ${q} OR COALESCE(d.dispute_code, '') ILIKE ${q} OR COALESCE(r.dispute_reason, d.reason, '') ILIKE ${q} OR b.username ILIKE ${q} OR COALESCE(b.name, '') ILIKE ${q})`);
    }

    let limitNum = 50;
    if (limit === '25') limitNum = 25;
    else if (limit === '100') limitNum = 100;
    else if (limit === '200') limitNum = 200;
    else if (limit === 'all') limitNum = 2000;

    return {
      whereClause: `WHERE ${conditions.join(' AND ')}`,
      values,
      fromDate,
      toDate,
      user,
      operatorId,
      status,
      search,
      limit: String(limitNum),
    };
  }

  async function streamCsv(searchParams, response) {
    const filterInfo = buildConditions(searchParams);

    const query = `
      SELECT r.id AS order_id, r.user_id AS buyer_user_id,
             r.mobile_number, r.operator_name, r.circle_name, r.amount_minor,
             r.status AS recharge_status, r.idempotency_key, r.provider_reference,
             COALESCE(r.dispute_status, d.status, 'pending') AS dispute_status,
             COALESCE(r.dispute_reason, d.reason, 'No reason specified') AS dispute_reason,
             COALESCE(r.dispute_resolution_note, d.resolution_note, '') AS dispute_resolution_note,
             COALESCE(r.dispute_created_at, d.created_at, r.created_at) AS dispute_created_at,
             COALESCE(r.dispute_resolved_at, d.resolved_at) AS dispute_resolved_at,
             b.username AS buyer_username, b.name AS buyer_name, b.phone_ciphertext AS buyer_phone, b.email AS buyer_email,
             res.username AS resolved_by_username, res.name AS resolved_by_name,
             d.dispute_code
      FROM recharge_orders r
      LEFT JOIN users b ON b.id = r.user_id
      LEFT JOIN users res ON res.id = r.dispute_resolved_by
      LEFT JOIN recharge_disputes d ON d.order_id = r.id
      ${filterInfo.whereClause}
      ORDER BY COALESCE(r.dispute_created_at, d.created_at, r.created_at) DESC
      LIMIT 10000
    `;

    const result = await db.query(query, filterInfo.values);
    const fileName = `user_complaints_${filterInfo.fromDate || 'all'}_to_${filterInfo.toDate || 'all'}.csv`;

    response.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
    });

    const csvHeader = [
      'Complaint Code',
      'Order ID',
      'Buyer Username',
      'Buyer Name',
      'Buyer Mobile',
      'Buyer Email',
      'Recharged Mobile',
      'Operator',
      'Circle',
      'Amount (INR)',
      'Complaint Reason',
      'Complaint Status',
      'Complaint Date (IST)',
      'Resolved Date (IST)',
      'Resolved By',
      'Resolution Note',
    ].join(',') + '\r\n';

    const lines = [csvHeader];
    for (const row of result.rows) {
      let buyerMobile = '';
      if (row.buyer_phone && typeof decryptMobile === 'function') {
        try { buyerMobile = decryptMobile(row.buyer_phone); } catch {}
      }

      const line = [
        `"${String(row.dispute_code || ('CMP-' + row.order_id.slice(0, 8).toUpperCase())).replace(/"/g, '""')}"`,
        `"${String(row.order_id).replace(/"/g, '""')}"`,
        `"${String(row.buyer_username || '').replace(/"/g, '""')}"`,
        `"${String(row.buyer_name || '').replace(/"/g, '""')}"`,
        `"${buyerMobile}"`,
        `"${String(row.buyer_email || '').replace(/"/g, '""')}"`,
        `"${String(row.mobile_number || '').replace(/"/g, '""')}"`,
        `"${String(row.operator_name || '').replace(/"/g, '""')}"`,
        `"${String(row.circle_name || '').replace(/"/g, '""')}"`,
        `"${formatMinorUnits(row.amount_minor || 0)}"`,
        `"${String(row.dispute_reason || '').replace(/"/g, '""')}"`,
        `"${String(row.dispute_status || '').toUpperCase()}"`,
        `"${formatDateTime(row.dispute_created_at)}"`,
        `"${formatDateTime(row.dispute_resolved_at)}"`,
        `"${String(row.resolved_by_name || row.resolved_by_username || '-').replace(/"/g, '""')}"`,
        `"${String(row.dispute_resolution_note || '').replace(/"/g, '""')}"`,
      ].join(',') + '\r\n';
      lines.push(line);
    }

    response.end(lines.join(''));
  }

  async function sendAdminComplaintReportPage(admin, response, searchParams = new URLSearchParams()) {
    if (searchParams.get('format') === 'csv' || searchParams.get('export') === 'csv') {
      return streamCsv(searchParams, response);
    }

    const filterInfo = buildConditions(searchParams);

    // Fetch operators list for filter dropdown
    const opListRes = await db.query(
      `SELECT id, operator_name, service_type FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC`
    );

    // Fetch KPI summaries
    const kpiRes = await db.query(`
      SELECT
        COUNT(*)::int AS total_complaints,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(r.dispute_status, d.status, 'pending')) = 'pending')::int AS pending_complaints,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(r.dispute_status, d.status, 'pending')) = 'accepted')::int AS accepted_complaints,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(r.dispute_status, d.status, 'pending')) = 'rejected')::int AS rejected_complaints,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS total_disputed_minor
      FROM recharge_orders r
      LEFT JOIN recharge_disputes d ON d.order_id = r.id
      WHERE (r.dispute_status IS NOT NULL AND r.dispute_status NOT IN ('none', '') OR d.id IS NOT NULL)
    `);
    const kpi = kpiRes.rows[0] || {
      total_complaints: 0,
      pending_complaints: 0,
      accepted_complaints: 0,
      rejected_complaints: 0,
      total_disputed_minor: 0,
    };

    // Query filtered complaints
    const query = `
      SELECT r.id AS order_id, r.user_id AS buyer_user_id,
             r.mobile_number, r.operator_name, r.circle_name, r.amount_minor,
             r.status AS recharge_status, r.idempotency_key, r.provider_reference,
             COALESCE(r.dispute_status, d.status, 'pending') AS dispute_status,
             COALESCE(r.dispute_reason, d.reason, 'No reason specified') AS dispute_reason,
             COALESCE(r.dispute_resolution_note, d.resolution_note, '') AS dispute_resolution_note,
             COALESCE(r.dispute_created_at, d.created_at, r.created_at) AS dispute_created_at,
             COALESCE(r.dispute_resolved_at, d.resolved_at) AS dispute_resolved_at,
             b.username AS buyer_username, b.name AS buyer_name, b.phone_ciphertext AS buyer_phone, b.email AS buyer_email,
             res.username AS resolved_by_username, res.name AS resolved_by_name,
             d.dispute_code, d.id AS dispute_id
      FROM recharge_orders r
      LEFT JOIN users b ON b.id = r.user_id
      LEFT JOIN users res ON res.id = r.dispute_resolved_by
      LEFT JOIN recharge_disputes d ON d.order_id = r.id
      ${filterInfo.whereClause}
      ORDER BY COALESCE(r.dispute_created_at, d.created_at, r.created_at) DESC
      LIMIT ${Number(filterInfo.limit) || 50}
    `;

    const result = await db.query(query, filterInfo.values);

    // Build rows HTML
    const rowsHtml = result.rows.map((row, idx) => {
      let buyerMobile = '';
      if (row.buyer_phone && typeof decryptMobile === 'function') {
        try { buyerMobile = decryptMobile(row.buyer_phone); } catch {}
      }

      const complaintCode = row.dispute_code || ('CMP-' + row.order_id.slice(0, 8).toUpperCase());
      const dStatus = String(row.dispute_status || 'pending').toLowerCase();

      let statusBadge = '<span class="badge badge-warning text-white px-2 py-1"><i class="fa fa-clock-o mr-1"></i> Pending</span>';
      if (dStatus === 'accepted') {
        statusBadge = '<span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i> Accepted & Refunded</span>';
      } else if (dStatus === 'rejected') {
        statusBadge = '<span class="badge badge-danger px-2 py-1"><i class="fa fa-times-circle mr-1"></i> Rejected (Fake)</span>';
      }

      const modalPayload = escapeHtml(JSON.stringify({
        complaintCode,
        orderId: row.order_id,
        idempotencyKey: row.idempotency_key || '-',
        buyerUsername: row.buyer_username || '-',
        buyerName: row.buyer_name || 'Buyer',
        buyerMobile: buyerMobile || '-',
        buyerEmail: row.buyer_email || '-',
        rechargeMobile: row.mobile_number || '-',
        operatorName: row.operator_name || '-',
        circleName: row.circle_name || '-',
        amount: formatMinorUnits(row.amount_minor || 0),
        reason: row.dispute_reason || 'No reason specified',
        status: dStatus,
        createdAt: formatDateTime(row.dispute_created_at),
        resolvedAt: formatDateTime(row.dispute_resolved_at),
        resolvedBy: row.resolved_by_name || row.resolved_by_username || '-',
        resolutionNote: row.dispute_resolution_note || '-',
      }));

      return `
        <tr>
          <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
          <td>
            <span class="badge badge-primary font-monospace">${escapeHtml(complaintCode)}</span>
            <div class="small text-muted font-monospace mt-1" title="Order ID: ${escapeHtml(row.order_id)}">
              ${escapeHtml(row.order_id.slice(0, 13))}...
            </div>
          </td>
          <td>
            <div class="font-weight-bold text-dark">${escapeHtml(row.buyer_name || 'Buyer')}</div>
            <div class="small text-muted font-monospace"><i class="fa fa-user mr-1"></i>${escapeHtml(row.buyer_username || '-')}</div>
            ${buyerMobile ? `<div class="small text-muted"><i class="fa fa-phone mr-1"></i>${escapeHtml(buyerMobile)}</div>` : ''}
          </td>
          <td>
            <div class="font-weight-bold font-monospace text-primary" style="font-size:14px;">
              ${escapeHtml(row.mobile_number || '-')}
            </div>
            <div class="small text-muted">
              ${escapeHtml(row.operator_name || '-')} · ${escapeHtml(row.circle_name || 'All')}
            </div>
          </td>
          <td class="text-right">
            <span class="font-weight-bold text-success font-monospace" style="font-size:14px;">
              ₹${formatMinorUnits(row.amount_minor || 0)}
            </span>
          </td>
          <td style="max-width: 250px;">
            <div class="text-dark small font-weight-bold text-truncate" title="${escapeHtml(row.dispute_reason || '')}">
              ${escapeHtml(row.dispute_reason || 'No reason specified')}
            </div>
          </td>
          <td class="text-center" style="white-space:nowrap;">
            ${statusBadge}
          </td>
          <td class="small text-muted" style="white-space:nowrap;">
            ${formatDateTime(row.dispute_created_at)}
          </td>
          <td>
            ${row.dispute_resolved_at ? `
              <div class="small font-weight-bold text-dark">${formatDateTime(row.dispute_resolved_at)}</div>
              <div class="small text-muted text-truncate" style="max-width:180px;" title="${escapeHtml(row.dispute_resolution_note || '')}">
                <i class="fa fa-comment-o mr-1"></i>${escapeHtml(row.dispute_resolution_note || '-')}
              </div>
            ` : '<span class="text-muted small font-italic">Unresolved</span>'}
          </td>
          <td class="text-center" style="white-space:nowrap;">
            <button type="button" class="btn btn-xs btn-outline-info btn-view-complaint" data-json="${modalPayload}" title="View Full Details">
              <i class="fa fa-eye mr-1"></i> Details
            </button>
            ${dStatus === 'pending' ? `
              <button type="button" class="btn btn-xs btn-success ml-1 btn-quick-accept" data-id="${row.order_id}" data-user="${escapeHtml(row.buyer_name || row.buyer_username)}" data-amount="₹${formatMinorUnits(row.amount_minor || 0)}" title="Accept & Refund">
                <i class="fa fa-check"></i>
              </button>
              <button type="button" class="btn btn-xs btn-danger ml-1 btn-quick-reject" data-id="${row.order_id}" data-user="${escapeHtml(row.buyer_name || row.buyer_username)}" title="Reject Complaint">
                <i class="fa fa-times"></i>
              </button>
            ` : ''}
          </td>
        </tr>
      `;
    }).join('');

    const operatorFilterOpts = opListRes.rows.map(o => `
      <option value="${o.id}" ${filterInfo.operatorId === o.id ? 'selected' : ''}>${escapeHtml(o.operator_name)} (${escapeHtml(o.service_type)})</option>
    `).join('');

    const csvParams = new URLSearchParams(searchParams);
    csvParams.set('format', 'csv');
    const csvUrl = `/admin/reports/complain-report?${csvParams.toString()}`;

    const extraCss = `
      .cr-wrap { width: 100%; padding: 0; }
      .cr-top-bar {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 6px; margin-bottom: 6px;
      }
      .cr-title { font-size: 15px; font-weight: 800; color: #0f2942; margin: 0; display: flex; align-items: center; gap: 6px; }
      .cr-kpi-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .cr-pill {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 3px 9px; border-radius: 99px; font-size: 11px; font-weight: 800;
        background: #fff; border: 1px solid #d4e3f3; box-shadow: 0 2px 6px rgba(15,41,66,0.06);
      }
      .cr-pill.tot { color: #0284c7; border-color: #bae6fd; background: #f0f9ff; }
      .cr-pill.pen { color: #b45309; border-color: #fde68a; background: #fef3c7; }
      .cr-pill.acc { color: #15803d; border-color: #86efac; background: #dcfce7; }
      .cr-pill.rej { color: #be123c; border-color: #fecdd3; background: #ffe4e6; }
      .cr-pill.amt { color: #0f2942; border-color: #cbd5e1; background: #f8fafc; }
      .cr-card {
        background: var(--card-surface);
        border: 1px solid rgba(255,255,255,0.95);
        border-top: 2px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 7px;
      }
      .cr-head {
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        padding: 4px 10px;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
        font-size: 11px; font-weight: 800; color: #0f2942;
      }
      .cr-qd-group { display: flex; gap: 4px; flex-wrap: wrap; }
      .cr-qd-btn {
        border: 1px solid #d4e3f3; background: #fff; color: #334155;
        font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 6px; cursor: pointer;
      }
      .cr-qd-btn:hover { background: #e0f2fe; color: #0284c7; }
      .cr-filter-grid {
        padding: 6px 10px 7px;
        display: grid;
        grid-template-columns: 1fr 1fr 1fr 1.1fr 0.85fr 0.85fr 0.65fr auto;
        gap: 6px;
        align-items: end;
      }
      @media (max-width: 1160px) { .cr-filter-grid { grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); } }
      .cr-lbl { display: block; font-size: 10px; font-weight: 700; color: #51657a; margin-bottom: 2px; white-space: nowrap; }
      .cr-input, .cr-select {
        width: 100%; height: 27px; padding: 2px 7px; font-size: 11px; font-weight: 600;
        color: #0f2942; background: linear-gradient(180deg, #fff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3; border-radius: 7px; outline: none;
      }
      .cr-btn-search {
        height: 27px; padding: 0 12px; border: none; border-radius: 7px;
        background: linear-gradient(145deg, #34d399, #059669); color: #fff;
        font-size: 11px; font-weight: 800; cursor: pointer;
      }
      .cr-btn-reset, .cr-btn-csv {
        height: 27px; padding: 0 10px; border-radius: 7px; font-size: 11px; font-weight: 700;
        display: inline-flex; align-items: center; gap: 4px; text-decoration: none !important;
      }
      .cr-btn-reset { border: 1px solid #d4e3f3; background: #fff; color: #51657a !important; }
      .cr-btn-csv { background: linear-gradient(145deg, #38bdf8, #0284c7); color: #fff !important; font-weight: 800; }
      .cr-table { width: 100%; border-collapse: collapse; margin: 0; }
      .cr-table thead th {
        background: #e9f1fa; color: #51657a; border-bottom: 1px solid #d8e5f3; border-top: none;
        font-size: 9.5px; font-weight: 800; text-transform: uppercase; padding: 6px 7px; white-space: nowrap;
      }
      .cr-table tbody td {
        vertical-align: middle; border-bottom: 1px solid rgba(216,229,243,0.85);
        font-size: 10.5px; padding: 5px 7px; color: #0f2942;
      }
      .cr-table tbody tr:hover { background: rgba(224,242,254,0.35); }
      .btn-xs { padding: 2px 7px; font-size: 10.5px; border-radius: 5px; font-weight: 700; }
    `;

    const bodyHtml = `
      <div class="cr-wrap">
        <div class="cr-top-bar">
          <h4 class="cr-title"><i class="fa fa-exclamation-circle text-danger"></i> User Complaints Report</h4>
          <div class="cr-kpi-pills">
            <span class="cr-pill tot">Total Complaints: ${kpi.total_complaints}</span>
            <span class="cr-pill pen">Pending: ${kpi.pending_complaints}</span>
            <span class="cr-pill acc">Accepted &amp; Refunded: ${kpi.accepted_complaints}</span>
            <span class="cr-pill rej">Rejected / Fake: ${kpi.rejected_complaints}</span>
            <span class="cr-pill amt">Amount: ₹${formatMinorUnits(kpi.total_disputed_minor || 0)}</span>
            <a href="${escapeHtml(csvUrl)}" class="cr-btn-csv"><i class="fa fa-download"></i> Export CSV</a>
          </div>
        </div>

        <div id="topAlert" class="alert alert-success py-1 px-3 font-weight-bold mb-2" style="display:none;font-size:12px;"></div>
        <div id="topError" class="alert alert-danger py-1 px-3 font-weight-bold mb-2" style="display:none;font-size:12px;"></div>

        <section class="cr-card" aria-label="Complaint Filters">
          <div class="cr-head">
            <span><i class="fa fa-filter text-primary mr-1"></i> Filters</span>
            <div class="cr-qd-group">
              <button type="button" class="cr-qd-btn" onclick="setQuickDate('today')">Today</button>
              <button type="button" class="cr-qd-btn" onclick="setQuickDate('yesterday')">Yesterday</button>
              <button type="button" class="cr-qd-btn" onclick="setQuickDate('last7')">Last 7D</button>
              <button type="button" class="cr-qd-btn" onclick="setQuickDate('month')">This Month</button>
            </div>
          </div>
          <form method="GET" action="/admin/reports/complain-report" id="filterForm" class="cr-filter-grid">
            <div>
              <label class="cr-lbl">User (Buyer)</label>
              <input type="text" class="cr-input" name="user" value="${escapeHtml(filterInfo.user)}" placeholder="Username or Name">
            </div>
            <div>
              <label class="cr-lbl">Operator</label>
              <select class="cr-select" name="operatorId">
                <option value="">All Operators</option>
                ${operatorFilterOpts}
              </select>
            </div>
            <div>
              <label class="cr-lbl">Complaint Status</label>
              <select class="cr-select" name="status">
                <option value="all" ${filterInfo.status === 'all' || !filterInfo.status ? 'selected' : ''}>All Status</option>
                <option value="pending" ${filterInfo.status === 'pending' ? 'selected' : ''}>Pending (${kpi.pending_complaints})</option>
                <option value="accepted" ${filterInfo.status === 'accepted' || filterInfo.status === 'refund' || filterInfo.status === 'refunded' ? 'selected' : ''}>Accepted &amp; Refunded (${kpi.accepted_complaints})</option>
                <option value="rejected" ${filterInfo.status === 'rejected' ? 'selected' : ''}>Rejected (${kpi.rejected_complaints})</option>
              </select>
            </div>
            <div>
              <label class="cr-lbl">Keyword Search</label>
              <input type="text" class="cr-input" name="search" value="${escapeHtml(filterInfo.search)}" placeholder="Mobile, Code, Reason, Order ID...">
            </div>
            <div>
              <label class="cr-lbl">From Date</label>
              <input type="date" class="cr-input" id="fromDate" name="fromDate" value="${escapeHtml(filterInfo.fromDate)}">
            </div>
            <div>
              <label class="cr-lbl">To Date</label>
              <input type="date" class="cr-input" id="toDate" name="toDate" value="${escapeHtml(filterInfo.toDate)}">
            </div>
            <div>
              <label class="cr-lbl">Show</label>
              <select class="cr-select" name="limit">
                <option value="25" ${filterInfo.limit === '25' ? 'selected' : ''}>25</option>
                <option value="50" ${filterInfo.limit === '50' ? 'selected' : ''}>50</option>
                <option value="100" ${filterInfo.limit === '100' ? 'selected' : ''}>100</option>
                <option value="200" ${filterInfo.limit === '200' ? 'selected' : ''}>200</option>
                <option value="all" ${filterInfo.limit === '2000' ? 'selected' : ''}>All</option>
              </select>
            </div>
            <div style="display:flex;gap:4px;">
              <button type="submit" class="cr-btn-search">Search</button>
              <a href="/admin/reports/complain-report" class="cr-btn-reset">Reset</a>
            </div>
          </form>
        </section>

        <section class="cr-card" aria-label="Complaints List Table">
          <div class="cr-head">
            <span>Complaints List (${result.rowCount} shown / ${kpi.total_complaints} total)</span>
          </div>
          <div class="table-responsive">
            <table class="table table-hover cr-table mb-0">
              <thead>
                <tr>
                  <th class="text-center" style="width:34px;">#</th>
                  <th>Complaint ID</th>
                  <th>Complainant (User)</th>
                  <th>Recharged Mobile</th>
                  <th class="text-right">Amount</th>
                  <th>Complaint Reason</th>
                  <th class="text-center">Status</th>
                  <th>Complaint Date</th>
                  <th>Resolution</th>
                  <th class="text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || '<tr><td colspan="10" class="text-center py-4 text-muted font-weight-bold">No user complaints found matching the filters.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Complaint Details Modal -->
      <div class="modal fade" id="complaintModal" tabindex="-1" role="dialog" aria-hidden="true">
        <div class="modal-dialog modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header bg-primary text-white py-2">
              <h5 class="modal-title font-weight-bold" id="cModalTitle">Complaint Details</h5>
              <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body p-3">
              <div class="row">
                <div class="col-md-6 mb-2">
                  <div class="card bg-light border-0 p-2 h-100" style="font-size:12px;">
                    <h6 class="font-weight-bold text-dark mb-1"><i class="fa fa-user text-primary mr-1"></i> Complainant User</h6>
                    <div><strong>Name:</strong> <span id="mBuyerName">-</span></div>
                    <div><strong>Username:</strong> <span id="mBuyerUser">-</span></div>
                    <div><strong>Mobile:</strong> <span id="mBuyerMobile">-</span></div>
                    <div><strong>Email:</strong> <span id="mBuyerEmail">-</span></div>
                  </div>
                </div>
                <div class="col-md-6 mb-2">
                  <div class="card bg-light border-0 p-2 h-100" style="font-size:12px;">
                    <h6 class="font-weight-bold text-dark mb-1"><i class="fa fa-bolt text-warning mr-1"></i> Transaction Info</h6>
                    <div><strong>Recharged Number:</strong> <span id="mNumber" class="font-weight-bold text-primary font-monospace">-</span></div>
                    <div><strong>Operator / Circle:</strong> <span id="mOperator">-</span></div>
                    <div><strong>Amount:</strong> <span id="mAmount" class="font-weight-bold text-success font-monospace">-</span></div>
                    <div><strong>Txn / Order ID:</strong> <span id="mOrderId" class="font-monospace small">-</span></div>
                  </div>
                </div>
              </div>
              <div class="card bg-light border-0 p-2 mb-2" style="font-size:12px;">
                <h6 class="font-weight-bold text-danger mb-1"><i class="fa fa-comment mr-1"></i> User's Complaint Reason</h6>
                <div id="mReason" class="font-weight-bold text-dark">-</div>
                <div class="small text-muted mt-1">Submitted on: <span id="mCreatedAt">-</span></div>
              </div>
              <div class="card bg-light border-0 p-2" style="font-size:12px;">
                <h6 class="font-weight-bold text-dark mb-1"><i class="fa fa-check-square-o text-success mr-1"></i> Status &amp; Resolution</h6>
                <div><strong>Status:</strong> <span id="mStatusBadge">-</span></div>
                <div><strong>Resolved Date:</strong> <span id="mResolvedAt">-</span></div>
                <div><strong>Resolved By:</strong> <span id="mResolvedBy">-</span></div>
                <div><strong>Admin Resolution Note:</strong> <span id="mNote">-</span></div>
              </div>
            </div>
            <div class="modal-footer py-2">
              <button type="button" class="btn btn-secondary btn-sm font-weight-bold" data-dismiss="modal">Close</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        function setQuickDate(type) {
          const today = new Date();
          const formatDate = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          const fromEl = document.getElementById('fromDate');
          const toEl = document.getElementById('toDate');
          if (type === 'today') { fromEl.value = formatDate(today); toEl.value = formatDate(today); }
          else if (type === 'yesterday') { const y = new Date(); y.setDate(y.getDate() - 1); fromEl.value = formatDate(y); toEl.value = formatDate(y); }
          else if (type === 'last7') { const d = new Date(); d.setDate(d.getDate() - 6); fromEl.value = formatDate(d); toEl.value = formatDate(today); }
          else if (type === 'month') { const s = new Date(today.getFullYear(), today.getMonth(), 1); fromEl.value = formatDate(s); toEl.value = formatDate(today); }
          document.getElementById('filterForm').submit();
        }

        document.querySelectorAll('.btn-view-complaint').forEach(btn => {
          btn.addEventListener('click', () => {
            try {
              const d = JSON.parse(btn.dataset.json);
              document.getElementById('cModalTitle').textContent = 'Complaint ' + d.complaintCode;
              document.getElementById('mBuyerName').textContent = d.buyerName;
              document.getElementById('mBuyerUser').textContent = d.buyerUsername;
              document.getElementById('mBuyerMobile').textContent = d.buyerMobile;
              document.getElementById('mBuyerEmail').textContent = d.buyerEmail;
              document.getElementById('mNumber').textContent = d.rechargeMobile;
              document.getElementById('mOperator').textContent = d.operatorName + ' (' + d.circleName + ')';
              document.getElementById('mAmount').textContent = '₹' + d.amount;
              document.getElementById('mOrderId').textContent = d.orderId;
              document.getElementById('mReason').textContent = d.reason;
              document.getElementById('mCreatedAt').textContent = d.createdAt;
              document.getElementById('mResolvedAt').textContent = d.resolvedAt;
              document.getElementById('mResolvedBy').textContent = d.resolvedBy;
              document.getElementById('mNote').textContent = d.resolutionNote;
              let badge = '<span class="badge badge-warning text-white font-weight-bold">Pending</span>';
              if (d.status === 'accepted') badge = '<span class="badge badge-success font-weight-bold">Accepted &amp; Refunded</span>';
              if (d.status === 'rejected') badge = '<span class="badge badge-danger font-weight-bold">Rejected</span>';
              document.getElementById('mStatusBadge').innerHTML = badge;
              if (window.$ && $.fn && $.fn.modal) $('#complaintModal').modal('show');
            } catch (e) { alert('Could not parse complaint details.'); }
          });
        });

        const topAlert = document.getElementById('topAlert');
        const topError = document.getElementById('topError');
        document.querySelectorAll('.btn-quick-accept').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!confirm('Accept this complaint and issue full refund of ' + btn.dataset.amount + ' to ' + btn.dataset.user + '?')) return;
            btn.disabled = true; topAlert.style.display = 'none'; topError.style.display = 'none';
            try {
              const res = await fetch('/api/admin/disputes/accept', {
                method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ orderId: btn.dataset.id, note: 'Accepted and refunded by Admin via Complaint Report' })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Failed to accept complaint.');
              topAlert.textContent = '✓ Complaint accepted and refund successfully credited!'; topAlert.style.display = 'block';
              setTimeout(() => window.location.reload(), 1000);
            } catch (err) { topError.textContent = err.message; topError.style.display = 'block'; btn.disabled = false; }
          });
        });

        document.querySelectorAll('.btn-quick-reject').forEach(btn => {
          btn.addEventListener('click', async () => {
            const reason = prompt('Enter rejection note for ' + btn.dataset.user + ':', 'Operator confirmed success / Invalid complaint');
            if (reason === null) return;
            btn.disabled = true; topAlert.style.display = 'none'; topError.style.display = 'none';
            try {
              const res = await fetch('/api/admin/disputes/reject', {
                method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
                body: JSON.stringify({ orderId: btn.dataset.id, note: reason })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Failed to reject complaint.');
              topAlert.textContent = '✓ Complaint rejected.'; topAlert.style.display = 'block';
              setTimeout(() => window.location.reload(), 1000);
            } catch (err) { topError.textContent = err.message; topError.style.display = 'block'; btn.disabled = false; }
          });
        });
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'User Complaints Report - Admin Panel',
      activePath: '/admin/reports/complain-report',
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

  return { sendAdminComplaintReportPage };
};
