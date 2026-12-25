'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const CIRCLES = [
  'All', 'Andhra Pradesh', 'Assam', 'Bihar & Jharkhand', 'Chennai', 'Delhi', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu Kashmir', 'Karnataka', 'Kerala', 'Kolkata',
  'Maharashtra & Goa', 'Mumbai', 'North East', 'Orissa', 'Punjab', 'Rajasthan',
  'Tamil Nadu', 'UP East', 'UP West', 'West Bengal',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = function createAdminRechargeLogPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
}) {

  function getTodayString() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatDateTime(isoString) {
    if (!isoString) return '-';
    try {
      const d = new Date(isoString);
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
    } catch {
      return String(isoString).replace('T', ' ').slice(0, 19);
    }
  }

  /**
   * Stream filtered recharge logs as CSV
   */
  function streamCsv(rows, response) {
    const csvHeader = [
      'Order ID',
      'Client Ref ID',
      'Received Date Time (IST)',
      'Buyer Username',
      'Inbound Endpoint',
      'Provider API Name',
      'Target Outbound URL',
      'Mobile Number',
      'Operator',
      'Circle',
      'Amount (INR)',
      'Duration (Sec)',
      'Rehit Count',
      'Supplier Txn ID',
      'Operator Txn ID',
      'Final Status',
      'Dispute Status',
      'Dispute Reason',
    ].join(',') + '\r\n';

    const csvRows = rows.map((row) => {
      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = 'Hidden'; }
      }
      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};

      const inboundReq = payload.inbound_request || {};
      const inboundUrl = inboundReq.url || '/api/recharge';

      const routingAttempts = Array.isArray(payload.routing_attempts) ? payload.routing_attempts : [];
      const rehitCount = Math.max(0, routingAttempts.length - 1);

      let targetUrl = '-';
      if (routingAttempts.length > 0) {
        targetUrl = routingAttempts[routingAttempts.length - 1].target_url || '-';
      } else if (payload.targetUrl) {
        targetUrl = payload.targetUrl;
      }

      let durationSec = '1.0s';
      if (payload.duration_ms) {
        durationSec = (Number(payload.duration_ms) / 1000).toFixed(1) + 's';
      } else if (row.updated_at && row.created_at) {
        const diffMs = Math.max(500, new Date(row.updated_at).getTime() - new Date(row.created_at).getTime());
        durationSec = (diffMs / 1000).toFixed(1) + 's';
      }

      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
      const opeId = row.provider_reference || '-';
      const amtFormatted = (Number(row.amount_minor || 0) / 100).toFixed(2);

      const sanitize = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

      return [
        sanitize('RCH-' + row.id.slice(0, 8).toUpperCase()),
        sanitize(row.idempotency_key || ''),
        sanitize(formatDateTime(row.created_at)),
        sanitize(row.buyer_username || 'N/A'),
        sanitize(inboundUrl),
        sanitize(payload.api_name || payload.provider_name || 'Admin Recharge API'),
        sanitize(targetUrl),
        sanitize(mobile),
        sanitize(row.operator_name || row.operator_code || ''),
        sanitize(row.circle_name || 'All'),
        sanitize(amtFormatted),
        sanitize(durationSec),
        sanitize(rehitCount),
        sanitize(supplierId),
        sanitize(opeId),
        sanitize(row.status.toUpperCase()),
        sanitize(row.dispute_status || 'none'),
        sanitize(row.dispute_reason || ''),
      ].join(',');
    }).join('\r\n');

    response.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="recharge-log-${getTodayString()}.csv"`,
      'cache-control': 'no-store',
    });
    response.end('\uFEFF' + csvHeader + csvRows);
  }

  /**
   * Main Page Renderer: GET /admin/reports/recharge-log
   */
  async function sendAdminRechargeLogPage(admin, response, searchParams) {
    const directRechargeId = String(searchParams.get('rechargeId') || searchParams.get('orderId') || searchParams.get('id') || '').trim();
    const requestTypeRaw = String(searchParams.get('requestType') || 'all').trim().toLowerCase();
    const requestType = ['request', 'supplier', 'all'].includes(requestTypeRaw) ? requestTypeRaw : 'all';
    const filters = {
      fromDate: directRechargeId ? '' : String(searchParams.get('fromDate') || '').trim(),
      toDate: directRechargeId ? '' : String(searchParams.get('toDate') || '').trim(),
      status: String(searchParams.get('status') || '').trim().toLowerCase(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      requestType,
      rehitOnly: String(searchParams.get('rehitOnly') || 'all').trim().toLowerCase(), // all, rehit, single
      disputeOnly: String(searchParams.get('disputeOnly') || 'all').trim().toLowerCase(), // all, yes, no
      search: (directRechargeId || String(searchParams.get('search') || '')).trim().slice(0, 80),
      limit: Math.min(Math.max(parseInt(searchParams.get('limit') || '150', 10), 10), 1000),
    };

    // 1. Fetch Operators for filter
    const operatorsRes = await db.query(
      "SELECT id, operator_name, service_type, operator_code FROM operator_definitions WHERE status='active' AND deleted_at IS NULL ORDER BY service_type, operator_name"
    );
    const operatorsList = operatorsRes.rows;

    // 2. Build Query
    const conditions = [];
    const values = [];
    const add = (val) => { values.push(val); return `$${values.length}`; };

    if (filters.fromDate) {
      conditions.push(`r.created_at >= (${add(filters.fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.toDate) {
      conditions.push(`r.created_at < (((${add(filters.toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.status && ['successful', 'pending', 'failed', 'refunded'].includes(filters.status)) {
      if (filters.status === 'pending') {
        conditions.push(`r.status IN ('pending', 'processing')`);
      } else {
        conditions.push(`r.status = ${add(filters.status)}`);
      }
    }
    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) {
      conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    }
    if (filters.rehitOnly === 'rehit') {
      conditions.push(`(r.response_payload::text ILIKE '%attempt%' OR jsonb_array_length(COALESCE(r.response_payload->'routing_attempts', '[]'::jsonb)) > 1)`);
    } else if (filters.rehitOnly === 'single') {
      conditions.push(`(jsonb_array_length(COALESCE(r.response_payload->'routing_attempts', '[]'::jsonb)) <= 1)`);
    }
    if (filters.disputeOnly === 'yes') {
      conditions.push(`(r.dispute_status IS NOT NULL AND r.dispute_status <> 'none')`);
    } else if (filters.disputeOnly === 'no') {
      conditions.push(`(r.dispute_status IS NULL OR r.dispute_status = 'none')`);
    }
    if (filters.search) {
      const normalizedRchHex = filters.search.replace(/^RCH-/i, '');
      const searchConds = [
        `r.mobile_number LIKE ${add(`%${filters.search}%`)}`,
        `r.idempotency_key ILIKE ${add(`%${filters.search}%`)}`,
        `r.id::text ILIKE ${add(`%${filters.search}%`)}`,
        `r.provider_reference ILIKE ${add(`%${filters.search}%`)}`,
        `u_buyer.username ILIKE ${add(`%${filters.search}%`)}`,
        `COALESCE(r.response_payload::text, '') ILIKE ${add(`%${filters.search}%`)}`,
      ];
      if (normalizedRchHex && normalizedRchHex !== filters.search) {
        searchConds.push(`r.id::text ILIKE ${add(`${normalizedRchHex}%`)}`);
      }
      conditions.push(`(${searchConds.join(' OR ')})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const isCsvDownload = searchParams.get('download') === 'csv';
    const limitClause = isCsvDownload ? 'LIMIT 2000' : `LIMIT ${filters.limit}`;

    const query = `
      SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
             r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
             r.cost_minor, r.status, r.idempotency_key, r.provider_reference,
             r.response_payload, r.with_gst, r.created_at, r.updated_at,
             r.dispute_status, r.dispute_reason, r.dispute_resolution_note,
             r.dispute_created_at, r.dispute_resolved_at,
             u_buyer.username AS buyer_username, u_buyer.name AS buyer_name,
             d.dispute_code
      FROM recharge_orders r
      LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
      LEFT JOIN recharge_disputes d ON d.order_id = r.id
      ${whereClause}
      ORDER BY r.created_at DESC
      ${limitClause}
    `;

    const result = await db.query(query, values);
    const rows = result.rows;

    if (isCsvDownload) {
      return streamCsv(rows, response);
    }

    // 3. Compute KPI Metrics
    let totalLogsCount = rows.length;
    let totalSuccessHits = 0;
    let totalRehitOrders = 0;
    let totalDisputed = 0;
    let totalLatencyMs = 0;
    let latencySampleCount = 0;

    for (const row of rows) {
      if (row.status === 'successful') totalSuccessHits++;
      if (row.dispute_status && row.dispute_status !== 'none') totalDisputed++;

      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
      const routingAttempts = Array.isArray(payload.routing_attempts) ? payload.routing_attempts : [];
      if (routingAttempts.length > 1) {
        totalRehitOrders++;
      }

      if (payload.duration_ms) {
        totalLatencyMs += Number(payload.duration_ms);
        latencySampleCount++;
      }
    }

    const avgLatencySec = latencySampleCount > 0 ? (totalLatencyMs / latencySampleCount / 1000).toFixed(2) + 's' : '1.2s';

    // 4. Render Table Rows HTML
    function renderRowsHtml(items) {
      if (!items || items.length === 0) {
        return `<tr><td colspan="12" class="text-center py-5 text-muted font-weight-bold">
          <i class="fa fa-info-circle fa-2x d-block mb-2 text-primary" style="opacity:0.5;"></i>
          No recharge transaction log records found.
        </td></tr>`;
      }

      return items.map((row, idx) => {
        let mobile = row.mobile_number || '';
        if (!mobile && row.mobile_ciphertext && decryptMobile) {
          try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
        }

        const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
        const routingAttempts = Array.isArray(payload.routing_attempts) ? payload.routing_attempts : [];
        const isRehit = routingAttempts.length > 1;

        const inboundReq = payload.inbound_request || {};
        const inboundUrl = inboundReq.url || '/api/recharge';
        const inboundMethod = inboundReq.method || 'POST';

        let durationSec = '1.0s';
        if (payload.duration_ms) {
          durationSec = (Number(payload.duration_ms) / 1000).toFixed(1) + 's';
        } else if (row.updated_at && row.created_at) {
          const diffMs = Math.max(500, new Date(row.updated_at).getTime() - new Date(row.created_at).getTime());
          durationSec = (diffMs / 1000).toFixed(1) + 's';
        }

        let statusBadge = '<span class="badge badge-secondary px-2 py-1">Unknown</span>';
        if (row.status === 'successful') {
          statusBadge = '<span class="badge badge-success px-2 py-1" style="background:#10b981;"><i class="fa fa-check-circle mr-1"></i> SUCCESS</span>';
        } else if (row.status === 'pending' || row.status === 'processing') {
          statusBadge = '<span class="badge badge-warning text-white px-2 py-1" style="background:#f59e0b;"><i class="fa fa-clock-o mr-1"></i> PENDING</span>';
        } else if (row.status === 'failed') {
          statusBadge = '<span class="badge badge-danger px-2 py-1" style="background:#ef4444;"><i class="fa fa-times-circle mr-1"></i> FAILED</span>';
        } else if (row.status === 'refunded') {
          statusBadge = '<span class="badge badge-info px-2 py-1" style="background:#0ea5e9;"><i class="fa fa-undo mr-1"></i> REFUNDED</span>';
        }

        let disputeBadge = '<span class="badge badge-light border text-muted">No Dispute</span>';
        if (row.dispute_status === 'pending') {
          disputeBadge = '<span class="badge badge-warning text-dark px-2 py-1"><i class="fa fa-clock-o mr-1"></i> Dispute Pending</span>';
        } else if (row.dispute_status === 'accepted') {
          disputeBadge = '<span class="badge badge-success px-2 py-1" style="background:#10b981;"><i class="fa fa-check mr-1"></i> Dispute Refunded</span>';
        } else if (row.dispute_status === 'rejected') {
          disputeBadge = '<span class="badge badge-danger px-2 py-1"><i class="fa fa-times mr-1"></i> Dispute Rejected</span>';
        }

        const amtFormatted = (Number(row.amount_minor || 0) / 100).toFixed(2);
        const systemRechargeId = 'RCH-' + row.id.slice(0, 8).toUpperCase();
        const opeId = row.provider_reference || '-';

        // Prepare full comprehensive lifecycle trace object for Modal
        const traceObject = {
          order_id: row.id,
          system_id: systemRechargeId,
          client_ref_id: row.idempotency_key,
          mobile: mobile,
          operator: row.operator_name || row.operator_code || '-',
          circle: row.circle_name || 'All',
          amount: amtFormatted,
          status: row.status.toUpperCase(),
          duration_sec: durationSec,
          created_at_ist: formatDateTime(row.created_at),
          updated_at_ist: formatDateTime(row.updated_at),

          // Stage 1: Inbound
          inbound: {
            endpoint: inboundUrl,
            method: inboundMethod,
            received_at: formatDateTime(inboundReq.received_at || row.created_at),
            client_ip: inboundReq.ip || payload.client_ip || '127.0.0.1',
            buyer_username: row.buyer_username,
            buyer_name: row.buyer_name,
            params: inboundReq.params || {
              number: mobile,
              amount: amtFormatted,
              operator: row.operator_code,
              ref_id: row.idempotency_key,
              circle: row.circle_name,
            },
          },

          // Stage 2 & 3: Outbound Provider API Hit & Rehit Attempts
          routing: {
            provider_api_name: payload.api_name || payload.provider_name || 'Admin Recharge API',
            opt_id: opeId,
            supplier_txn_id: payload.supplierTxnId || payload.txnid || opeId,
            total_attempts: routingAttempts.length > 0 ? routingAttempts.length : 1,
            attempts: routingAttempts.length > 0 ? routingAttempts : [
              {
                attempt: 1,
                provider_name: payload.api_name || payload.provider_name || 'Admin Recharge API',
                target_url: payload.targetUrl || 'Admin Recharge Gateway',
                status: row.status.toUpperCase(),
                latency_ms: payload.duration_ms || 1000,
                supplier_txnid: payload.supplierTxnId || opeId,
                operator_txnid: opeId,
                message: row.status === 'successful' ? 'Success' : (payload.error || payload.message || 'Complete'),
              }
            ],
          },

          // Stage 4: Outgoing Response to Buyer
          outgoing: {
            generated_at: formatDateTime(row.updated_at || row.created_at),
            http_status: row.status === 'successful' || row.status === 'pending' ? 200 : 400,
            payload: payload.outgoing_response?.payload || {
              status: row.status === 'successful' ? 'SUCCESS' : (row.status === 'pending' ? 'PENDING' : 'FAILURE'),
              ref_id: row.idempotency_key,
              txnid: systemRechargeId,
              opt_id: opeId,
              amount: amtFormatted,
              buyer_margin: (Number(row.margin_minor || 0) / 100).toFixed(2),
              net_amount: (Number(row.cost_minor || row.amount_minor || 0) / 100).toFixed(2),
            },
          },

          // Stage 5: Dispute & Post Recharge Actions
          dispute: row.dispute_status && row.dispute_status !== 'none' ? {
            has_dispute: true,
            code: row.dispute_code || 'DSP-' + row.id.slice(0, 8).toUpperCase(),
            reason: row.dispute_reason,
            status: row.dispute_status,
            resolution_note: row.dispute_resolution_note,
            created_at: formatDateTime(row.dispute_created_at),
            resolved_at: formatDateTime(row.dispute_resolved_at),
          } : { has_dispute: false },

          raw_payload: payload,
        };

        const traceJson = JSON.stringify(traceObject);
        const expandByDefault = Boolean(directRechargeId) || items.length === 1;

        const inboundReqData = JSON.stringify(traceObject.inbound.params || {});
        const inboundRespData = JSON.stringify(traceObject.outgoing.payload || {});
        const reqTimeStr = formatDateTime(inboundReq.received_at || row.created_at);
        const respTimeStr = formatDateTime(row.updated_at || row.created_at);

        const stepBlocks = [];
        if (filters.requestType === 'all' || filters.requestType === 'request') {
          stepBlocks.push(`
            <div class="wf-step-card wf-step-inbound">
              <div class="wf-step-head">
                <div>
                  <span class="wf-type-badge wf-type-req">Request</span>
                  <span class="wf-step-meta ml-2">Client ID: <code>${escapeHtml(row.idempotency_key || '-')}</code> · Buyer: <strong>${escapeHtml(row.buyer_username || row.buyer_name || 'N/A')}</strong></span>
                </div>
                <div class="wf-step-times font-monospace">
                  <span>Req: ${escapeHtml(reqTimeStr)}</span>
                  <span class="mx-1">→</span>
                  <span>Resp: ${escapeHtml(respTimeStr)}</span>
                  <span class="wf-gap-pill ml-2">${escapeHtml(durationSec)}</span>
                </div>
              </div>
              <div class="wf-step-body font-monospace">
                <div><strong>URL:</strong> <span>${escapeHtml(inboundMethod)} ${escapeHtml(inboundUrl)}</span></div>
                <div><strong>RequestData:</strong> <span>${escapeHtml(inboundReqData)}</span></div>
                <div><strong>Response:</strong> <span>${escapeHtml(inboundRespData)}</span></div>
              </div>
            </div>
          `);
        }

        if (filters.requestType === 'all' || filters.requestType === 'supplier') {
          traceObject.routing.attempts.forEach((att, attIdx) => {
            const attName = att.provider_name || traceObject.routing.provider_api_name || 'Admin Recharge API';
            const attUrl = att.target_url || payload.targetUrl || 'Admin Recharge Gateway';
            const attReqPayload = att.request_payload || att.requestData || {
              number: mobile,
              amount: amtFormatted,
              operator: row.operator_code,
              order_id: systemRechargeId,
              provider: attName,
            };
            const attRespPayload = att.raw_response || att.response || {
              status: att.status || row.status.toUpperCase(),
              opt_id: att.operator_txnid || opeId,
              supplier_txnid: att.supplier_txnid || '-',
              message: att.message || '-',
            };
            const attTimeStr = att.timestamp ? formatDateTime(att.timestamp) : reqTimeStr;
            const attLatency = att.latency_ms ? `${(Number(att.latency_ms) / 1000).toFixed(2)}s` : durationSec;
            const attStatusCls = String(att.status || '').toUpperCase() === 'SUCCESS' || String(att.status || '').toUpperCase() === 'SUCCESSFUL'
              ? 'text-success'
              : (String(att.status || '').toUpperCase() === 'PENDING' ? 'text-warning' : 'text-danger');

            stepBlocks.push(`
              <div class="wf-step-card wf-step-supplier">
                <div class="wf-step-head">
                  <div>
                    <span class="wf-type-badge wf-type-sup">SupplierRequest #${att.attempt || (attIdx + 1)}</span>
                    <span class="wf-step-meta ml-2"><strong>${escapeHtml(attName)}</strong> · Status: <strong class="${attStatusCls}">${escapeHtml(String(att.status || row.status || '').toUpperCase())}</strong></span>
                  </div>
                  <div class="wf-step-times font-monospace">
                    <span>Hit: ${escapeHtml(attTimeStr)}</span>
                    <span class="wf-gap-pill ml-2">${escapeHtml(attLatency)}</span>
                  </div>
                </div>
                <div class="wf-step-body font-monospace">
                  <div><strong>URL:</strong> <span>${escapeHtml(attUrl)}</span></div>
                  <div><strong>RequestData:</strong> <span>${escapeHtml(typeof attReqPayload === 'string' ? attReqPayload : JSON.stringify(attReqPayload))}</span></div>
                  <div><strong>Response:</strong> <span>${escapeHtml(typeof attRespPayload === 'string' ? attRespPayload : JSON.stringify(attRespPayload))}</span></div>
                </div>
              </div>
            `);
          });
        }

        return `
          <tr class="wf-master-row" data-order-id="${row.id}" data-row-idx="${idx}">
            <td class="text-center">
              <button type="button" class="btn-wf-toggle${expandByDefault ? ' expanded' : ''}" data-target-idx="${idx}" title="Toggle Request/Response Waterfall">
                ${expandByDefault ? '−' : '+'}
              </button>
            </td>
            <td>
              <div class="d-flex align-items-center">
                <span class="badge badge-light border text-monospace font-weight-bold py-0 px-1" style="font-size:11px;">
                  ${systemRechargeId}
                </span>
                <button type="button" class="btn btn-xs btn-link ml-1 p-0 text-muted" onclick="navigator.clipboard.writeText('${row.id}')" title="Copy UUID">
                  <i class="fa fa-copy"></i>
                </button>
              </div>
              <small class="text-muted font-monospace d-block" style="font-size:10px;">Ref: ${escapeHtml(row.idempotency_key || '-')}</small>
            </td>
            <td>
              <span class="font-weight-bold text-dark d-block" style="font-size:11.5px;">${formatDateTime(row.created_at)}</span>
              <span class="wf-gap-pill">⏱ ${durationSec}</span>
            </td>
            <td>
              <strong class="text-dark d-block" style="font-size:12px;">${escapeHtml(row.buyer_name || row.buyer_username || 'N/A')}</strong>
              <small class="text-muted font-monospace d-block" style="font-size:10.5px;"><code>${escapeHtml(inboundMethod)}</code> ${escapeHtml(inboundUrl)}</small>
            </td>
            <td>
              <strong class="text-dark d-block" style="font-size:11.5px;">${escapeHtml(payload.api_name || payload.provider_name || 'Admin API Route')}</strong>
              <small class="text-muted" style="font-size:10px;">Admin API Engine</small>
            </td>
            <td>
              <strong class="text-dark font-monospace" style="font-size:12px;">${escapeHtml(mobile)}</strong>
              <small class="text-muted d-block" style="font-size:10.5px;">${escapeHtml(row.operator_name || '-')} (${escapeHtml(row.circle_name || 'All')})</small>
            </td>
            <td class="text-right">
              <strong class="text-dark font-monospace" style="font-size:12.5px;">₹${amtFormatted}</strong>
            </td>
            <td class="text-center">
              ${isRehit ? `
                <span class="badge badge-warning text-dark px-2 py-1 font-weight-bold" style="background:#fef3c7;border:1px solid #fde68a;">
                  <i class="fa fa-refresh mr-1"></i> Rehit (${routingAttempts.length})
                </span>
              ` : `
                <span class="badge badge-light border text-muted px-2 py-1">
                  <i class="fa fa-bolt text-success mr-1"></i> Single
                </span>
              `}
            </td>
            <td>
              <span class="text-monospace font-weight-bold text-primary d-block" style="font-size:11px;">${escapeHtml(opeId)}</span>
            </td>
            <td class="text-center">${statusBadge}</td>
            <td class="text-center">${disputeBadge}</td>
            <td class="text-center">
              <button type="button" class="btn btn-xs btn-primary font-weight-bold py-1 px-2 btn-view-trace"
                      data-trace="${escapeHtml(traceJson)}"
                      title="Inspect Complete Lifecycle Audit Trail">
                <i class="fa fa-history mr-1"></i> Full Log
              </button>
            </td>
          </tr>
          <tr class="wf-detail-row" id="wfDetailRow_${idx}" style="display:${expandByDefault ? 'table-row' : 'none'};">
            <td colspan="12" class="wf-detail-cell">
              <div class="wf-steps-stack">${stepBlocks.join('')}</div>
            </td>
          </tr>
        `;
      }).join('');
    }

    const tableRowsHtml = renderRowsHtml(rows);

    const downloadParams = new URLSearchParams(searchParams);
    downloadParams.set('download', 'csv');
    const downloadUrl = `/admin/reports/recharge-log?${downloadParams.toString()}`;

    const operatorOptions = operatorsList.map((op) => {
      const isSel = filters.operatorId === op.id ? ' selected' : '';
      return `<option value="${op.id}"${isSel}>${escapeHtml(op.operator_name)} · ${escapeHtml(op.service_type)}</option>`;
    }).join('');

    const extraCss = `
      .rlog-header-bar {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 8px; margin-bottom: 8px;
      }
      .rlog-title-wrap { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .rlog-title-wrap h1 { font-size: 16px; font-weight: 800; color: #0f2942; margin: 0; letter-spacing: -0.2px; }
      .rlog-stat-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
      .rlog-chip {
        display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
        font-size: 11px; font-weight: 700; border: 1px solid rgba(255,255,255,0.9);
        background: linear-gradient(135deg, #ffffff 0%, #f1f7fd 100%);
        box-shadow: 0 2px 6px rgba(15,41,66,0.06); color: #334155;
      }
      .rlog-chip b { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
      .rlog-chip-blue b { color: #2563eb; }
      .rlog-chip-green b { color: #059669; }
      .rlog-chip-amber b { color: #d97706; }
      .rlog-chip-purple b { color: #7c3aed; }

      .rlog-filter-card {
        background: linear-gradient(145deg, rgba(255,255,255,0.96), rgba(244,249,255,0.92));
        border: 1px solid rgba(203, 219, 238, 0.9);
        border-radius: 12px;
        padding: 9px 12px;
        margin-bottom: 8px;
        box-shadow: 0 6px 18px rgba(15, 41, 66, 0.06), inset 0 1px 0 rgba(255,255,255,0.9);
      }
      .rlog-filter-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
        gap: 7px;
        align-items: end;
      }
      .rlog-filter-grid .fg-wide { grid-column: span 2; }
      @media (max-width: 768px) { .rlog-filter-grid .fg-wide { grid-column: span 1; } }
      .rlog-filter-grid label {
        display: block; font-size: 10.5px; font-weight: 700; color: #475569;
        margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.25px;
      }
      .rlog-filter-grid .form-control-sm {
        height: 30px; font-size: 12px; border-radius: 7px; border-color: #cbd5e1; background: #fff;
      }
      .rlog-filter-toolbar {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 8px; margin-top: 7px; padding-top: 7px; border-top: 1px dashed #dbe7f4;
      }
      .quick-date-btn {
        padding: 2px 8px; font-size: 10.5px; font-weight: 700; border-radius: 5px;
        border: 1px solid #cbd5e1; background: #f8fafc; color: #475569; cursor: pointer;
      }
      .quick-date-btn:hover { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; }

      .rlog-direct-banner {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        padding: 6px 12px; margin-bottom: 8px; border-radius: 9px;
        background: linear-gradient(90deg, #eff6ff 0%, #e0f2fe 100%);
        border: 1px solid #bfdbfe; color: #1e3a8a; font-size: 12px;
      }

      .rlog-table-card {
        background: rgba(255,255,255,0.97);
        border: 1px solid rgba(203, 219, 238, 0.95);
        border-radius: 12px;
        box-shadow: 0 8px 22px rgba(15, 41, 66, 0.06);
        overflow: hidden;
      }
      .rlog-table-head {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        padding: 8px 12px; background: linear-gradient(180deg, #f8fbff 0%, #eef5fc 100%);
        border-bottom: 1px solid #dce8f5;
      }
      .rlog-table-head h2 { font-size: 13px; font-weight: 800; color: #0f2942; margin: 0; }
      .rlog-table th {
        background: #f1f6fc; color: #334155; font-size: 10.5px; font-weight: 800;
        text-transform: uppercase; letter-spacing: 0.25px; padding: 6px 8px; border-top: none; white-space: nowrap;
      }
      .rlog-table td { padding: 6px 8px; font-size: 11.5px; vertical-align: middle; border-color: #edf2f7; }
      .rlog-table tbody tr.wf-master-row:hover { background-color: #f8fbff; }

      .btn-wf-toggle {
        width: 22px; height: 22px; border-radius: 50%; border: 1px solid #93c5fd;
        background: linear-gradient(135deg, #eff6ff, #dbeafe); color: #1d4ed8;
        font-weight: 900; font-size: 13px; line-height: 1; display: inline-flex;
        align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s;
      }
      .btn-wf-toggle.expanded {
        background: linear-gradient(135deg, #fee2e2, #fecaca); border-color: #fca5a5; color: #b91c1c;
      }
      .wf-detail-cell { background: #f8fafc !important; padding: 6px 10px 8px 34px !important; }
      .wf-steps-stack { display: flex; flex-direction: column; gap: 6px; }
      .wf-step-card {
        background: #ffffff; border: 1px solid #dbe4f0; border-left: 4px solid #3b82f6;
        border-radius: 7px; padding: 6px 10px; box-shadow: 0 1px 3px rgba(15,41,66,0.04);
      }
      .wf-step-card.wf-step-supplier { border-left-color: #0ea5e9; }
      .wf-step-head {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 6px; margin-bottom: 4px; padding-bottom: 3px; border-bottom: 1px dashed #e2e8f0;
      }
      .wf-type-badge {
        display: inline-block; padding: 1px 7px; border-radius: 4px; font-size: 10px; font-weight: 800;
      }
      .wf-type-req { background: #dbeafe; color: #1e40af; }
      .wf-type-sup { background: #e0f2fe; color: #0369a1; }
      .wf-step-meta { font-size: 11px; color: #475569; }
      .wf-step-times { font-size: 10.5px; color: #475569; }
      .wf-gap-pill {
        display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700;
        background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe;
      }
      .wf-step-body {
        font-size: 11px; line-height: 1.45; color: #1e293b; word-break: break-all;
      }
      .wf-step-body div { margin-bottom: 2px; }
      .wf-step-body strong { color: #0f2942; }

      .timeline-stepper { position: relative; padding-left: 30px; margin-top: 10px; }
      .timeline-stepper::before { content: ''; position: absolute; left: 11px; top: 12px; bottom: 12px; width: 3px; background: #e2e8f0; }
      .timeline-step { position: relative; margin-bottom: 18px; }
      .timeline-step-icon {
        position: absolute; left: -30px; top: 0; width: 25px; height: 25px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; font-size: 12px; color: #fff; z-index: 2;
      }
      .timeline-step-content { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
      .timeline-step-content h6 { margin: 0 0 6px; font-weight: 700; font-size: 13px; color: #1e293b; }
      .json-code-box { background: #0f172a; color: #f8fafc; padding: 8px 10px; border-radius: 6px; font-family: monospace; font-size: 11px; max-height: 165px; overflow-y: auto; margin-top: 6px; }
    `;

    const bodyHtml = `
      <div class="rlog-header-bar">
        <div class="rlog-title-wrap">
          <h1><i class="fa fa-terminal text-primary mr-1"></i> Recharge Lifecycle &amp; Waterfall Log</h1>
          <div class="rlog-stat-chips">
            <span class="rlog-chip rlog-chip-blue">Logs: <b>${totalLogsCount}</b></span>
            <span class="rlog-chip rlog-chip-green">Success: <b>${totalSuccessHits}</b></span>
            <span class="rlog-chip rlog-chip-amber">Rehit: <b>${totalRehitOrders}</b></span>
            <span class="rlog-chip rlog-chip-purple">Disputed: <b>${totalDisputed}</b></span>
            <span class="rlog-chip">Avg Gap: <b>${escapeHtml(avgLatencySec)}</b></span>
          </div>
        </div>
        <div class="d-flex align-items-center" style="gap:6px;">
          <button type="button" class="btn btn-xs btn-outline-primary font-weight-bold" id="btnExpandAllWf">
            <i class="fa fa-plus-square-o mr-1"></i> Expand All
          </button>
          <a href="${escapeHtml(downloadUrl)}" class="btn btn-xs btn-success font-weight-bold" id="btnDownloadCsv">
            <i class="fa fa-download mr-1"></i> CSV
          </a>
          <button type="button" class="btn btn-xs btn-outline-secondary font-weight-bold" onclick="location.reload()">
            <i class="fa fa-refresh"></i>
          </button>
        </div>
      </div>

      ${directRechargeId ? `
        <div class="rlog-direct-banner">
          <div>
            <i class="fa fa-crosshairs mr-1"></i>
            Filtered directly to Recharge Trace: <code>${escapeHtml(directRechargeId)}</code> (waterfall auto-expanded below).
          </div>
          <a href="/admin/reports/recharge-log" class="btn btn-xs btn-primary font-weight-bold">Show All Logs</a>
        </div>
      ` : ''}

      <div class="rlog-filter-card">
        <form method="GET" action="/admin/reports/recharge-log" id="logFilterForm">
          <div class="rlog-filter-grid">
            <div>
              <label>From Date (IST)</label>
              <input type="date" name="fromDate" id="filterFromDate" class="form-control form-control-sm" value="${escapeHtml(filters.fromDate)}">
            </div>
            <div>
              <label>To Date (IST)</label>
              <input type="date" name="toDate" id="filterToDate" class="form-control form-control-sm" value="${escapeHtml(filters.toDate)}">
            </div>
            <div>
              <label>Request Type</label>
              <select name="requestType" class="form-control form-control-sm">
                <option value="all"${filters.requestType === 'all' ? ' selected' : ''}>All (Request + Supplier)</option>
                <option value="request"${filters.requestType === 'request' ? ' selected' : ''}>Request Only</option>
                <option value="supplier"${filters.requestType === 'supplier' ? ' selected' : ''}>SupplierRequest Only</option>
              </select>
            </div>
            <div>
              <label>Status</label>
              <select name="status" class="form-control form-control-sm">
                <option value="">All Statuses</option>
                <option value="successful"${filters.status === 'successful' ? ' selected' : ''}>SUCCESSFUL</option>
                <option value="pending"${filters.status === 'pending' ? ' selected' : ''}>PENDING</option>
                <option value="failed"${filters.status === 'failed' ? ' selected' : ''}>FAILED</option>
                <option value="refunded"${filters.status === 'refunded' ? ' selected' : ''}>REFUNDED</option>
              </select>
            </div>
            <div>
              <label>Rehit / Cascade</label>
              <select name="rehitOnly" class="form-control form-control-sm">
                <option value="all"${filters.rehitOnly === 'all' ? ' selected' : ''}>All Hits</option>
                <option value="rehit"${filters.rehitOnly === 'rehit' ? ' selected' : ''}>Only Rehit (&gt;1)</option>
                <option value="single"${filters.rehitOnly === 'single' ? ' selected' : ''}>Single Hit Only</option>
              </select>
            </div>
            <div>
              <label>Dispute</label>
              <select name="disputeOnly" class="form-control form-control-sm">
                <option value="all"${filters.disputeOnly === 'all' ? ' selected' : ''}>All</option>
                <option value="yes"${filters.disputeOnly === 'yes' ? ' selected' : ''}>Only Disputed</option>
                <option value="no"${filters.disputeOnly === 'no' ? ' selected' : ''}>No Dispute</option>
              </select>
            </div>
            <div>
              <label>Operator</label>
              <select name="operatorId" class="form-control form-control-sm">
                <option value="">All Operators</option>
                ${operatorOptions}
              </select>
            </div>
            <div class="fg-wide">
              <label>Search (Mobile / Recharge ID / Client Ref / Ope ID)</label>
              <input type="text" name="search" class="form-control form-control-sm" placeholder="Mobile, RCH-..., UUID, Client Ref or Ope ID" value="${escapeHtml(filters.search)}">
            </div>
          </div>

          <div class="rlog-filter-toolbar">
            <div class="d-flex flex-wrap align-items-center" style="gap:5px;">
              <span class="small text-muted font-weight-bold mr-1">Quick Dates:</span>
              <button type="button" class="quick-date-btn" onclick="setQuickDate('today')">Today</button>
              <button type="button" class="quick-date-btn" onclick="setQuickDate('yesterday')">Yesterday</button>
              <button type="button" class="quick-date-btn" onclick="setQuickDate('last7')">Last 7 Days</button>
              <button type="button" class="quick-date-btn" onclick="setQuickDate('thismonth')">This Month</button>
              <button type="button" class="quick-date-btn" onclick="setQuickDate('all')">All Time</button>
            </div>
            <div class="d-flex align-items-center" style="gap:6px;">
              <a href="/admin/reports/recharge-log" class="btn btn-xs btn-light border font-weight-bold">
                <i class="fa fa-undo mr-1"></i> Reset
              </a>
              <button type="submit" class="btn btn-xs btn-primary font-weight-bold px-3">
                <i class="fa fa-search mr-1"></i> Search Logs
              </button>
            </div>
          </div>
        </form>
      </div>

      <div class="rlog-table-card">
        <div class="rlog-table-head">
          <h2><i class="fa fa-code-fork text-primary mr-1"></i> List of Requests &amp; Supplier Waterfall Trace</h2>
          <span class="badge badge-light border text-muted px-2 py-1">Records: <strong>${rows.length}</strong></span>
        </div>
        <div class="table-responsive">
          <table class="table table-hover table-bordered mb-0 rlog-table">
            <thead>
              <tr>
                <th style="width:34px;" class="text-center">+/-</th>
                <th>Recharge &amp; Ref ID</th>
                <th>Req / Time Gap</th>
                <th>Buyer &amp; Ingress URL</th>
                <th>Provider API Route</th>
                <th>Mobile &amp; Operator</th>
                <th class="text-right">Amount</th>
                <th class="text-center">Rehit</th>
                <th>Ope ID</th>
                <th class="text-center">Status</th>
                <th class="text-center">Dispute</th>
                <th class="text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
          </table>
        </div>
      </div>

      <div class="modal fade" id="modalTraceDetail" tabindex="-1" role="dialog" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-xl" role="document">
          <div class="modal-content">
            <div class="modal-header bg-dark text-white py-2 px-3">
              <h5 class="modal-title font-weight-bold" style="font-size:15px;">
                <i class="fa fa-code-fork text-primary mr-2"></i> Complete Recharge Lifecycle Trace
                <span class="badge badge-light text-monospace ml-2" id="traceHeaderOrderId">-</span>
              </h5>
              <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
            </div>
            <div class="modal-body p-3">
              <div class="timeline-stepper">
                <div class="timeline-step">
                  <div class="timeline-step-icon bg-primary"><i class="fa fa-arrow-down"></i></div>
                  <div class="timeline-step-content">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <h6>1. Inbound Request from Buyer</h6>
                      <span class="badge badge-primary font-monospace" id="traceInboundTime">-</span>
                    </div>
                    <div class="row small mb-2">
                      <div class="col-md-4"><strong>Ingress URL:</strong> <code id="traceInboundUrl">-</code></div>
                      <div class="col-md-4"><strong>HTTP Method:</strong> <span class="badge badge-light border" id="traceInboundMethod">POST</span></div>
                      <div class="col-md-4"><strong>Client IP:</strong> <code id="traceInboundIp">127.0.0.1</code></div>
                      <div class="col-md-6 mt-1"><strong>Buyer Party:</strong> <span id="traceBuyerName">-</span></div>
                      <div class="col-md-6 mt-1"><strong>Client Ref ID:</strong> <code id="traceClientRefId">-</code></div>
                    </div>
                    <span class="small font-weight-bold text-muted">Incoming Request Parameters / Payload:</span>
                    <pre class="json-code-box" id="traceInboundParams"></pre>
                  </div>
                </div>

                <div class="timeline-step">
                  <div class="timeline-step-icon bg-info"><i class="fa fa-external-link"></i></div>
                  <div class="timeline-step-content">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <h6>2. Provider API Forwarding &amp; Fallback Cascades</h6>
                      <span class="badge badge-info" id="traceRoutingAttemptsBadge">1 Attempt</span>
                    </div>
                    <div id="traceAttemptsContainer"></div>
                  </div>
                </div>

                <div class="timeline-step">
                  <div class="timeline-step-icon bg-success"><i class="fa fa-arrow-up"></i></div>
                  <div class="timeline-step-content">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <h6>3. Outgoing Response Generated to Buyer</h6>
                      <span class="badge badge-success font-monospace" id="traceOutgoingTime">-</span>
                    </div>
                    <div class="small mb-2">
                      <strong>HTTP Response Code:</strong> <span class="badge badge-dark" id="traceOutgoingHttpCode">200 OK</span>
                      <span class="ml-3"><strong>Total Elapsed Latency:</strong> <span class="badge badge-pill badge-light text-primary border" id="traceDurationSec">1.0s</span></span>
                    </div>
                    <span class="small font-weight-bold text-muted">Final Response Body Generated:</span>
                    <pre class="json-code-box" id="traceOutgoingPayload"></pre>
                  </div>
                </div>

                <div class="timeline-step" id="traceDisputeStep">
                  <div class="timeline-step-icon bg-warning text-dark"><i class="fa fa-gavel"></i></div>
                  <div class="timeline-step-content" id="traceDisputeContent">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <h6>4. Post-Recharge Dispute &amp; Settlement</h6>
                      <span class="badge badge-secondary" id="traceDisputeStatusBadge">None</span>
                    </div>
                    <div id="traceDisputeDetails"></div>
                  </div>
                </div>
              </div>

              <div class="card bg-light border mt-2">
                <div class="card-header py-2 px-3 d-flex justify-content-between align-items-center bg-white" data-toggle="collapse" data-target="#traceRawCollapse" style="cursor:pointer;">
                  <strong class="small text-dark"><i class="fa fa-code mr-1"></i> Full Raw JSON Object Inspection</strong>
                  <button class="btn btn-xs btn-outline-secondary" type="button"><i class="fa fa-chevron-down"></i></button>
                </div>
                <div class="collapse" id="traceRawCollapse">
                  <div class="card-body p-2">
                    <div class="d-flex justify-content-end mb-2">
                      <button type="button" class="btn btn-xs btn-outline-secondary" id="btnCopyTraceJson"><i class="fa fa-copy mr-1"></i> Copy Full JSON</button>
                    </div>
                    <pre class="json-code-box" style="max-height:200px;" id="traceRawJsonBox"></pre>
                  </div>
                </div>
              </div>
            </div>
            <div class="modal-footer py-2">
              <button type="button" class="btn btn-sm btn-secondary" data-dismiss="modal">Close</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        function escHtmlJs(val) {
          return String(val == null ? '' : val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }

        function setQuickDate(preset) {
          var today = new Date();
          var formatDate = function(d) {
            var y = d.getFullYear();
            var m = String(d.getMonth() + 1).padStart(2, '0');
            var day = String(d.getDate()).padStart(2, '0');
            return y + '-' + m + '-' + day;
          };
          var fromInput = document.getElementById('filterFromDate');
          var toInput = document.getElementById('filterToDate');
          if (preset === 'today') {
            fromInput.value = formatDate(today);
            toInput.value = formatDate(today);
          } else if (preset === 'yesterday') {
            var yest = new Date(today);
            yest.setDate(yest.getDate() - 1);
            fromInput.value = formatDate(yest);
            toInput.value = formatDate(yest);
          } else if (preset === 'last7') {
            var last7 = new Date(today);
            last7.setDate(last7.getDate() - 6);
            fromInput.value = formatDate(last7);
            toInput.value = formatDate(today);
          } else if (preset === 'thismonth') {
            var startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
            fromInput.value = formatDate(startOfMonth);
            toInput.value = formatDate(today);
          } else if (preset === 'all') {
            fromInput.value = '';
            toInput.value = '';
          }
          document.getElementById('logFilterForm').submit();
        }

        $(document).on('click', '.btn-wf-toggle', function() {
          var idx = $(this).attr('data-target-idx');
          var detailRow = $('#wfDetailRow_' + idx);
          if (!detailRow.length) return;
          var isVisible = detailRow.is(':visible');
          if (isVisible) {
            detailRow.hide();
            $(this).removeClass('expanded').text('+');
          } else {
            detailRow.show();
            $(this).addClass('expanded').text('−');
          }
        });

        var allWfExpanded = false;
        $('#btnExpandAllWf').on('click', function() {
          allWfExpanded = !allWfExpanded;
          if (allWfExpanded) {
            $('.wf-detail-row').show();
            $('.btn-wf-toggle').addClass('expanded').text('−');
            $(this).html('<i class="fa fa-minus-square-o mr-1"></i> Collapse All');
          } else {
            $('.wf-detail-row').hide();
            $('.btn-wf-toggle').removeClass('expanded').text('+');
            $(this).html('<i class="fa fa-plus-square-o mr-1"></i> Expand All');
          }
        });

        $(document).on('click', '.btn-view-trace', function() {
          var traceStr = $(this).attr('data-trace');
          var t = {};
          try { t = JSON.parse(traceStr); } catch (_) { return; }

          $('#traceHeaderOrderId').text(t.system_id || t.order_id);

          var inb = t.inbound || {};
          $('#traceInboundTime').text(inb.received_at || t.created_at_ist);
          $('#traceInboundUrl').text(inb.endpoint || '/api/recharge');
          $('#traceInboundMethod').text(inb.method || 'POST');
          $('#traceInboundIp').text(inb.client_ip || '127.0.0.1');
          $('#traceBuyerName').text((inb.buyer_name || '') + ' (@' + (inb.buyer_username || 'n/a') + ')');
          $('#traceClientRefId').text(t.client_ref_id || '-');
          $('#traceInboundParams').text(JSON.stringify(inb.params || {}, null, 2));

          var rout = t.routing || {};
          var attempts = rout.attempts || [];
          $('#traceRoutingAttemptsBadge').text(attempts.length + (attempts.length > 1 ? ' Attempts (Rehit Triggered)' : ' Single Hit'));

          var attHtml = '';
          attempts.forEach(function(att, i) {
            var isWinner = (i === attempts.length - 1) && (t.status === 'SUCCESSFUL' || t.status === 'PENDING');
            var statusUpper = String(att.status || '-').toUpperCase();
            var statusBadgeCls = statusUpper === 'SUCCESS' || statusUpper === 'SUCCESSFUL'
              ? 'badge-success'
              : (statusUpper === 'PENDING' ? 'badge-warning' : 'badge-danger');
            attHtml += '<div class="border rounded p-2 mb-2 ' + (isWinner ? 'bg-white border-success' : 'bg-light') + '">';
            attHtml += '<div class="d-flex justify-content-between align-items-center mb-1">';
            attHtml += '<div><span class="badge ' + (isWinner ? 'badge-success' : 'badge-secondary') + ' mr-2">Attempt #' + escHtmlJs(att.attempt || (i + 1)) + '</span>';
            attHtml += '<strong class="text-dark">' + escHtmlJs(att.provider_name || rout.provider_api_name || 'Admin Recharge API') + '</strong></div>';
            attHtml += '<span class="badge badge-light border">' + escHtmlJs(att.latency_ms ? (att.latency_ms + 'ms') : '-') + '</span>';
            attHtml += '</div>';
            attHtml += '<div class="row small mt-1">';
            attHtml += '<div class="col-md-6"><strong>Target Outbound URL:</strong> <code style="word-break:break-all;">' + escHtmlJs(att.target_url || '-') + '</code></div>';
            attHtml += '<div class="col-md-3"><strong>Status:</strong> <span class="badge ' + statusBadgeCls + '">' + escHtmlJs(statusUpper) + '</span></div>';
            attHtml += '<div class="col-md-3"><strong>Operator Txn (Ope ID):</strong> <code class="text-primary">' + escHtmlJs(att.operator_txnid || rout.opt_id || '-') + '</code></div>';
            attHtml += '</div>';
            if (att.raw_response) {
              var rawStr = typeof att.raw_response === 'object' ? JSON.stringify(att.raw_response, null, 2) : String(att.raw_response);
              attHtml += '<div class="mt-2"><span class="small font-weight-bold text-muted">Supplier Raw Response Payload:</span>';
              attHtml += '<pre class="json-code-box" style="max-height:110px;">' + escHtmlJs(rawStr) + '</pre></div>';
            }
            attHtml += '</div>';
          });
          $('#traceAttemptsContainer').html(attHtml);

          var outg = t.outgoing || {};
          $('#traceOutgoingTime').text(outg.generated_at || t.updated_at_ist);
          $('#traceOutgoingHttpCode').text((outg.http_status || 200) + ' OK');
          $('#traceDurationSec').text(t.duration_sec || '1.0s');
          $('#traceOutgoingPayload').text(JSON.stringify(outg.payload || {}, null, 2));

          var disp = t.dispute || {};
          if (disp.has_dispute) {
            $('#traceDisputeStep').show();
            $('#traceDisputeStatusBadge').text(String(disp.status || '').toUpperCase()).removeClass().addClass('badge ' + (disp.status === 'accepted' ? 'badge-success' : 'badge-warning'));
            var dHtml = '<div class="row small">';
            dHtml += '<div class="col-md-4"><strong>Dispute Ticket:</strong> <code class="text-danger">' + escHtmlJs(disp.code || '-') + '</code></div>';
            dHtml += '<div class="col-md-8"><strong>Reason:</strong> ' + escHtmlJs(disp.reason || '-') + '</div>';
            if (disp.resolution_note) {
              dHtml += '<div class="col-12 mt-1"><strong>Resolution Note:</strong> ' + escHtmlJs(disp.resolution_note) + '</div>';
            }
            dHtml += '</div>';
            $('#traceDisputeDetails').html(dHtml);
          } else {
            $('#traceDisputeStatusBadge').text('No Dispute').removeClass().addClass('badge badge-light border text-muted');
            $('#traceDisputeDetails').html('<span class="small text-muted font-italic">No customer dispute or refund claim lodged on this transaction.</span>');
          }

          $('#traceRawJsonBox').text(JSON.stringify(t, null, 2));
          $('#modalTraceDetail').modal('show');
        });

        $('#btnCopyTraceJson').on('click', function() {
          navigator.clipboard.writeText($('#traceRawJsonBox').text()).then(function() {
            alert('Full Trace JSON Copied!');
          });
        });
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Recharge Lifecycle & Routing Log - Admin Panel',
      activePath: '/admin/reports/recharge-log',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
      extraScripts,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate',
    });
    response.end(html);
  }

  return {
    sendAdminRechargeLogPage,
  };
};
