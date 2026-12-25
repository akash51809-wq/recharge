'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

/**
 * Masks sensitive credential values (tokens, passwords, pins, API keys) in query strings,
 * form-encoded strings, or JSON blobs before rendering logs in User Panel.
 */
function maskSensitiveText(rawText) {
  let text = String(rawText ?? '');
  if (!text) return '';
  // Mask key=value pairs in query/form strings
  text = text.replace(
    /([?&]|^)(username|user_?id|apimember_?id|api_?token|api_?key|apikey|token|password|api_?password|pwd|pass|pin|secret|auth)=([^&\s]+)/gi,
    '$1$2=****',
  );
  // Mask JSON "key":"value" pairs
  text = text.replace(
    /"(username|user_?id|apimember_?id|api_?token|api_?key|apikey|token|password|api_?password|pwd|pass|pin|secret|auth)"\s*:\s*"[^"]*"/gi,
    '"$1":"****"',
  );
  return text;
}

module.exports = function createUserRechargeLogPage({ db, decryptMobile }) {
  function getTodayIstDate() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  function formatIstTimestamp(value) {
    if (!value) return '-';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '-';
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  }

  function formatTimeGap(startIso, endIso, fallbackMs) {
    let ms = null;
    if (startIso && endIso) {
      const t1 = new Date(startIso).getTime();
      const t2 = new Date(endIso).getTime();
      if (!Number.isNaN(t1) && !Number.isNaN(t2)) {
        ms = Math.max(0, t2 - t1);
      }
    }
    if (ms === null && fallbackMs != null && !Number.isNaN(Number(fallbackMs))) {
      ms = Math.max(0, Number(fallbackMs));
    }
    if (ms === null) return '-';
    if (ms >= 1000) return `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} sec`;
    return `${Math.round(ms)} ms`;
  }

  async function sendUserRechargeLogPage(user, response, searchParams = new URLSearchParams()) {
    const todayIst = getTodayIstDate();
    const limitRaw = parseInt(String(searchParams.get('limit') || '25'), 10);
    const limit = [10, 25, 50, 100, 300].includes(limitRaw) ? limitRaw : 25;

    // Default to current IST date when date param is omitted; allow blank date if explicitly cleared
    const hasDateParam = searchParams.has('date');
    const rawDate = hasDateParam ? String(searchParams.get('date') || '').trim() : todayIst;
    const filters = {
      limit,
      date: rawDate,
      requestType: String(searchParams.get('requestType') || 'all').trim().toLowerCase(),
      status: String(searchParams.get('status') || 'all').trim().toLowerCase(),
      search: String(searchParams.get('search') || '').trim().slice(0, 100),
    };

    const conditions = ['r.user_id = $1'];
    const values = [user.id];
    const add = (value) => { values.push(value); return `$${values.length}`; };

    if (/^\d{4}-\d{2}-\d{2}$/.test(filters.date)) {
      conditions.push(`r.created_at >= (${add(filters.date)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
      conditions.push(`r.created_at < (((${add(filters.date)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }

    if (filters.status !== 'all') {
      if (filters.status === 'success') conditions.push("LOWER(r.status) = 'successful'");
      else if (filters.status === 'pending') conditions.push("LOWER(r.status) IN ('pending','processing','in_process')");
      else if (filters.status === 'failed') conditions.push("LOWER(r.status) = 'failed'");
      else if (filters.status === 'refunded') conditions.push("LOWER(r.status) = 'refunded'");
    }

    if (filters.search) {
      const term = add(`%${filters.search}%`);
      conditions.push(`(
        COALESCE(r.mobile_number, '') ILIKE ${term}
        OR COALESCE(r.idempotency_key, '') ILIKE ${term}
        OR COALESCE(r.provider_reference, '') ILIKE ${term}
        OR r.id::text ILIKE ${term}
        OR r.response_payload::text ILIKE ${term}
      )`);
    }

    const queryValues = [...values, limit];
    const result = await db.query(
      `SELECT r.id, r.mobile_number, r.mobile_ciphertext,
              COALESCE(r.operator_name, op.operator_name, r.operator_code, '-') AS resolved_operator,
              r.operator_code, r.circle_name, r.amount_minor, r.status,
              r.idempotency_key, r.provider_reference, r.response_payload,
              r.created_at, r.updated_at, r.request_received_at, r.response_at, r.duration_ms
       FROM recharge_orders r
       LEFT JOIN operator_definitions op ON op.id = r.operator_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.created_at DESC
       LIMIT $${queryValues.length}`,
      queryValues,
    ).catch(() => ({ rows: [] }));

    const orders = result.rows || [];
    const defaultExpanded = orders.length <= 15;
    let stepRowCounter = 0;

    const traceBlocksHtml = orders.map((row) => {
      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && typeof decryptMobile === 'function') {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
      }

      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
      const inbound = payload.inbound_request || {};
      const attempts = Array.isArray(payload.routing_attempts) ? payload.routing_attempts : [];
      const shortRechargeId = row.id.replace(/-/g, '').slice(0, 8).toUpperCase();
      const clientId = row.idempotency_key || '-';
      const amountFormatted = (Number(row.amount_minor || 0) / 100).toFixed(2);
      const stLower = String(row.status || '').toLowerCase();
      const statusLabel = stLower === 'successful'
        ? 'Success'
        : (stLower === 'pending' || stLower === 'processing' ? 'Pending' : (stLower === 'refunded' ? 'Refunded' : 'Failure'));

      const steps = [];

      // 1) Inbound Request & Final Outgoing Response row
      if (filters.requestType === 'all' || filters.requestType === 'request' || filters.requestType === 'response') {
        const reqTimeIso = inbound.received_at || row.request_received_at || row.created_at;
        const respTimeIso = row.response_at || row.updated_at || row.created_at;
        const inboundUrlRaw = inbound.url || '/webservices/api/recharge';
        const inboundParams = inbound.params
          ? inbound.params
          : { number: mobile, amount: amountFormatted, operator: row.operator_code || '-', ref_id: clientId };
        const reqDataStr = JSON.stringify(inboundParams);
        const respObj = payload.outgoing_response?.payload || {
          status: statusLabel,
          number: mobile,
          amount: amountFormatted,
          operator: row.operator_code || row.resolved_operator || '-',
          ref_id: clientId,
          txn_id: shortRechargeId,
          opt_id: row.provider_reference || '',
          message: payload.message || payload.error || '',
          balance: payload.closing_balance || payload.closingBalance || '',
        };

        steps.push({
          rowId: `rl_step_${++stepRowCounter}`,
          rechargeId: shortRechargeId,
          clientId,
          type: 'Request',
          typeBadgeClass: 'req',
          reqTime: formatIstTimestamp(reqTimeIso),
          respTime: formatIstTimestamp(respTimeIso),
          timeGap: formatTimeGap(reqTimeIso, respTimeIso, row.duration_ms),
          url: maskSensitiveText(inboundUrlRaw),
          requestData: maskSensitiveText(reqDataStr),
          responseData: maskSensitiveText(typeof respObj === 'string' ? respObj : JSON.stringify(respObj)),
          statusBadge: statusLabel,
          metaSummary: `${row.resolved_operator || '-'} • ₹${amountFormatted} • ${mobile || '-'}`,
        });
      }

      // 2) Outbound Supplier Request Attempt(s)
      if (filters.requestType === 'all' || filters.requestType === 'supplier') {
        attempts.forEach((att, aIdx) => {
          const attReqIso = att.timestamp || row.request_received_at || row.created_at;
          const attMs = Number(att.latency_ms);
          const attRespIso = !Number.isNaN(attMs) && attReqIso
            ? new Date(new Date(attReqIso).getTime() + attMs).toISOString()
            : (row.response_at || row.updated_at || attReqIso);
          const attRawResp = typeof att.raw_response === 'string'
            ? att.raw_response
            : JSON.stringify(att.raw_response || { status: att.status || '-', message: att.message || '' });

          steps.push({
            rowId: `rl_step_${++stepRowCounter}`,
            rechargeId: shortRechargeId,
            clientId: '',
            type: attempts.length > 1 ? `SupplierRequest (#${aIdx + 1})` : 'SupplierRequest',
            typeBadgeClass: 'sup',
            reqTime: formatIstTimestamp(attReqIso),
            respTime: formatIstTimestamp(attRespIso),
            timeGap: formatTimeGap(attReqIso, attRespIso, att.latency_ms),
            url: maskSensitiveText(att.target_url || payload.targetUrl || '-'),
            requestData: maskSensitiveText(att.request_data || ''),
            responseData: maskSensitiveText(attRawResp),
            statusBadge: att.status || '-',
            metaSummary: att.seller_api_name || 'Supplier API',
          });
        });
      }

      return steps.map((st) => {
        const expClass = defaultExpanded ? 'is-open' : '';
        const btnClass = defaultExpanded ? 'rl-tog-btn open' : 'rl-tog-btn';
        const icoClass = defaultExpanded ? 'fa fa-minus' : 'fa fa-plus';
        const trDetailStyle = defaultExpanded ? '' : ' style="display:none;"';

        return `
          <tr class="rl-main-row ${expClass}" data-step-row="${escapeHtml(st.rowId)}">
            <td class="rl-id-cell">
              <div class="rl-id-wrap">
                <div>
                  <span class="rl-rid">${escapeHtml(st.rechargeId)}</span>
                  <div class="rl-submeta">${escapeHtml(st.metaSummary)}</div>
                </div>
                <button type="button" class="${btnClass}" data-toggle-detail="${escapeHtml(st.rowId)}" title="Expand / Collapse Request & Response Details" aria-expanded="${defaultExpanded ? 'true' : 'false'}">
                  <i class="${icoClass}"></i>
                </button>
              </div>
            </td>
            <td class="rl-cli-cell">${st.clientId ? `<code>${escapeHtml(st.clientId)}</code>` : '<span class="text-muted">—</span>'}</td>
            <td><span class="rl-type-pill ${st.typeBadgeClass}">${escapeHtml(st.type)}</span></td>
            <td class="rl-time-cell">
              <div><span class="rl-tlbl">REQ:</span> ${escapeHtml(st.reqTime)}</div>
              <div><span class="rl-tlbl">RES:</span> ${escapeHtml(st.respTime)}</div>
            </td>
            <td class="text-center rl-gap-cell">${escapeHtml(st.timeGap)}</td>
          </tr>
          <tr class="rl-detail-row" id="${escapeHtml(st.rowId)}"${trDetailStyle}>
            <td colspan="5" class="rl-detail-td">
              <div class="rl-detail-box">
                <div class="rl-d-title">Request/Response</div>
                <div class="rl-d-line"><strong>URL:</strong><span>${escapeHtml(st.url || '-')}</span></div>
                <div class="rl-d-line"><strong>RequestData:</strong><span>${escapeHtml(st.requestData || '-')}</span></div>
                <div class="rl-d-line resp"><strong>Response:</strong><span>${escapeHtml(st.responseData || '-')}</span></div>
              </div>
            </td>
          </tr>`;
      }).join('');
    }).join('');

    const extraCss = `
      .rl-wrap { width: 100%; padding: 0; }
      .rl-card {
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
        overflow: hidden;
        margin-bottom: 8px;
      }
      .rl-card-head {
        padding: 7px 13px;
        background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
        color: #ffffff;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .rl-card-head h5 { margin: 0; font-size: 13px; font-weight: 800; color: #fff; }
      .rl-filter-body { padding: 8px 12px; }
      .rl-filter-grid {
        display: grid;
        grid-template-columns: 80px 140px 150px 130px minmax(220px, 1.5fr) auto;
        gap: 8px;
        align-items: end;
      }
      @media (max-width: 1080px) {
        .rl-filter-grid { grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); }
      }
      .rl-lbl { display: block; margin: 0 0 2px; font-size: 10.5px; font-weight: 800; color: #51657a; }
      .rl-input, .rl-select {
        width: 100%; height: 29px; padding: 2px 8px; font-size: 11.5px; font-weight: 700;
        color: #0f2942; background: #fff; border: 1px solid #cbd5e1; border-radius: 7px; outline: none;
      }
      .rl-input:focus, .rl-select:focus { border-color: #0284c7; box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.16); }
      .rl-btns { display: flex; align-items: center; gap: 6px; }
      .rl-btn {
        height: 29px; padding: 0 13px; border: none; border-radius: 7px; font-size: 11.5px; font-weight: 800;
        cursor: pointer; display: inline-flex; align-items: center; gap: 5px; text-decoration: none !important;
      }
      .rl-btn-search { background: linear-gradient(145deg, #34d399, #059669); color: #fff !important; }
      .rl-btn-reset { background: #e2e8f0; color: #334155 !important; }
      .rl-btn-exp { background: rgba(255,255,255,0.2); color: #fff !important; border: 1px solid rgba(255,255,255,0.35); height: 24px; font-size: 10.5px; padding: 0 10px; }

      .rl-toolbar {
        padding: 6px 12px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98), rgba(232, 242, 253, 0.92));
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11.5px;
        font-weight: 700;
        color: #475569;
      }
      .rl-table { width: 100%; margin: 0; border-collapse: collapse; }
      .rl-table thead th {
        background: #1e293b;
        color: #f8fafc;
        font-size: 10px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.35px;
        padding: 7px 10px;
        border: none;
        white-space: nowrap;
      }
      .rl-main-row td {
        padding: 7px 10px;
        vertical-align: middle;
        border-top: 1px solid #dbe5f0;
        background: #ffffff;
        font-size: 11.5px;
        color: #0f2942;
      }
      .rl-main-row:hover td { background: #f8fbff; }
      .rl-id-wrap { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .rl-rid { font-weight: 800; color: #0369a1; font-size: 12px; font-family: ui-monospace, monospace; }
      .rl-submeta { font-size: 10px; color: #64748b; font-weight: 600; }
      .rl-tog-btn {
        width: 22px; height: 22px; border-radius: 50%; border: none; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
        background: linear-gradient(145deg, #22c55e, #16a34a); color: #fff; font-size: 10px;
        box-shadow: 0 2px 6px rgba(22, 163, 74, 0.35);
        flex-shrink: 0;
      }
      .rl-tog-btn.open {
        background: linear-gradient(145deg, #ef4444, #dc2626);
        box-shadow: 0 2px 6px rgba(220, 38, 38, 0.35);
      }
      .rl-cli-cell code {
        background: #f1f5f9; color: #0f2942; padding: 2px 6px; border-radius: 5px;
        font-size: 11px; font-weight: 800; font-family: ui-monospace, monospace;
      }
      .rl-type-pill {
        display: inline-block; padding: 2px 9px; border-radius: 99px; font-size: 10.5px; font-weight: 800;
      }
      .rl-type-pill.req { background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; }
      .rl-type-pill.sup { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
      .rl-time-cell { font-size: 11px; font-family: ui-monospace, monospace; color: #334155; white-space: nowrap; }
      .rl-tlbl { font-weight: 800; color: #64748b; font-size: 9.5px; }
      .rl-gap-cell { font-weight: 800; color: #059669; font-size: 11.5px; white-space: nowrap; }

      .rl-detail-td { padding: 0 !important; background: #f8fafc !important; border-bottom: 2px solid #cbd5e1 !important; }
      .rl-detail-box {
        padding: 8px 13px;
        font-size: 11px;
        line-height: 1.45;
        color: #1e293b;
        word-break: break-all;
      }
      .rl-d-title { font-weight: 800; color: #0f2942; margin-bottom: 3px; font-size: 11.5px; }
      .rl-d-line { margin-bottom: 2px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; }
      .rl-d-line strong { color: #0f2942; margin-right: 4px; font-family: "Segoe UI", Arial, sans-serif; }
      .rl-d-line.resp span { color: #0369a1; font-weight: 600; }
    `;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Recharge Log - User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--bg-canvas:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%);--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{background:var(--bg-canvas)!important;color:#0f2942;font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    ${extraCss}
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">
    <main class="main-content">
      <div class="container-fluid px-2 pt-2">
        <div class="rl-wrap">
          <section class="rl-card" aria-label="Recharge Log Filters">
            <form method="GET" action="/reports/recharge-log" id="rlFilterForm" class="rl-filter-body">
              <div class="rl-filter-grid">
                <div>
                  <label class="rl-lbl" for="rlLimit">Show</label>
                  <select id="rlLimit" name="limit" class="rl-select">
                    ${[10, 25, 50, 100, 300].map((n) => `<option value="${n}"${filters.limit === n ? ' selected' : ''}>${n}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label class="rl-lbl" for="rlDate">Date</label>
                  <input id="rlDate" type="date" name="date" class="rl-input" value="${escapeHtml(filters.date)}">
                </div>
                <div>
                  <label class="rl-lbl" for="rlReqType">Request Type</label>
                  <select id="rlReqType" name="requestType" class="rl-select">
                    <option value="all"${filters.requestType === 'all' ? ' selected' : ''}>All Types</option>
                    <option value="request"${filters.requestType === 'request' ? ' selected' : ''}>Request</option>
                    <option value="supplier"${filters.requestType === 'supplier' ? ' selected' : ''}>SupplierRequest</option>
                  </select>
                </div>
                <div>
                  <label class="rl-lbl" for="rlStatus">Status</label>
                  <select id="rlStatus" name="status" class="rl-select">
                    <option value="all"${filters.status === 'all' ? ' selected' : ''}>All Status</option>
                    <option value="success"${filters.status === 'success' ? ' selected' : ''}>Success</option>
                    <option value="pending"${filters.status === 'pending' ? ' selected' : ''}>Pending</option>
                    <option value="failed"${filters.status === 'failed' ? ' selected' : ''}>Failed</option>
                    <option value="refunded"${filters.status === 'refunded' ? ' selected' : ''}>Refunded</option>
                  </select>
                </div>
                <div>
                  <label class="rl-lbl" for="rlSearch">Filter (Mobile No / Client ID / Ref ID / Ope ID)</label>
                  <input id="rlSearch" type="text" name="search" class="rl-input" value="${escapeHtml(filters.search)}" placeholder="Enter Mobile No, Client ID, Ref ID, Ope ID or Recharge ID">
                </div>
                <div class="rl-btns">
                  <button type="submit" class="rl-btn rl-btn-search"><i class="fa fa-search"></i> Search</button>
                  <a href="/reports/recharge-log" class="rl-btn rl-btn-reset">Reset</a>
                </div>
              </div>
            </form>
          </section>

          <section class="rl-card" aria-label="List of Requests">
            <div class="rl-card-head">
              <h5><i class="fa fa-exchange mr-1"></i> List of Requests</h5>
              <div class="d-flex align-items-center" style="gap:8px;">
                <span style="font-size:11px;font-weight:700;color:#e0f2fe;">${orders.length} Recharge(s) &bull; ${stepRowCounter} Log Step(s)</span>
                ${stepRowCounter > 0 ? '<button type="button" id="btnToggleAllLogs" class="rl-btn rl-btn-exp">Expand / Collapse All</button>' : ''}
              </div>
            </div>
            <div class="table-responsive">
              <table class="table rl-table">
                <thead>
                  <tr>
                    <th style="min-width:190px;">RECHARGE ID</th>
                    <th>CLIENT ID</th>
                    <th>TYPE</th>
                    <th>REQ. / RESP. TIME</th>
                    <th class="text-center">TIME GAP</th>
                  </tr>
                </thead>
                <tbody>
                  ${traceBlocksHtml || '<tr><td colspan="5" class="text-center py-4 text-muted font-weight-bold">No recharge logs found for the selected filter.</td></tr>'}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  </div>
</div>
<script src="/auth-client.js"></script>
<script>
  (function () {
    document.querySelectorAll('[data-toggle-detail]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = btn.dataset.toggleDetail;
        var detailRow = document.getElementById(targetId);
        if (!detailRow) return;
        var isHidden = detailRow.style.display === 'none';
        detailRow.style.display = isHidden ? '' : 'none';
        btn.classList.toggle('open', isHidden);
        btn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
        var ico = btn.querySelector('i');
        if (ico) ico.className = isHidden ? 'fa fa-minus' : 'fa fa-plus';
      });
    });

    var toggleAllBtn = document.getElementById('btnToggleAllLogs');
    if (toggleAllBtn) {
      toggleAllBtn.addEventListener('click', function () {
        var btns = Array.prototype.slice.call(document.querySelectorAll('[data-toggle-detail]'));
        var anyCollapsed = btns.some(function (b) { return !b.classList.contains('open'); });
        btns.forEach(function (btn) {
          var detailRow = document.getElementById(btn.dataset.toggleDetail);
          if (!detailRow) return;
          detailRow.style.display = anyCollapsed ? '' : 'none';
          btn.classList.toggle('open', anyCollapsed);
          btn.setAttribute('aria-expanded', anyCollapsed ? 'true' : 'false');
          var ico = btn.querySelector('i');
          if (ico) ico.className = anyCollapsed ? 'fa fa-minus' : 'fa fa-plus';
        });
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
      currentPath: '/reports/recharge-log',
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  return { sendUserRechargeLogPage, getTodayIstDate, maskSensitiveText };
};
