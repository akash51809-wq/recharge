'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminNavigation } = require('../config/admin-panel-menu');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { addPanelChrome } = require('../lib/panel-chrome');
const { assertSafePublicUrl } = require('../lib/ssrf-filter');

const CIRCLES = [
  'All', 'Andhra Pradesh', 'Assam', 'Bihar & Jharkhand', 'Chennai', 'Delhi', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu Kashmir', 'Karnataka', 'Kerala', 'Kolkata',
  'Maharashtra & Goa', 'Mumbai', 'North East', 'Orissa', 'Punjab', 'Rajasthan',
  'Tamil Nadu', 'UP East', 'UP West', 'West Bengal',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = function createAdminRechargeReportPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
  dispatchBuyerCallback,
  getGeneralSettings,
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

  function formatShortDateTime(isoString) {
    if (!isoString) return '-';
    try {
      const d = new Date(isoString);
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(d).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
      return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
    } catch {
      return String(isoString).replace('T', ' ').slice(0, 19);
    }
  }

  function renderTableHeaderHtml() {
    return `
      <tr>
        <th>RECHARGE ID</th>
        <th>DATE &amp; TIME</th>
        <th>USER DETAILS</th>
        <th>OPERATOR</th>
        <th>CIRCLE</th>
        <th>NUMBER</th>
        <th>AMOUNT</th>
        <th class="text-center">STATUS</th>
        <th>API</th>
        <th>OPT ID / <span class="hdr-sup">SUPPLIER ID</span> / <span class="hdr-cli">CLIENT ID</span></th>
        <th class="text-center">MODE</th>
        <th class="text-center" style="width:74px;">ACTION</th>
      </tr>
    `;
  }

  /**
   * Helper to format table rows HTML
   */
  function renderTableRows(rows) {
    if (!rows || rows.length === 0) {
      return '<tr><td colspan="12" class="text-center py-4 text-muted font-weight-bold">No recharge transactions found.</td></tr>';
    }

    return rows.map((row) => {
      const amtMinor = BigInt(row.amount_minor || '0');

      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
      }

      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
      let durationText = '1 sec';
      if (payload.duration_ms !== undefined && payload.duration_ms !== null) {
        const ms = Number(payload.duration_ms);
        durationText = ms >= 1000 ? `${Math.round(ms / 1000)} sec` : `${ms} ms`;
      } else if (row.updated_at && row.created_at) {
        const diffSec = Math.max(0, Math.round((new Date(row.updated_at).getTime() - new Date(row.created_at).getTime()) / 1000));
        durationText = `${diffSec} sec`;
      }

      const reqTime = formatShortDateTime(row.request_received_at || row.created_at);
      const resTime = formatShortDateTime(row.response_at || row.updated_at || row.created_at);

      let statusHtml = '<span class="st-pill st-unknown">Unknown</span>';
      if (row.status === 'successful') {
        statusHtml = '<span class="st-pill st-success">Success</span>';
      } else if (row.status === 'pending' || row.status === 'processing') {
        statusHtml = '<span class="st-pill st-pending">Pending</span>';
      } else if (row.status === 'failed') {
        statusHtml = '<span class="st-pill st-failed">Failure</span>';
      } else if (row.status === 'refunded') {
        statusHtml = '<span class="st-pill st-refunded">Refunded</span>';
      }

      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
      const opeId = row.provider_reference || '-';
      const clientId = row.idempotency_key || '-';
      const shortRechargeId = row.short_id || row.id.replace(/-/g, '').slice(0, 7).toUpperCase();
      const amountFormatted = (Number(amtMinor) / 100).toFixed(2).replace(/\.00$/, '');
      const isSuccess = row.status === 'successful';
      const isPending = row.status === 'pending' || row.status === 'processing' || row.status === 'in_process';

      const amtNum = Number(amtMinor || 0n);
      const buyerMarginAmt = (Number(row.margin_minor || 0) / 100).toFixed(2);
      const buyerMarginPct = row.buyer_margin_percent != null && Number(row.buyer_margin_percent) > 0
        ? Number(row.buyer_margin_percent).toFixed(2)
        : (amtNum > 0 && row.margin_minor ? ((Number(row.margin_minor) / amtNum) * 100).toFixed(2) : '0');

      const closingBalVal = payload.closing_balance || payload.closingBalance || (row.closing_balance_minor != null ? (Number(row.closing_balance_minor) / 100).toFixed(2) : '-');
      const apiName = payload.api_name || payload.apiName || (Array.isArray(payload.routing_attempts) && payload.routing_attempts[0]?.seller_api_name) || 'Admin API';
      const rehitCount = Number(payload.rehit_count || (Array.isArray(payload.routing_attempts) && payload.routing_attempts.length > 1 ? payload.routing_attempts.length - 1 : 0) || 0);
      const modeVal = String(payload.mode || payload.inbound_request?.mode || 'API').toUpperCase();
      const userLabel = row.buyer_business_name || row.buyer_name || row.buyer_username || 'N/A';
      const userMobile = row.buyer_username || '-';

      return `
        <tr data-order-id="${escapeHtml(row.id)}">
          <td>
            <div class="rid-val" title="Full ID: ${escapeHtml(row.id)}">${escapeHtml(shortRechargeId)}</div>
            ${rehitCount > 0 ? `<span class="rehit-badge">Rehit : ${rehitCount}</span>` : ''}
          </td>
          <td class="dt-cell">
            <div>${escapeHtml(reqTime)}</div>
            <div>${escapeHtml(resTime)}</div>
            <div class="dt-dur">${escapeHtml(durationText)}</div>
          </td>
          <td>
            <div class="usr-name text-truncate" title="${escapeHtml(userLabel)}">${escapeHtml(userLabel)}</div>
            <div class="usr-mob">M : ${escapeHtml(userMobile)}</div>
          </td>
          <td class="op-cell">${escapeHtml(row.operator_name || row.operator_code || '-')}</td>
          <td class="cir-cell">${escapeHtml(row.circle_name || 'All')}</td>
          <td class="num-cell">${escapeHtml(mobile)}</td>
          <td class="amt-cell">
            <div class="amt-main">${escapeHtml(amountFormatted)}</div>
            <div class="amt-sub" title="Margin: ${escapeHtml(buyerMarginPct)}% (₹${escapeHtml(buyerMarginAmt)})">M : ${escapeHtml(buyerMarginAmt)} (${escapeHtml(buyerMarginPct)}%)</div>
            <div class="amt-sub">B : ${escapeHtml(String(closingBalVal))}</div>
          </td>
          <td class="text-center">${statusHtml}</td>
          <td class="api-cell">
            <span>${escapeHtml(apiName)}</span>
            <i class="fa fa-info-circle api-info-ico" title="${escapeHtml(apiName)} (${escapeHtml(row.operator_code || '')})"></i>
          </td>
          <td class="ids-cell">
            <div class="id-opt" title="Opt ID: ${escapeHtml(opeId)}">O : ${escapeHtml(opeId)}</div>
            <div class="id-sup" title="Supplier ID: ${escapeHtml(supplierId)}">S : ${escapeHtml(supplierId)}</div>
            <div class="id-cli" title="Client ID: ${escapeHtml(clientId)}">C : ${escapeHtml(clientId)}</div>
          </td>
          <td class="text-center mode-cell">${escapeHtml(modeVal)}</td>
          <td class="text-center">
            <div class="act-cluster">
              <button type="button" class="btn-action-icon btn-act-succ btn-action-success"
                      data-id="${escapeHtml(row.id)}" data-ref="${escapeHtml(clientId)}" data-ope="${escapeHtml(opeId === '-' ? '' : opeId)}"
                      title="Mark Pending Recharge as Success" ${isPending ? '' : 'disabled'}>S</button>
              <button type="button" class="btn-action-icon btn-act-fail btn-action-fail"
                      data-id="${escapeHtml(row.id)}" data-ref="${escapeHtml(clientId)}"
                      title="Mark as Fail &amp; Refund Buyer" ${isSuccess || isPending ? '' : 'disabled'}>F</button>
              <button type="button" class="btn-action-icon btn-act-dispute btn-action-dispute"
                      data-id="${escapeHtml(row.id)}" data-disp="${escapeHtml(row.dispute_status || 'none')}" data-reason="${escapeHtml(row.dispute_reason || '')}"
                      title="Dispute Management / Fake Complaint">C</button>
              <button type="button" class="btn-action-icon btn-act-cb btn-action-resend-cb"
                      data-id="${escapeHtml(row.id)}" title="Resend Webhook Callback to Buyer">CB</button>
              <button type="button" class="btn-action-icon btn-act-log btn-action-log"
                      data-id="${escapeHtml(row.id)}" title="View Complete Recharge Waterfall Log">L</button>
              <button type="button" class="btn-action-icon btn-act-ope btn-action-update-ope"
                      data-id="${escapeHtml(row.id)}" data-ope="${escapeHtml(opeId)}"
                      title="Update Operator Txn Ref ID">O</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  /**
   * Helper to render shared action modals HTML
   */
  function renderModalsHtml() {
    return `
    <!-- Modal: Success Order (Manual Resolution) -->
    <div class="modal fade" id="modalSuccessOrder" tabindex="-1" role="dialog" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered" role="document">
        <div class="modal-content">
          <div class="modal-header bg-success text-white">
            <h5 class="modal-title font-weight-bold"><i class="fa fa-check-circle mr-1"></i> Mark Recharge as Success</h5>
            <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <p class="text-dark font-weight-bold mb-2">Confirm manual completion of this pending recharge and credit user margin?</p>
            <div class="form-group mb-2">
              <label class="font-weight-bold small text-muted">Operator Txn / Ref ID</label>
              <input type="text" id="successOrderOpeId" class="form-control" placeholder="e.g. MANUAL SUCCESS or Operator Ref No">
            </div>
            <div class="form-group mb-0">
              <label class="font-weight-bold small text-muted">Remark (Optional)</label>
              <input type="text" id="successOrderReason" class="form-control" placeholder="e.g. Verified &amp; Completed by Admin">
              <input type="hidden" id="successOrderId">
            </div>
          </div>
          <div class="modal-footer bg-light">
            <button type="button" class="btn btn-secondary font-weight-bold" data-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-success font-weight-bold" id="btnConfirmSuccessOrder">
              <i class="fa fa-check mr-1"></i> Confirm Success
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: Fail Order -->
    <div class="modal fade" id="modalFailOrder" tabindex="-1" role="dialog" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered" role="document">
        <div class="modal-content">
          <div class="modal-header bg-danger text-white">
            <h5 class="modal-title font-weight-bold"><i class="fa fa-exclamation-triangle mr-1"></i> Confirm Fail Recharge</h5>
            <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <p class="text-dark font-weight-bold mb-2">Are you sure you want to mark this successful recharge as FAILED?</p>
            <div class="alert alert-warning small py-2">
              <i class="fa fa-info-circle mr-1"></i> <strong>Important:</strong> The recharge cost will be refunded back to the Buyer's prepaid wallet immediately.
            </div>
            <div class="form-group">
              <label class="font-weight-bold small text-muted">Reason / Remark for Failure</label>
              <input type="text" id="failOrderReason" class="form-control" placeholder="e.g. Failed at operator end as per operator log">
            </div>
            <input type="hidden" id="failOrderId">
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-danger font-weight-bold" id="btnConfirmFailOrder">
              <i class="fa fa-check mr-1"></i> Confirm &amp; Refund Buyer
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: Update Ope ID -->
    <div class="modal fade" id="modalUpdateOpe" tabindex="-1" role="dialog" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered" role="document">
        <div class="modal-content">
          <div class="modal-header bg-primary text-white">
            <h5 class="modal-title font-weight-bold"><i class="fa fa-edit mr-1"></i> Update Operator Reference ID</h5>
            <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="font-weight-bold small text-muted">Operator Ref ID (opeid)</label>
              <input type="text" id="updateOpeIdVal" class="form-control text-monospace" placeholder="Enter valid operator reference ID">
            </div>
            <input type="hidden" id="updateOpeOrderId">
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-primary font-weight-bold" id="btnConfirmUpdateOpe">
              <i class="fa fa-save mr-1"></i> Save Ope ID
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: Recharge Log -->
    <div class="modal fade" id="modalRechargeLog" tabindex="-1" role="dialog" aria-hidden="true">
      <div class="modal-dialog modal-xl modal-dialog-centered" role="document">
        <div class="modal-content">
          <div class="modal-header bg-dark text-white">
            <h5 class="modal-title font-weight-bold"><i class="fa fa-file-code-o mr-1"></i> Full Recharge Transaction Log</h5>
            <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body p-3" id="rechargeLogBody">
            <div class="text-center py-4"><i class="fa fa-spinner fa-spin fa-2x text-primary"></i></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-dismiss="modal">Close</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: Dispute Details / Action -->
    <div class="modal fade" id="modalDispute" tabindex="-1" role="dialog" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered" role="document">
        <div class="modal-content">
          <div class="modal-header bg-warning text-dark">
            <h5 class="modal-title font-weight-bold"><i class="fa fa-gavel mr-1"></i> Transaction Dispute</h5>
            <button type="button" class="close" data-dismiss="modal" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <div id="disputeCurrentStatus" class="mb-3"></div>
            <div class="form-group">
              <label class="font-weight-bold small text-muted">Dispute Reason / Remark</label>
              <textarea id="disputeReasonInput" class="form-control" rows="3" placeholder="Enter dispute reason..."></textarea>
            </div>
            <input type="hidden" id="disputeOrderId">
          </div>
          <div class="modal-footer">
            <a href="/admin/disputes" class="btn btn-outline-dark mr-auto" target="_blank">
              <i class="fa fa-external-link mr-1"></i> Go to Disputes Page
            </a>
            <button type="button" class="btn btn-secondary" data-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-warning font-weight-bold text-dark" id="btnSaveDispute">
              <i class="fa fa-save mr-1"></i> Save Dispute
            </button>
          </div>
        </div>
      </div>
    </div>
    `;
  }

  /**
   * Helper to render client-side scripts with modal handlers and live polling
   */
  function renderScriptsHtml({ isLive = false, includeCoreLibs = true, liveRefreshSeconds = 10 } = {}) {
    const safeLiveSeconds = Math.max(2, Math.min(300, parseInt(liveRefreshSeconds, 10) || 10));
    return `
    ${includeCoreLibs ? `
    <script src="/assets/js/jquery-3.5.1.min.js"></script>
    <script src="/assets/plugins/bootstrap/js/bootstrap.min.js"></script>
    <script src="/auth-client.js"></script>` : ''}

    <script>
      let isModalOpen = false;
      $('.modal').on('show.bs.modal', function() { isModalOpen = true; });
      $('.modal').on('hidden.bs.modal', function() { isModalOpen = false; });

      // 0. Mark Pending Order as Success (Manual)
      $(document).on('click', '.btn-action-success', function() {
        const orderId = $(this).data('id');
        const refId = $(this).data('ref');
        const currOpe = $(this).data('ope') || '';
        $('#successOrderId').val(orderId);
        $('#successOrderOpeId').val(currOpe || 'MANUAL SUCCESS');
        $('#successOrderReason').val('Manually marked Success by Administrator (Ref: ' + refId + ')');
        $('#modalSuccessOrder').modal('show');
      });

      $('#btnConfirmSuccessOrder').on('click', async function() {
        const orderId = $('#successOrderId').val();
        const opeId = $('#successOrderOpeId').val().trim();
        const reason = $('#successOrderReason').val().trim();
        const btn = $(this);
        btn.prop('disabled', true).html('<i class="fa fa-spinner fa-spin mr-1"></i> Processing...');

        try {
          const res = await fetch('/api/admin/recharge-report/mark-success', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ orderId, opeId, reason }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to mark recharge as success.');
          alert('✓ ' + data.message);
          $('#modalSuccessOrder').modal('hide');
          location.reload();
        } catch (err) {
          alert('Error: ' + err.message);
        } finally {
          btn.prop('disabled', false).html('<i class="fa fa-check mr-1"></i> Confirm Success');
        }
      });

      // 1. Fail Order
      $(document).on('click', '.btn-action-fail', function() {
        const orderId = $(this).data('id');
        const refId = $(this).data('ref');
        $('#failOrderId').val(orderId);
        $('#failOrderReason').val('Failed by Administrator (Ref: ' + refId + ')');
        $('#modalFailOrder').modal('show');
      });

      $('#btnConfirmFailOrder').on('click', async function() {
        const orderId = $('#failOrderId').val();
        const reason = $('#failOrderReason').val().trim();
        const btn = $(this);
        btn.prop('disabled', true).html('<i class="fa fa-spinner fa-spin mr-1"></i> Processing...');

        try {
          const res = await fetch('/api/admin/recharge-report/mark-failed', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ orderId, reason }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to update transaction.');
          alert('✓ ' + data.message);
          $('#modalFailOrder').modal('hide');
          location.reload();
        } catch (err) {
          alert('Error: ' + err.message);
        } finally {
          btn.prop('disabled', false).html('<i class="fa fa-check mr-1"></i> Confirm &amp; Refund Buyer');
        }
      });

      // 2. Update Ope ID
      $(document).on('click', '.btn-action-update-ope', function() {
        const orderId = $(this).data('id');
        const currentOpe = $(this).data('ope') || '';
        $('#updateOpeOrderId').val(orderId);
        $('#updateOpeIdVal').val(currentOpe === '-' ? '' : currentOpe);
        $('#modalUpdateOpe').modal('show');
      });

      $('#btnConfirmUpdateOpe').on('click', async function() {
        const orderId = $('#updateOpeOrderId').val();
        const opeId = $('#updateOpeIdVal').val().trim();
        const btn = $(this);
        btn.prop('disabled', true).html('<i class="fa fa-spinner fa-spin mr-1"></i> Saving...');

        try {
          const res = await fetch('/api/admin/recharge-report/update-ope-id', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ orderId, opeId }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to update Ope ID.');
          alert('✓ ' + data.message);
          $('#modalUpdateOpe').modal('hide');
          $('tr[data-order-id="' + orderId + '"] .ope-cell').text(opeId || '-');
        } catch (err) {
          alert('Error: ' + err.message);
        } finally {
          btn.prop('disabled', false).html('<i class="fa fa-save mr-1"></i> Save Ope ID');
        }
      });

      // 3. Resend Callback
      $(document).on('click', '.btn-action-resend-cb', async function() {
        const orderId = $(this).data('id');
        const btn = $(this);
        if (!confirm('Are you sure you want to resend the callback webhook to the buyer?')) return;

        btn.prop('disabled', true).html('<i class="fa fa-spinner fa-spin"></i>');
        try {
          const res = await fetch('/api/admin/recharge-report/resend-callback', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ orderId }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to resend callback.');
          alert('✓ ' + data.message);
        } catch (err) {
          alert('Callback Error: ' + err.message);
        } finally {
          btn.prop('disabled', false).html('<i class="fa fa-paper-plane"></i> CB');
        }
      });

      // 4. View Recharge Log Waterfall -> Open /admin/reports/recharge-log filtered to this recharge
      $(document).on('click', '.btn-action-log', function() {
        const orderId = $(this).data('id');
        if (!orderId) return;
        window.location.href = '/admin/reports/recharge-log?rechargeId=' + encodeURIComponent(orderId);
      });

      // Legacy modal helper kept for backward compatibility
      async function _openWaterfallModalLegacy(orderId) {
        $('#rechargeLogBody').html('<div class="text-center py-5"><i class="fa fa-spinner fa-spin fa-2x text-primary"></i><div class="mt-2 text-muted font-weight-bold">Loading full lifecycle transaction log...</div></div>');
        $('#modalRechargeLog').modal('show');

        try {
          const res = await fetch('/api/admin/recharge-report/log?orderId=' + encodeURIComponent(orderId), {
            credentials: 'same-origin',
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to fetch log.');

          const lifecycle = data.lifecycle || [];
          const waterfall = data.waterfall || [];
          const l = data.log || {};

          let statusBadgeClass = 'badge-danger';
          if (l.status === 'successful' || l.status === 'SUCCESS') statusBadgeClass = 'badge-success';
          else if (l.status === 'pending' || l.status === 'PENDING') statusBadgeClass = 'badge-warning';

          let lifecycleCardsHtml = '';
          if (lifecycle.length > 0) {
            lifecycle.forEach(function(stepItem) {
              const stepNum = stepItem.step;
              let stepIcon = 'fa-download';
              let stepBorder = '#3b82f6';
              if (stepNum === 2) { stepIcon = 'fa-paper-plane'; stepBorder = '#0284c7'; }
              else if (stepNum === 3) { stepIcon = 'fa-exchange'; stepBorder = '#f59e0b'; }
              else if (stepNum === 4) { stepIcon = 'fa-check-circle'; stepBorder = '#10b981'; }
              else if (stepNum === 5) { stepIcon = 'fa-bell-o'; stepBorder = '#8b5cf6'; }

              let summaryHtml = '';
              if (stepItem.summary) {
                summaryHtml = '<div class="mb-2 font-weight-bold text-dark"><i class="fa fa-info-circle text-info mr-1"></i> ' + escapeHtml(stepItem.summary) + '</div>';
              }
              let urlHtml = '';
              if (stepItem.url && stepItem.url !== '-') {
                urlHtml = '<div class="mb-2"><strong class="text-dark">URL / Endpoint:</strong> <code class="p-1 rounded bg-light border text-primary" style="word-break:break-all;font-size:11.5px;">' + escapeHtml(stepItem.url) + '</code></div>';
              }
              let dataHtml = '';
              if (stepItem.data && stepItem.data !== '-') {
                dataHtml = '<div class="mb-1"><strong class="text-dark">Payload / Data:</strong><pre class="p-2 rounded bg-dark text-light mt-1 mb-0" style="font-size:11.5px;max-height:160px;overflow-y:auto;font-family:SFMono-Regular,Consolas,monospace;white-space:pre-wrap;word-break:break-all;">' + escapeHtml(stepItem.data) + '</pre></div>';
              }

              lifecycleCardsHtml += '\n' +
                '<div class="card mb-3 shadow-sm border" style="border-left: 5px solid ' + stepBorder + ' !important;">\n' +
                '  <div class="card-header bg-light py-2 d-flex justify-content-between align-items-center">\n' +
                '    <div class="font-weight-bold" style="font-size:13.5px;">\n' +
                '      <i class="fa ' + stepIcon + ' mr-1 text-primary"></i> ' + escapeHtml(stepItem.title) + '\n' +
                '    </div>\n' +
                '    <div>\n' +
                '      <span class="badge ' + (stepItem.badge || 'badge-secondary') + ' mr-2" style="font-size:11px;">' + escapeHtml(stepItem.status || '') + '</span>\n' +
                '      <small class="text-muted font-monospace"><i class="fa fa-clock-o mr-1"></i>' + escapeHtml(stepItem.time || '-') + '</small>\n' +
                '    </div>\n' +
                '  </div>\n' +
                '  <div class="card-body p-3" style="font-size:12px;">\n' +
                '    ' + summaryHtml + '\n' +
                '    ' + urlHtml + '\n' +
                '    ' + dataHtml + '\n' +
                '  </div>\n' +
                '</div>\n';
            });
          }

          let rowsHtml = '';
          waterfall.forEach(function(item, idx) {
            let typeBadge = '<span class="badge badge-primary px-2 py-1 font-weight-bold">Request</span>';
            if (item.log_type.indexOf('Supplier') !== -1) {
              typeBadge = '<span class="badge badge-info px-2 py-1 font-weight-bold" style="background:#0284c7;">' + escapeHtml(item.log_type) + '</span>';
            } else if (item.log_type.indexOf('Callback') !== -1) {
              typeBadge = '<span class="badge badge-success px-2 py-1 font-weight-bold" style="background:#10b981;">Callback</span>';
            } else if (item.log_type.indexOf('Dispute') !== -1) {
              typeBadge = '<span class="badge badge-warning text-dark px-2 py-1 font-weight-bold" style="background:#f59e0b;">Dispute</span>';
            }

            rowsHtml += '\n' +
              '<tr class="align-middle">\n' +
              '  <td class="font-weight-bold text-dark font-monospace" style="font-size:12px;vertical-align:middle;">' + escapeHtml(item.recharge_id || '-') + '</td>\n' +
              '  <td class="text-center" style="width:36px;vertical-align:middle;">\n' +
              '    <button type="button" class="btn btn-xs btn-outline-danger rounded-circle p-0 toggle-log-detail" style="width:20px;height:20px;line-height:18px;" data-target="#detail-row-' + idx + '" title="Toggle Request / Response">\n' +
              '      <i class="fa fa-minus-circle"></i>\n' +
              '    </button>\n' +
              '  </td>\n' +
              '  <td class="text-monospace font-weight-bold" style="font-size:11.5px;vertical-align:middle;">' + escapeHtml(item.client_id || '') + '</td>\n' +
              '  <td style="vertical-align:middle;">' + typeBadge + '</td>\n' +
              '  <td class="small font-monospace" style="font-size:11px;vertical-align:middle;">\n' +
              '    <div class="font-weight-bold text-dark">' + escapeHtml(item.req_time || '-') + '</div>\n' +
              '    <div class="text-muted">' + escapeHtml(item.resp_time || '-') + '</div>\n' +
              '  </td>\n' +
              '</tr>\n' +
              '<tr id="detail-row-' + idx + '" class="log-detail-row">\n' +
              '  <td colspan="5" class="p-2 bg-light border-top-0">\n' +
              '    <div class="border rounded p-2 bg-white" style="font-size:11.5px;line-height:1.5;word-break:break-all;font-family:SFMono-Regular,Consolas,monospace;">\n' +
              '      <div class="font-weight-bold text-dark mb-1"><i class="fa fa-exchange text-primary mr-1"></i> Request/Response</div>\n' +
              '      <div class="mb-1"><strong class="text-dark">URL:</strong> <span class="text-primary">' + escapeHtml(item.url || '-') + '</span></div>\n' +
              '      <div class="mb-1"><strong class="text-dark">RequestData:</strong> <span class="text-secondary">' + escapeHtml(item.request_data || '-') + '</span></div>\n' +
              '      <div><strong class="text-dark">Response:</strong> <span class="text-dark font-weight-bold">' + escapeHtml(item.response_data || '-') + '</span></div>\n' +
              '    </div>\n' +
              '  </td>\n' +
              '</tr>\n';
          });

          const amtStr = (Number(l.amount_minor || 0) / 100).toFixed(2);
          const logHtml = '\n' +
            '<div class="bg-light p-3 rounded mb-3 border">\n' +
            '  <div class="row align-items-center">\n' +
            '    <div class="col-md-3">\n' +
            '      <div class="small text-muted font-weight-bold text-uppercase">Mobile &amp; Operator</div>\n' +
            '      <div class="font-weight-bold text-dark" style="font-size:14px;"><i class="fa fa-mobile mr-1"></i>' + escapeHtml(l.mobile || '-') + '</div>\n' +
            '      <div class="small text-muted">' + escapeHtml(l.operator_name || l.operator_code || '-') + '</div>\n' +
            '    </div>\n' +
            '    <div class="col-md-2">\n' +
            '      <div class="small text-muted font-weight-bold text-uppercase">Amount</div>\n' +
            '      <div class="font-weight-bold text-success" style="font-size:15px;">₹' + escapeHtml(amtStr) + '</div>\n' +
            '      <div class="small text-muted">Ref: ' + escapeHtml(l.idempotency_key || '-') + '</div>\n' +
            '    </div>\n' +
            '    <div class="col-md-3">\n' +
            '      <div class="small text-muted font-weight-bold text-uppercase">Buyer Details</div>\n' +
            '      <div class="font-weight-bold text-primary small text-truncate">Buyer: ' + escapeHtml(l.buyer_name || l.buyer_username || '-') + '</div>\n' +
            '      <div class="small text-muted text-truncate">@' + escapeHtml(l.buyer_username || '-') + '</div>\n' +
            '    </div>\n' +
            '    <div class="col-md-2">\n' +
            '      <div class="small text-muted font-weight-bold text-uppercase">Status &amp; Time</div>\n' +
            '      <span class="badge ' + statusBadgeClass + ' px-2 py-1">' + escapeHtml((l.status || 'unknown').toUpperCase()) + '</span>\n' +
            '      <div class="small text-muted mt-1 font-monospace">' + escapeHtml(l.duration_sec || '0s') + '</div>\n' +
            '    </div>\n' +
            '    <div class="col-md-2 text-right">\n' +
            '      <a href="/admin/reports/recharge-log?rechargeId=' + encodeURIComponent(orderId) + '" target="_blank" class="btn btn-sm btn-outline-primary shadow-sm">\n' +
            '        <i class="fa fa-external-link mr-1"></i> Full Trace\n' +
            '      </a>\n' +
            '    </div>\n' +
            '  </div>\n' +
            '</div>\n' +
            '\n' +
            '<h6 class="font-weight-bold text-dark mb-2 border-bottom pb-1">\n' +
            '  <i class="fa fa-list-ol mr-1 text-primary"></i> 4-Stage Transaction Lifecycle\n' +
            '</h6>\n' +
            '\n' +
            (lifecycleCardsHtml || '<div class="alert alert-info py-2">No lifecycle steps available.</div>') + '\n' +
            '\n' +
            '<div class="mt-3 pt-2 border-top">\n' +
            '  <div class="d-flex align-items-center justify-content-between mb-2">\n' +
            '    <span class="small font-weight-bold text-muted"><i class="fa fa-database mr-1"></i> Raw Database Waterfall Records (' + waterfall.length + ')</span>\n' +
            '    <div>\n' +
            '      <button type="button" class="btn btn-xs btn-outline-secondary mr-1" id="btnExpandAllLogs"><i class="fa fa-plus-circle text-success mr-1"></i> Expand All</button>\n' +
            '      <button type="button" class="btn btn-xs btn-outline-secondary" id="btnCollapseAllLogs"><i class="fa fa-minus-circle text-danger mr-1"></i> Collapse All</button>\n' +
            '    </div>\n' +
            '  </div>\n' +
            '  <div class="table-responsive">\n' +
            '    <table class="table table-bordered mb-0" style="font-size:12px;">\n' +
            '      <thead class="bg-light">\n' +
            '        <tr>\n' +
            '          <th style="width:130px;">RECHARGE ID</th>\n' +
            '          <th style="width:36px;" class="text-center">(-)</th>\n' +
            '          <th style="width:230px;">CLIENT ID</th>\n' +
            '          <th style="width:140px;">TYPE</th>\n' +
            '          <th style="width:170px;">REQ. / RESP. TIME</th>\n' +
            '        </tr>\n' +
            '      </thead>\n' +
            '      <tbody>\n' +
            '        ' + (rowsHtml || '<tr><td colspan="5" class="text-center py-3 text-muted">No waterfall records available.</td></tr>') + '\n' +
            '      </tbody>\n' +
            '    </table>\n' +
            '  </div>\n' +
            '</div>';
          $('#rechargeLogBody').html(logHtml);
        } catch (err) {
          $('#rechargeLogBody').html('<div class="alert alert-danger mb-0">Failed to load log: ' + escapeHtml(err.message) + '</div>');
        }
      });

      $(document).on('click', '.toggle-log-detail', function() {
        const targetId = $(this).data('target');
        const target = $(targetId);
        const icon = $(this).find('i');
        if (target.is(':visible')) {
          target.hide();
          icon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
          $(this).removeClass('btn-outline-danger').addClass('btn-outline-success');
        } else {
          target.show();
          icon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
          $(this).removeClass('btn-outline-success').addClass('btn-outline-danger');
        }
      });

      $(document).on('click', '#btnExpandAllLogs', function() {
        $('.log-detail-row').show();
        $('.toggle-log-detail i').removeClass('fa-plus-circle').addClass('fa-minus-circle');
        $('.toggle-log-detail').removeClass('btn-outline-success').addClass('btn-outline-danger');
      });

      $(document).on('click', '#btnCollapseAllLogs', function() {
        $('.log-detail-row').hide();
        $('.toggle-log-detail i').removeClass('fa-minus-circle').addClass('fa-plus-circle');
        $('.toggle-log-detail').removeClass('btn-outline-danger').addClass('btn-outline-success');
      });

      // 5. Dispute Management
      $(document).on('click', '.btn-action-dispute', function() {
        const orderId = $(this).data('id');
        const dispStatus = $(this).data('disp') || 'none';
        const reason = $(this).data('reason') || '';

        $('#disputeOrderId').val(orderId);
        $('#disputeReasonInput').val(reason);

        let statusText = '<span class="badge badge-secondary px-2 py-1">No Dispute Active</span>';
        if (dispStatus === 'pending') {
          statusText = '<span class="badge badge-warning px-2 py-1 text-white"><i class="fa fa-clock-o mr-1"></i> Dispute Pending Review</span>';
        } else if (dispStatus === 'accepted') {
          statusText = '<span class="badge badge-success px-2 py-1"><i class="fa fa-check mr-1"></i> Dispute Accepted & Refunded</span>';
        } else if (dispStatus === 'rejected') {
          statusText = '<span class="badge badge-danger px-2 py-1"><i class="fa fa-times mr-1"></i> Dispute Rejected</span>';
        }
        $('#disputeCurrentStatus').html('<strong>Current Status:</strong> ' + statusText);
        $('#modalDispute').modal('show');
      });

      $('#btnSaveDispute').on('click', async function() {
        const orderId = $('#disputeOrderId').val();
        const reason = $('#disputeReasonInput').val().trim();
        if (!reason) { alert('Please enter dispute reason / remark.'); return; }

        const btn = $(this);
        btn.prop('disabled', true).html('<i class="fa fa-spinner fa-spin mr-1"></i> Saving...');

        try {
          const res = await fetch('/api/admin/recharge-report/raise-dispute', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ orderId, reason }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to record dispute.');
          alert('✓ ' + data.message);
          $('#modalDispute').modal('hide');
          location.reload();
        } catch (err) {
          alert('Error: ' + err.message);
        } finally {
          btn.prop('disabled', false).html('<i class="fa fa-save mr-1"></i> Save Dispute');
        }
      });

      function escapeHtml(str) {
        if (!str) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      }

      ${isLive ? `
      // Configurable Automatic Poller for Live Recharge Report (reads Set Live Recharge from General Settings)
      let refreshIntervalSec = ${safeLiveSeconds};
      let countdownSec = refreshIntervalSec;
      const countdownEl = document.getElementById('autoRefreshCountdown');
      const pulseBadge = document.getElementById('livePulseBadge');

      async function refreshLiveTable() {
        if (isModalOpen) {
          countdownSec = refreshIntervalSec;
          return;
        }

        try {
          if (pulseBadge) pulseBadge.classList.add('pulse-active');
          const res = await fetch('/api/admin/reports/live-recharge/data', {
            headers: { 'Accept': 'application/json' },
            credentials: 'same-origin',
            cache: 'no-store'
          });
          if (!res.ok) return;
          const data = await res.json();
          if (data.ok) {
            const tbody = document.getElementById('rechargeTableBody');
            if (tbody) tbody.innerHTML = data.tableRows;

            const nextSec = parseInt(data.refreshSeconds, 10);
            if (Number.isFinite(nextSec) && nextSec >= 2 && nextSec <= 300) {
              refreshIntervalSec = nextSec;
            }

            if (document.getElementById('kpiTotalCount')) document.getElementById('kpiTotalCount').innerHTML = data.totalCount + ' <small class="text-muted" style="font-size:13px;">(₹' + data.totalAmtFormatted + ')</small>';
            if (document.getElementById('kpiSuccessCount')) document.getElementById('kpiSuccessCount').innerHTML = data.successCount + ' <small class="text-muted" style="font-size:13px;">(₹' + data.successAmtFormatted + ')</small>';
            if (document.getElementById('kpiPendingCount')) document.getElementById('kpiPendingCount').textContent = data.pendingCount;
            if (document.getElementById('kpiFailedCount')) document.getElementById('kpiFailedCount').textContent = data.failedCount;
            if (document.getElementById('liveLastUpdated')) document.getElementById('liveLastUpdated').textContent = data.lastUpdated;
          }
        } catch (err) {
          console.warn('[Live Recharge Poll Error]', err);
        } finally {
          if (pulseBadge) setTimeout(() => pulseBadge.classList.remove('pulse-active'), 1200);
          countdownSec = refreshIntervalSec;
        }
      }

      // Interval ticker (1 second)
      setInterval(() => {
        if (isModalOpen) return;
        countdownSec--;
        if (countdownEl) countdownEl.textContent = countdownSec + 's';
        if (countdownSec <= 0) {
          refreshLiveTable();
        }
      }, 1000);

      $('#btnManualRefresh').on('click', function() {
        countdownSec = refreshIntervalSec;
        refreshLiveTable();
      });
      ` : ''}
    </script>
    `;
  }

  /**
   * Common CSS for reports (3D Frosted Ice-Blue & Navy Theme matching Admin Dashboard)
   */
  const COMMON_REPORT_CSS = `
    :root {
      --bg-canvas: radial-gradient(circle at 12% 10%, #f4f9ff 0%, #e4eff9 48%, #dce9f5 100%);
      --card-surface: linear-gradient(155deg, rgba(255, 255, 255, 0.96) 0%, rgba(242, 248, 254, 0.94) 100%);
      --card-shadow:
        0 12px 26px -10px rgba(24, 58, 102, 0.16),
        0 3px 8px -2px rgba(24, 58, 102, 0.08),
        inset 0 1.5px 1px rgba(255, 255, 255, 0.98);
      --ink-strong: #0f2942;
      --ink-muted: #5b7087;
    }
    body {
      background: var(--bg-canvas) fixed !important;
      color: var(--ink-strong);
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
    }
    .rr-wrap { width: 100%; padding: 0; }
    .rr-card-3d {
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.95);
      border-top: 2.5px solid #0284c7;
      border-radius: 14px;
      box-shadow: var(--card-shadow);
      overflow: hidden;
      margin-bottom: 8px;
    }
    .rr-card-head {
      background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
      color: var(--ink-strong);
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.3px;
      text-transform: uppercase;
      padding: 6px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #d8e5f3;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95);
    }
    .rr-card-head::before {
      content: "";
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: linear-gradient(145deg, #38bdf8, #0284c7);
      box-shadow: 0 0 0 3px rgba(14, 165, 233, 0.16);
      margin-right: 7px;
      flex-shrink: 0;
    }
    .rr-card-head span:first-child { margin-right: auto; }
    .rr-filter-body { padding: 7px 11px 8px; }
    .rr-grid-row1 {
      display: grid;
      grid-template-columns: 70px 126px 126px 125px 1.65fr 124px 136px;
      gap: 6px;
      align-items: start;
    }
    .rr-grid-row2 {
      display: grid;
      grid-template-columns: 140px 130px 1.7fr 100px 122px auto;
      gap: 6px;
      align-items: start;
      margin-top: 4px;
    }
    @media (max-width: 1199px) {
      .rr-grid-row1, .rr-grid-row2 { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
    }
    .rr-field label {
      font-size: 10.5px;
      font-weight: 700;
      color: #51657a;
      margin-bottom: 2px;
      display: block;
      white-space: nowrap;
    }
    .rr-input, .rr-select {
      width: 100%;
      height: 27px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      color: #0f2942;
      background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
      border: 1px solid #d4e3f3;
      border-radius: 8px;
      box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.06), 0 1px 2px rgba(255, 255, 255, 0.9);
      outline: none;
    }
    .rr-input:focus, .rr-select:focus {
      border-color: #0ea5e9;
      box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.18);
    }
    .rr-child-chk {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      font-weight: 600;
      color: #51657a;
      margin-top: 2px;
      cursor: pointer;
    }
    .rr-date-note {
      font-size: 9.5px;
      font-weight: 700;
      color: #dc2626;
      margin-top: 2px;
    }
    .rr-btn-col {
      display: flex;
      align-items: center;
      gap: 6px;
      padding-top: 15px;
      white-space: nowrap;
    }
    .btn-3d-search {
      height: 27px;
      padding: 0 13px;
      border: 1px solid rgba(5, 150, 105, 0.25);
      border-radius: 9px;
      background: linear-gradient(145deg, #34d399 0%, #059669 100%);
      color: #ffffff;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 5px 12px -3px rgba(5, 150, 105, 0.36), inset 0 1px 1px rgba(255, 255, 255, 0.5);
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    }
    .btn-3d-search:hover { transform: translateY(-1px); color: #fff; box-shadow: 0 7px 14px -3px rgba(5, 150, 105, 0.42); }
    .btn-3d-download {
      height: 27px;
      padding: 0 13px;
      border: 1px solid rgba(2, 132, 199, 0.25);
      border-radius: 9px;
      background: linear-gradient(145deg, #38bdf8 0%, #0284c7 100%);
      color: #ffffff !important;
      font-size: 11.5px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      text-decoration: none !important;
      box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.36), inset 0 1px 1px rgba(255, 255, 255, 0.5);
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    }
    .btn-3d-download:hover { transform: translateY(-1px); color: #fff !important; box-shadow: 0 7px 14px -3px rgba(2, 132, 199, 0.42); }
    .rr-pills-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 7px;
      padding: 6px 10px;
      background: linear-gradient(180deg, rgba(244, 249, 255, 0.8) 0%, rgba(236, 245, 254, 0.65) 100%);
      border-bottom: 1px solid #d8e5f3;
    }
    @media (max-width: 767px) { .rr-pills-row { grid-template-columns: repeat(2, 1fr); } }
    .rr-stat-pill {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 800;
      box-shadow:
        0 6px 14px -6px rgba(24, 58, 102, 0.16),
        inset 0 1.5px 1px rgba(255, 255, 255, 0.95);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .rr-pill-success {
      background: linear-gradient(145deg, #f0fdf4 0%, #dcfce7 100%);
      border: 1px solid #86efac;
      color: #059669;
    }
    .rr-pill-pending {
      background: linear-gradient(145deg, #fffaf0 0%, #fef3c7 100%);
      border: 1px solid #fed18a;
      color: #d97706;
    }
    .rr-pill-fail {
      background: linear-gradient(145deg, #fff5f6 0%, #ffe4e6 100%);
      border: 1px solid #fda4af;
      color: #dc2626;
    }
    .rr-pill-refund {
      background: linear-gradient(145deg, #f0f9ff 0%, #e0f2fe 100%);
      border: 1px solid #9adcf9;
      color: #0284c7;
    }

    .table-recharge { width: 100%; border-collapse: collapse; margin-bottom: 0; }
    .table-recharge thead th {
      background: #e9f1fa;
      color: #51657a;
      font-size: 9.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      vertical-align: middle;
      white-space: nowrap;
      padding: 6px 6px;
      border-bottom: 1px solid #d8e5f3;
      border-top: none;
    }
    .hdr-sup { color: #d97706; }
    .hdr-cli { color: #0284c7; }
    .table-recharge tbody td {
      font-size: 10.5px;
      vertical-align: middle;
      padding: 4px 6px;
      line-height: 1.25;
      border-color: rgba(216, 229, 243, 0.85);
      color: #0f2942;
    }
    .table-recharge tbody tr:hover { background: rgba(224, 242, 254, 0.38); }
    .rid-val { font-weight: 800; color: #0f2942; font-size: 11px; }
    .rehit-badge {
      display: inline-block;
      margin-top: 2px;
      padding: 1px 6px;
      border-radius: 5px;
      background: linear-gradient(145deg, #38bdf8, #0284c7);
      color: #fff;
      font-size: 9.5px;
      font-weight: 700;
      box-shadow: 0 2px 6px rgba(2, 132, 199, 0.28);
    }
    .dt-cell { font-size: 10.5px; white-space: nowrap; color: #475569; }
    .dt-dur { color: #5b7087; font-weight: 700; }
    .usr-name { font-weight: 700; color: #0f2942; max-width: 140px; }
    .usr-mob { font-size: 10.5px; color: #5b7087; font-weight: 600; }
    .op-cell { font-weight: 700; color: #0f2942; white-space: nowrap; }
    .cir-cell { font-size: 10.5px; color: #475569; max-width: 135px; }
    .num-cell { font-weight: 800; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #0f2942; }
    .amt-cell { white-space: nowrap; }
    .amt-main { font-weight: 800; font-size: 12px; color: #0f2942; }
    .amt-sub { font-size: 10px; color: #5b7087; font-weight: 600; }
    .st-pill { font-size: 10.5px; font-weight: 800; padding: 2px 8px; border-radius: 999px; display: inline-block; }
    .st-success { color: #059669; background: #d1fae5; }
    .st-pending { color: #b45309; background: #fef3c7; }
    .st-failed { color: #dc2626; background: #ffe4e6; }
    .st-refunded { color: #0284c7; background: #e0f2fe; }
    .st-unknown { color: #475569; background: #e2e8f0; }
    .api-cell { font-size: 11px; font-weight: 700; color: #0f2942; white-space: nowrap; }
    .api-info-ico { color: #0284c7; margin-left: 3px; cursor: pointer; }
    .ids-cell { font-size: 10px; max-width: 165px; }
    .ids-cell > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .id-opt { font-weight: 700; color: #0f2942; }
    .id-sup { font-style: italic; font-weight: 600; color: #d97706; }
    .id-cli { font-style: italic; font-weight: 600; color: #0284c7; }
    .mode-cell { font-size: 11px; font-weight: 700; color: #475569; }
    .act-cluster {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 3px;
      max-width: 66px;
      margin: 0 auto;
    }
    .btn-action-icon {
      width: 22px;
      height: 22px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      font-size: 9.5px;
      font-weight: 800;
      border: 1px solid rgba(255, 255, 255, 0.75);
      color: #ffffff;
      cursor: pointer;
      box-shadow: 0 4px 8px -2px rgba(24, 58, 102, 0.22), inset 0 1px 1px rgba(255, 255, 255, 0.55);
      transition: transform 0.14s ease, box-shadow 0.14s ease;
    }
    .btn-action-icon:hover:not(:disabled) { transform: translateY(-1px) scale(1.06); box-shadow: 0 6px 12px -2px rgba(24, 58, 102, 0.28); }
    .btn-act-succ { background: linear-gradient(145deg, #34d399, #059669); }
    .btn-act-succ:disabled { opacity: 0.35; cursor: not-allowed; }
    .btn-act-fail { background: linear-gradient(145deg, #fb7185, #e11d48); }
    .btn-act-fail:disabled { opacity: 0.35; cursor: not-allowed; }
    .btn-act-dispute { background: linear-gradient(145deg, #38bdf8, #0284c7); }
    .btn-act-cb { background: linear-gradient(145deg, #60a5fa, #2563eb); font-size: 8.5px; }
    .btn-act-log { background: linear-gradient(145deg, #a78bfa, #7c3aed); }
    .btn-act-ope { background: linear-gradient(145deg, #334155, #0f2942); }
    .page-title-box { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .card-filter { border: 1px solid rgba(255,255,255,0.95); border-radius: 13px; box-shadow: var(--card-shadow); margin-bottom: 12px; background: var(--card-surface); }
    .card-filter .card-body { padding: 10px 14px; }
    .filter-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: 8px; align-items: end; }
    .filter-grid .form-group { margin-bottom: 0; }
    .filter-grid label { font-size: 11px; font-weight: 700; color: #475569; margin-bottom: 2px; display: block; }
    .filter-grid .form-control { height: 32px; font-size: 12px; border-radius: 6px; }
    .filter-btn-group { display: flex; gap: 6px; margin-top: 10px; justify-content: flex-end; }
    .summary-card { background: var(--card-surface); border: 1px solid rgba(255,255,255,0.95); border-radius: 10px; padding: 8px 12px; box-shadow: var(--card-shadow); }
    .summary-card h6 { font-size: 10.5px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 3px; }
    .summary-card h4 { font-size: 18px; font-weight: 800; margin-bottom: 0; line-height: 1.1; }
    .btn-xs { padding: 3px 6px; font-size: 11px; border-radius: 4px; line-height: 1.2; }
    .badge-primary-light { background: #eff6ff; color: #3b82f6; }
    .modal-backdrop.show { opacity: 0.5; }
    @keyframes livePulseAnim {
      0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }
      70% { transform: scale(1.05); box-shadow: 0 0 0 8px rgba(16, 185, 129, 0); }
      100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
    }
    .pulse-badge { animation: livePulseAnim 2s infinite; }
  `;

  /**
   * 1. GET /admin/reports/recharge-report - Master Recharge Report Page
   */
  async function sendAdminRechargeReportPage(admin, response, searchParams) {
    const today = getTodayString();

    const filters = {
      limit: ['10', '20', '25', '50', '100', '500'].includes(searchParams.get('limit')) ? searchParams.get('limit') : '10',
      fromDate: searchParams.has('fromDate') ? String(searchParams.get('fromDate') || '').trim() : today,
      toDate: searchParams.has('toDate') ? String(searchParams.get('toDate') || '').trim() : today,
      apiName: String(searchParams.get('apiName') || '').trim(),
      userSearch: String(searchParams.get('userSearch') || '').trim(),
      includeChild: searchParams.get('includeChild') === '1' ? '1' : '',
      serviceType: String(searchParams.get('serviceType') || '').trim(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      circle: String(searchParams.get('circle') || '').trim(),
      status: String(searchParams.get('status') || '').trim().toLowerCase(),
      searchTerm: String(searchParams.get('searchTerm') || searchParams.get('clientId') || searchParams.get('mobile') || '').trim(),
      amount: String(searchParams.get('amount') || '').trim(),
      mode: String(searchParams.get('mode') || '').trim(),
    };

    const operatorsRes = await db.query(
      "SELECT id, operator_name, service_type, operator_code FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC",
    );

    let usersList = [];
    try {
      const usersRes = await db.query(
        "SELECT id, name, username, business_name, email FROM users WHERE role = 'user' AND deleted_at IS NULL ORDER BY name ASC LIMIT 500",
      );
      usersList = (usersRes && Array.isArray(usersRes.rows)) ? usersRes.rows.filter((u) => u.username || u.name || u.business_name) : [];
    } catch (_) {
      usersList = [];
    }

    const serviceTypes = ['Mobile Recharge', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'Insurance', 'FASTag', 'Other'];
    for (const op of (operatorsRes.rows || [])) {
      if (op.service_type && !serviceTypes.includes(op.service_type)) {
        serviceTypes.push(op.service_type);
      }
    }

    const conditions = [];
    const values = [];
    const add = (val) => { values.push(val); return `$${values.length}`; };

    if (filters.fromDate) {
      conditions.push(`r.created_at >= (${add(filters.fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.toDate) {
      conditions.push(`r.created_at < (((${add(filters.toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (filters.apiName && filters.apiName !== 'ALL') {
      conditions.push(`COALESCE(r.response_payload->>'api_name', r.response_payload->'routing_attempts'->0->>'seller_api_name', 'Admin API') ILIKE ${add(`%${filters.apiName}%`)}`);
    }
    if (filters.userSearch) {
      const term = add(`%${filters.userSearch}%`);
      if (filters.includeChild === '1') {
        conditions.push(`(
          u_buyer.business_name ILIKE ${term} OR u_buyer.name ILIKE ${term} OR u_buyer.username ILIKE ${term}
          OR u_buyer.email ILIKE ${term} OR u_buyer.id::text ILIKE ${term}
          OR u_buyer.parent_user_id IN (
            SELECT pu.id FROM users pu WHERE pu.business_name ILIKE ${term} OR pu.name ILIKE ${term} OR pu.username ILIKE ${term} OR pu.email ILIKE ${term} OR pu.id::text ILIKE ${term}
          )
        )`);
      } else {
        conditions.push(`(u_buyer.business_name ILIKE ${term} OR u_buyer.name ILIKE ${term} OR u_buyer.username ILIKE ${term} OR u_buyer.email ILIKE ${term} OR u_buyer.id::text ILIKE ${term})`);
      }
    }
    if (filters.serviceType) {
      conditions.push(`r.operator_id IN (SELECT id FROM operator_definitions WHERE service_type = ${add(filters.serviceType)})`);
    }
    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) {
      conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    }
    if (filters.circle && filters.circle !== 'All' && CIRCLES.includes(filters.circle)) {
      conditions.push(`r.circle_name = ${add(filters.circle)}`);
    }
    if (filters.status && ['successful', 'pending', 'failed', 'refunded'].includes(filters.status)) {
      if (filters.status === 'pending') {
        conditions.push(`r.status IN ('pending', 'processing')`);
      } else {
        conditions.push(`r.status = ${add(filters.status)}`);
      }
    }
    if (filters.searchTerm) {
      const st = add(`%${filters.searchTerm}%`);
      conditions.push(`(r.mobile_number ILIKE ${st} OR r.provider_reference ILIKE ${st} OR r.idempotency_key ILIKE ${st} OR r.id::text ILIKE ${st} OR r.response_payload->>'supplierTxnId' ILIKE ${st})`);
    }
    if (filters.amount && !isNaN(Number(filters.amount))) {
      const amtMinor = BigInt(Math.round(Number(filters.amount) * 100));
      conditions.push(`r.amount_minor = ${add(amtMinor)}`);
    }
    if (filters.mode) {
      conditions.push(`UPPER(COALESCE(r.response_payload->>'mode', r.response_payload->'inbound_request'->>'mode', 'API')) = UPPER(${add(filters.mode)})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limitClause = searchParams.get('download') === 'csv' ? 'LIMIT 2000' : `LIMIT ${Number(filters.limit)}`;

    const query = `
      SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
             r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
             r.cost_minor, r.buyer_margin_percent,
             r.status, r.idempotency_key, r.provider_reference,
             r.response_payload, r.with_gst, r.dispute_status, r.dispute_reason, r.dispute_resolution_note,
             r.request_received_at, r.response_at, r.duration_ms,
             r.created_at, r.updated_at,
             u_buyer.username AS buyer_username, u_buyer.name AS buyer_name, u_buyer.business_name AS buyer_business_name
      FROM recharge_orders r
      LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
      ${whereClause}
      ORDER BY r.created_at DESC
      ${limitClause}
    `;

    const result = await db.query(query, values);

    if (searchParams.get('download') === 'csv') {
      return streamCsv(result.rows, response, 'recharge-report');
    }

    let successCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let refundedCount = 0;
    let successAmtMinor = 0n;
    let pendingAmtMinor = 0n;
    let failedAmtMinor = 0n;
    let refundedAmtMinor = 0n;

    for (const row of result.rows) {
      const amtMinor = BigInt(row.amount_minor || '0');
      if (row.status === 'successful') {
        successCount++;
        successAmtMinor += amtMinor;
      } else if (row.status === 'pending' || row.status === 'processing') {
        pendingCount++;
        pendingAmtMinor += amtMinor;
      } else if (row.status === 'failed') {
        failedCount++;
        failedAmtMinor += amtMinor;
      } else if (row.status === 'refunded') {
        refundedCount++;
        refundedAmtMinor += amtMinor;
      }
    }

    const fmtPlain = (minor) => (Number(minor) / 100).toFixed(2);
    const tableRows = renderTableRows(result.rows);
    const downloadParams = new URLSearchParams(searchParams);
    downloadParams.set('download', 'csv');
    const downloadUrl = `/admin/reports/recharge-report?${downloadParams.toString()}`;

    const userDatalistOptions = usersList.map((u) => {
      const displayVal = u.username || u.business_name || u.name || u.id;
      const labelTxt = `${u.business_name || u.name || 'User'} (${u.username || ''})`;
      return `<option value="${escapeHtml(displayVal)}">${escapeHtml(labelTxt)}</option>`;
    }).join('');

    const bodyHtml = `
        <div class="rr-wrap">

          <!-- 3D Filters Card -->
          <section class="rr-card-3d" aria-label="Filters">
            <div class="rr-card-head">
              <span>Filters</span>
            </div>
            <div class="rr-filter-body">
              <form method="GET" action="/admin/reports/recharge-report" id="filterForm">
                <div class="rr-grid-row1">
                  <div class="rr-field">
                    <label for="fLimit">Show</label>
                    <select id="fLimit" name="limit" class="rr-select">
                      <option value="10" ${filters.limit === '10' ? 'selected' : ''}>10</option>
                      <option value="20" ${filters.limit === '20' ? 'selected' : ''}>20</option>
                      <option value="25" ${filters.limit === '25' ? 'selected' : ''}>25</option>
                      <option value="50" ${filters.limit === '50' ? 'selected' : ''}>50</option>
                      <option value="100" ${filters.limit === '100' ? 'selected' : ''}>100</option>
                      <option value="500" ${filters.limit === '500' ? 'selected' : ''}>500</option>
                    </select>
                  </div>
                  <div class="rr-field">
                    <label for="fFromDate">From Date</label>
                    <input id="fFromDate" type="date" name="fromDate" class="rr-input" value="${escapeHtml(filters.fromDate)}">
                  </div>
                  <div class="rr-field">
                    <label for="fToDate">To Date</label>
                    <input id="fToDate" type="date" name="toDate" class="rr-input" value="${escapeHtml(filters.toDate)}">
                  </div>
                  <div class="rr-field">
                    <label for="fApiName">API</label>
                    <select id="fApiName" name="apiName" class="rr-select">
                      <option value="">ALL APIS</option>
                      <option value="Admin API" ${filters.apiName === 'Admin API' ? 'selected' : ''}>Admin API</option>
                      <option value="Admin Recharge API" ${filters.apiName === 'Admin Recharge API' ? 'selected' : ''}>Admin Recharge API</option>
                    </select>
                  </div>
                  <div class="rr-field">
                    <label for="fUserSearch">User / Client</label>
                    <input id="fUserSearch" type="text" name="userSearch" list="userClientList" class="rr-input"
                           value="${escapeHtml(filters.userSearch)}" placeholder="Search user by firm name, mobile, email, id.">
                    <datalist id="userClientList">${userDatalistOptions}</datalist>
                    <label class="rr-child-chk">
                      <input type="checkbox" name="includeChild" value="1" ${filters.includeChild === '1' ? 'checked' : ''}>
                      <span>Tick to see child transactions also.</span>
                    </label>
                  </div>
                  <div class="rr-field">
                    <label for="fServiceType">Service Type</label>
                    <select id="fServiceType" name="serviceType" class="rr-select">
                      <option value="">All Services</option>
                      ${serviceTypes.map((st) => `<option value="${escapeHtml(st)}" ${filters.serviceType === st ? 'selected' : ''}>${escapeHtml(st)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="rr-field">
                    <label for="fOperator">Operator</label>
                    <select id="fOperator" name="operatorId" class="rr-select">
                      <option value="">Select Operator</option>
                      ${(operatorsRes.rows || []).map((o) => `<option value="${escapeHtml(o.id)}" ${filters.operatorId === o.id ? 'selected' : ''}>${escapeHtml(o.operator_name)}</option>`).join('')}
                    </select>
                  </div>
                </div>

                <div class="rr-grid-row2">
                  <div class="rr-field">
                    <label for="fCircle">Circle</label>
                    <select id="fCircle" name="circle" class="rr-select">
                      <option value="">Select Circle</option>
                      ${CIRCLES.map((c) => `<option value="${escapeHtml(c)}" ${filters.circle === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="rr-field">
                    <label for="fStatus">Status</label>
                    <select id="fStatus" name="status" class="rr-select">
                      <option value="">Select Status</option>
                      <option value="successful" ${filters.status === 'successful' ? 'selected' : ''}>Success</option>
                      <option value="pending" ${filters.status === 'pending' ? 'selected' : ''}>Pending</option>
                      <option value="failed" ${filters.status === 'failed' ? 'selected' : ''}>Failure</option>
                      <option value="refunded" ${filters.status === 'refunded' ? 'selected' : ''}>Refunded</option>
                    </select>
                  </div>
                  <div class="rr-field">
                    <label for="fSearchTerm">Number / Ref No / Operator ID / Client ID</label>
                    <input id="fSearchTerm" type="text" name="searchTerm" class="rr-input"
                           value="${escapeHtml(filters.searchTerm)}" placeholder="Enter mobile number, supplier ref, opt ID or client ID">
                    <div class="rr-date-note">NOTE : Please confirm dates before searching.</div>
                  </div>
                  <div class="rr-field">
                    <label for="fAmount">Amount</label>
                    <input id="fAmount" type="number" name="amount" class="rr-input" value="${escapeHtml(filters.amount)}" placeholder="Amount" step="any">
                  </div>
                  <div class="rr-field">
                    <label for="fMode">Mode</label>
                    <select id="fMode" name="mode" class="rr-select">
                      <option value="">Select Mode</option>
                      <option value="API" ${filters.mode.toUpperCase() === 'API' ? 'selected' : ''}>API</option>
                      <option value="WEB" ${filters.mode.toUpperCase() === 'WEB' ? 'selected' : ''}>Web</option>
                      <option value="APP" ${filters.mode.toUpperCase() === 'APP' ? 'selected' : ''}>App</option>
                    </select>
                  </div>
                  <div class="rr-btn-col">
                    <button type="submit" class="btn-3d-search">Search</button>
                    <a href="${downloadUrl}" class="btn-3d-download" id="btnDownload">Download</a>
                  </div>
                </div>
              </form>
            </div>
          </section>

          <!-- 3D List of Transactions Card -->
          <section class="rr-card-3d" aria-label="List of Transactions">
            <div class="rr-card-head">
              <span>List of Transactions</span>
              <span style="font-size:11px;font-weight:600;opacity:0.9;">Showing ${result.rows.length} record(s)</span>
            </div>

            <!-- 4 Status Summary Pills -->
            <div class="rr-pills-row">
              <div class="rr-stat-pill rr-pill-success">Success : ${fmtPlain(successAmtMinor)} (${successCount})</div>
              <div class="rr-stat-pill rr-pill-pending">Pending : ${fmtPlain(pendingAmtMinor)} (${pendingCount})</div>
              <div class="rr-stat-pill rr-pill-fail">Failure : ${fmtPlain(failedAmtMinor)} (${failedCount})</div>
              <div class="rr-stat-pill rr-pill-refund">Refunded : ${fmtPlain(refundedAmtMinor)} (${refundedCount})</div>
            </div>

            <div class="table-responsive">
              <table class="table table-hover table-recharge">
                <thead>
                  ${renderTableHeaderHtml()}
                </thead>
                <tbody id="rechargeTableBody">
                  ${tableRows}
                </tbody>
              </table>
            </div>
          </section>

        </div>
        ${renderModalsHtml()}
    `;

    const html = renderAdminShellPage({
      title: 'Recharge Report - Admin Panel',
      activePath: '/admin/reports/recharge-report',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss: COMMON_REPORT_CSS,
      bodyHtml,
      extraScripts: renderScriptsHtml({ isLive: false, includeCoreLibs: false }),
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(html);
  }

  /**
   * 2. GET /admin/reports/pending-recharge - Full-Screen Standalone Pending Recharge Table
   * Opens in a new tab with zero menu/chrome: compact filter bar + Keep Same Recharge + Stop Auto Refresh + full-width table.
   */
  function parsePendingReportFilters(searchParams) {
    const statusParam = searchParams.get('status');
    const effectiveStatus = statusParam !== null ? String(statusParam).trim().toLowerCase() : 'pending';
    return {
      apiName: String(searchParams.get('apiName') || '').trim(),
      userSearch: String(searchParams.get('userSearch') || '').trim(),
      operatorId: String(searchParams.get('operatorId') || '').trim(),
      circle: String(searchParams.get('circle') || '').trim(),
      status: effectiveStatus,
      amount: String(searchParams.get('amount') || '').trim(),
      keepSame: searchParams.get('keepSame') === '1',
    };
  }

  async function queryPendingReportOrders(filters, seenIds = []) {
    const conditions = [];
    const values = [];
    const add = (val) => { values.push(val); return `$${values.length}`; };

    if (filters.apiName) {
      conditions.push(`COALESCE(r.response_payload->>'api_name', r.response_payload->>'apiName', 'Admin API') ILIKE ${add(`%${filters.apiName}%`)}`);
    }
    if (filters.userSearch) {
      const pUser = add(`%${filters.userSearch}%`);
      conditions.push(`(
        u_buyer.username ILIKE ${pUser}
        OR u_buyer.name ILIKE ${pUser}
        OR u_buyer.business_name ILIKE ${pUser}
        OR u_buyer.email ILIKE ${pUser}
        OR u_buyer.mobile_number ILIKE ${pUser}
        OR r.user_id::text ILIKE ${pUser}
      )`);
    }
    if (filters.operatorId && UUID_REGEX.test(filters.operatorId)) {
      conditions.push(`r.operator_id = ${add(filters.operatorId)}`);
    }
    if (filters.circle && filters.circle !== 'All' && CIRCLES.includes(filters.circle)) {
      conditions.push(`r.circle_name = ${add(filters.circle)}`);
    }
    if (filters.status && ['successful', 'pending', 'failed', 'refunded'].includes(filters.status)) {
      if (filters.status === 'pending') {
        conditions.push(`LOWER(r.status) IN ('pending', 'processing', 'in_process')`);
      } else {
        conditions.push(`LOWER(r.status) = ${add(filters.status)}`);
      }
    }
    if (filters.amount && !isNaN(Number(filters.amount))) {
      const amtMinor = BigInt(Math.round(Number(filters.amount) * 100));
      conditions.push(`r.amount_minor = ${add(amtMinor)}`);
    }

    const validSeenIds = Array.isArray(seenIds)
      ? seenIds.filter((id) => UUID_REGEX.test(String(id || '').trim())).slice(0, 200)
      : [];

    let whereClause = conditions.length > 0 ? `WHERE (${conditions.join(' AND ')})` : '';
    if (filters.keepSame && validSeenIds.length > 0) {
      const seenParam = add(validSeenIds);
      whereClause = conditions.length > 0
        ? `WHERE ((${conditions.join(' AND ')}) OR r.id::text = ANY(${seenParam}::text[]))`
        : '';
    }

    const query = `
      SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
             r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
             r.cost_minor, r.buyer_margin_percent,
             r.status, r.idempotency_key, r.provider_reference,
             r.response_payload, r.with_gst,
             r.request_received_at, r.response_at, r.duration_ms,
             r.created_at, r.updated_at,
             u_buyer.username AS buyer_username, u_buyer.name AS buyer_name, u_buyer.business_name AS buyer_business_name
      FROM recharge_orders r
      LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
      ${whereClause}
      ORDER BY r.created_at DESC
      LIMIT 150
    `;
    return db.query(query, values);
  }

  function renderPendingTableRows(rows) {
    if (!rows || rows.length === 0) {
      return '<tr><td colspan="11" class="text-center py-4 text-muted font-weight-bold">No pending recharge transactions found.</td></tr>';
    }

    return rows.map((row) => {
      const amtMinor = BigInt(row.amount_minor || '0');
      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
      }

      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
      let durationText = '0 sec';
      if (row.duration_ms !== undefined && row.duration_ms !== null) {
        const ms = Number(row.duration_ms);
        durationText = ms >= 1000 ? `${Math.round(ms / 1000)} sec` : `${ms} ms`;
      } else if (payload.duration_ms !== undefined && payload.duration_ms !== null) {
        const ms = Number(payload.duration_ms);
        durationText = ms >= 1000 ? `${Math.round(ms / 1000)} sec` : `${ms} ms`;
      } else if (row.updated_at && row.created_at) {
        const diffSec = Math.max(0, Math.round((new Date(row.updated_at).getTime() - new Date(row.created_at).getTime()) / 1000));
        durationText = `${diffSec} sec`;
      }

      const reqTime = formatShortDateTime(row.request_received_at || row.created_at);
      const resTime = formatShortDateTime(row.response_at || row.updated_at || row.created_at);

      let statusText = 'Unknown';
      let statusCls = 'st-unknown';
      let rowToneCls = 'pr-row-neutral';
      const stLower = String(row.status || '').toLowerCase();
      if (stLower === 'successful') {
        statusText = 'Success';
        statusCls = 'st-success';
        rowToneCls = 'pr-row-success';
      } else if (stLower === 'pending' || stLower === 'processing' || stLower === 'in_process') {
        statusText = 'Pending';
        statusCls = 'st-pending';
        rowToneCls = 'pr-row-pending';
      } else if (stLower === 'failed') {
        statusText = 'Failure';
        statusCls = 'st-failed';
        rowToneCls = 'pr-row-failed';
      } else if (stLower === 'refunded') {
        statusText = 'Refunded';
        statusCls = 'st-refunded';
        rowToneCls = 'pr-row-refunded';
      }

      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '-';
      const opeId = row.provider_reference || '-';
      const clientId = row.idempotency_key || '-';
      const shortRechargeId = row.short_id || row.id.replace(/-/g, '').slice(0, 7).toUpperCase();
      const amountFormatted = (Number(amtMinor) / 100).toFixed(2).replace(/\.00$/, '');

      const amtNum = Number(amtMinor || 0n);
      const buyerMarginAmt = (Number(row.margin_minor || 0) / 100).toFixed(2);
      const buyerMarginPct = row.buyer_margin_percent != null && Number(row.buyer_margin_percent) > 0
        ? Number(row.buyer_margin_percent).toFixed(2)
        : (amtNum > 0 && row.margin_minor ? ((Number(row.margin_minor) / amtNum) * 100).toFixed(2) : '0');

      const closingBalVal = payload.closing_balance || payload.closingBalance || (row.closing_balance_minor != null ? (Number(row.closing_balance_minor) / 100).toFixed(2) : '-');
      const supplierBalVal = payload.supplier_balance || payload.api_balance || payload.provider_balance || '-';
      const rfrVal = payload.rfr ?? payload.rfr_count ?? 0;
      const apiName = payload.api_name || payload.apiName || (Array.isArray(payload.routing_attempts) && payload.routing_attempts[0]?.seller_api_name) || 'Admin API';
      const rehitCount = Number(payload.rehit_count || (Array.isArray(payload.routing_attempts) && payload.routing_attempts.length > 1 ? payload.routing_attempts.length - 1 : 0) || 0);
      const modeVal = String(payload.mode || payload.inbound_request?.mode || 'API').toUpperCase();
      const userLabel = row.buyer_business_name || row.buyer_name || row.buyer_username || 'N/A';
      const userHeader = row.buyer_username ? `${row.buyer_username} - ${userLabel}` : userLabel;

      return `
        <tr class="${rowToneCls}" data-order-id="${escapeHtml(row.id)}">
          <td>
            <div class="rid-val" title="Full ID: ${escapeHtml(row.id)}">${escapeHtml(shortRechargeId)}</div>
            ${rehitCount > 0 ? `<span class="rehit-badge">Rehit : ${rehitCount}</span>` : ''}
          </td>
          <td class="dt-cell">
            <div>${escapeHtml(reqTime)}</div>
            <div>${escapeHtml(resTime)}</div>
            <div class="dt-dur">${escapeHtml(durationText)}</div>
          </td>
          <td>
            <div class="usr-name text-truncate" title="${escapeHtml(userHeader)}">${escapeHtml(userHeader)}</div>
          </td>
          <td class="op-cell">${escapeHtml(row.operator_name || row.operator_code || '-')}</td>
          <td class="cir-cell">${escapeHtml(row.circle_name || 'All')}</td>
          <td class="num-cell">${escapeHtml(mobile)}</td>
          <td class="amt-cell">
            <div class="amt-main">${escapeHtml(amountFormatted)}</div>
            <div class="amt-sub">M : ${escapeHtml(buyerMarginAmt)} (${escapeHtml(buyerMarginPct)}%)</div>
            <div class="amt-sub">B : ${escapeHtml(String(closingBalVal))}</div>
          </td>
          <td class="text-center"><span class="st-pill ${statusCls}">${statusText}</span></td>
          <td class="api-cell">
            <span>${escapeHtml(apiName)}</span>
            <i class="fa fa-info-circle api-info-ico" title="${escapeHtml(apiName)} (${escapeHtml(row.operator_code || '')})"></i>
          </td>
          <td class="ids-cell">
            <div class="id-opt" title="Opt ID: ${escapeHtml(opeId)}">O : ${escapeHtml(opeId)}</div>
            <div class="id-sup" title="Supplier ID: ${escapeHtml(supplierId)}">S : ${escapeHtml(supplierId)}</div>
            <div class="id-cli" title="Client ID: ${escapeHtml(clientId)}">C : ${escapeHtml(clientId)}</div>
            <div class="id-bal">Bal : ${escapeHtml(String(supplierBalVal))}</div>
            <div class="id-rfr">RFR : ${escapeHtml(String(rfrVal))}</div>
          </td>
          <td class="text-center mode-cell">${escapeHtml(modeVal)}</td>
        </tr>
      `;
    }).join('');
  }

  async function sendAdminPendingRechargeReportPage(admin, response, searchParams) {
    const filters = parsePendingReportFilters(searchParams);

    const [operatorsRes, usersRes, result] = await Promise.all([
      db.query("SELECT id, operator_name FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC"),
      db.query("SELECT id, username, name, business_name FROM users WHERE deleted_at IS NULL AND role = 'user' ORDER BY id DESC LIMIT 400").catch(() => ({ rows: [] })),
      queryPendingReportOrders(filters),
    ]);

    const tableRows = renderPendingTableRows(result.rows);
    const userDatalistOptions = (usersRes.rows || []).map((u) => {
      const displayVal = u.username || u.business_name || u.name || u.id;
      const labelTxt = `${u.business_name || u.name || 'User'} (${u.username || ''})`;
      return `<option value="${escapeHtml(displayVal)}">${escapeHtml(labelTxt)}</option>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pending Recharge Report - Admin Panel</title>
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/css/icons.css">
  <style>
    ${COMMON_REPORT_CSS}
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
    }
    .pr-shell {
      width: 100%;
      padding: 8px 10px 14px;
    }
    .pr-filter-card {
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.95);
      border-top: 2.5px solid #0284c7;
      border-radius: 13px;
      box-shadow: var(--card-shadow);
      padding: 8px 11px 7px;
      margin-bottom: 8px;
    }
    .pr-filter-grid {
      display: grid;
      grid-template-columns: 1.05fr 1.25fr 1.05fr 1.05fr 1fr 0.75fr auto;
      gap: 7px;
      align-items: end;
    }
    @media (max-width: 1100px) {
      .pr-filter-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
    }
    .pr-btn-group {
      display: flex;
      align-items: center;
      gap: 5px;
      padding-bottom: 0;
    }
    .pr-btn-search {
      width: 30px;
      height: 27px;
      border: 1px solid rgba(2, 132, 199, 0.25);
      border-radius: 8px;
      background: linear-gradient(145deg, #38bdf8 0%, #0284c7 100%);
      color: #ffffff;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 4px 10px -2px rgba(2, 132, 199, 0.36), inset 0 1px 1px rgba(255, 255, 255, 0.5);
    }
    .pr-btn-search:hover { transform: translateY(-1px); color: #fff; }
    .pr-btn-clear {
      width: 30px;
      height: 27px;
      border: 1px solid rgba(225, 29, 72, 0.25);
      border-radius: 8px;
      background: linear-gradient(145deg, #fb7185 0%, #e11d48 100%);
      color: #ffffff !important;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      text-decoration: none !important;
      box-shadow: 0 4px 10px -2px rgba(225, 29, 72, 0.34), inset 0 1px 1px rgba(255, 255, 255, 0.45);
    }
    .pr-btn-clear:hover { transform: translateY(-1px); color: #fff !important; }
    .pr-chk-row {
      display: flex;
      align-items: center;
      gap: 20px;
      margin-top: 7px;
      flex-wrap: wrap;
    }
    .pr-chk-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      font-size: 12px;
      font-weight: 800;
      color: #0f2942;
      cursor: pointer;
      user-select: none;
    }
    .pr-chk-label input {
      width: 14px;
      height: 14px;
      accent-color: #0284c7;
      cursor: pointer;
    }
    .pr-table-card {
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.95);
      border-radius: 13px;
      box-shadow: var(--card-shadow);
      overflow: hidden;
    }
    .pr-row-success { background: linear-gradient(90deg, rgba(220, 252, 231, 0.56) 0%, rgba(236, 253, 245, 0.48) 100%); }
    .pr-row-pending { background: linear-gradient(90deg, rgba(254, 243, 199, 0.54) 0%, rgba(255, 251, 235, 0.46) 100%); }
    .pr-row-failed { background: linear-gradient(90deg, rgba(255, 228, 230, 0.54) 0%, rgba(255, 241, 242, 0.46) 100%); }
    .pr-row-refunded { background: linear-gradient(90deg, rgba(224, 242, 254, 0.54) 0%, rgba(240, 249, 255, 0.46) 100%); }
    .table-recharge tbody tr.pr-row-success:hover { background: rgba(209, 250, 229, 0.78); }
    .table-recharge tbody tr.pr-row-pending:hover { background: rgba(253, 230, 138, 0.55); }
    .table-recharge tbody tr.pr-row-failed:hover { background: rgba(254, 205, 211, 0.6); }
    .table-recharge tbody tr.pr-row-refunded:hover { background: rgba(186, 230, 253, 0.65); }
    .id-bal, .id-rfr {
      font-style: italic;
      font-weight: 700;
      color: #e11d48;
      line-height: 1.25;
    }
  </style>
</head>
<body>
  <div class="pr-shell">
    <!-- Compact Filter Strip -->
    <section class="pr-filter-card" aria-label="Pending Recharge Filters">
      <form method="GET" action="/admin/reports/pending-recharge" id="pendingFilterForm">
        <div class="pr-filter-grid">
          <div class="rr-field">
            <label for="pfApiName">API</label>
            <select id="pfApiName" name="apiName" class="rr-select">
              <option value="">ALL APIS</option>
              <option value="Admin API" ${filters.apiName === 'Admin API' ? 'selected' : ''}>Admin API</option>
              <option value="Admin Recharge API" ${filters.apiName === 'Admin Recharge API' ? 'selected' : ''}>Admin Recharge API</option>
              <option value="Manual" ${filters.apiName === 'Manual' ? 'selected' : ''}>Manual</option>
            </select>
          </div>
          <div class="rr-field">
            <label for="pfUserSearch">User / Client</label>
            <input id="pfUserSearch" type="text" name="userSearch" list="pendingUserClientList" class="rr-input"
                   value="${escapeHtml(filters.userSearch)}" placeholder="Search user by firm name, mobile, email, ...">
            <datalist id="pendingUserClientList">${userDatalistOptions}</datalist>
          </div>
          <div class="rr-field">
            <label for="pfOperator">Operator</label>
            <select id="pfOperator" name="operatorId" class="rr-select">
              <option value="">Select Operator</option>
              ${(operatorsRes.rows || []).map((o) => `<option value="${escapeHtml(o.id)}" ${filters.operatorId === o.id ? 'selected' : ''}>${escapeHtml(o.operator_name)}</option>`).join('')}
            </select>
          </div>
          <div class="rr-field">
            <label for="pfCircle">Circle</label>
            <select id="pfCircle" name="circle" class="rr-select">
              <option value="">Select Circle</option>
              ${CIRCLES.map((c) => `<option value="${escapeHtml(c)}" ${filters.circle === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="rr-field">
            <label for="pfStatus">Status</label>
            <select id="pfStatus" name="status" class="rr-select">
              <option value="">Select Status</option>
              <option value="successful" ${filters.status === 'successful' ? 'selected' : ''}>Success</option>
              <option value="pending" ${filters.status === 'pending' ? 'selected' : ''}>Pending</option>
              <option value="failed" ${filters.status === 'failed' ? 'selected' : ''}>Failure</option>
              <option value="refunded" ${filters.status === 'refunded' ? 'selected' : ''}>Refunded</option>
            </select>
          </div>
          <div class="rr-field">
            <label for="pfAmount">Amount</label>
            <input id="pfAmount" type="number" name="amount" class="rr-input" value="${escapeHtml(filters.amount)}" placeholder="Amount" step="any">
          </div>
          <div class="pr-btn-group">
            <button type="submit" class="pr-btn-search" title="Search Pending Recharges"><i class="fa fa-search"></i></button>
            <a href="/admin/reports/pending-recharge" class="pr-btn-clear" title="Clear Filters"><i class="fa fa-times"></i></a>
          </div>
        </div>
        <div class="pr-chk-row">
          <label class="pr-chk-label">
            <input type="checkbox" id="chkKeepSame" name="keepSame" value="1" ${filters.keepSame ? 'checked' : ''}>
            <span>Keep Same Recharge</span>
          </label>
          <label class="pr-chk-label">
            <input type="checkbox" id="chkStopAutoRefresh">
            <span>Stop Auto Refresh</span>
          </label>
        </div>
      </form>
    </section>

    <!-- Full-Width Table Only -->
    <section class="pr-table-card" aria-label="Pending Recharge Table">
      <div class="table-responsive">
        <table class="table table-hover table-recharge mb-0">
          <thead>
            <tr>
              <th>Recharge ID</th>
              <th>Date &amp; Time</th>
              <th>User Details</th>
              <th>Operator</th>
              <th>Circle</th>
              <th>Number</th>
              <th>Amount</th>
              <th class="text-center">Status</th>
              <th>API</th>
              <th>Opt ID / <span class="hdr-sup">Supplier ID</span> / <span class="hdr-cli">Client ID</span></th>
              <th class="text-center">Mode</th>
            </tr>
          </thead>
          <tbody id="pendingTableBody">
            ${tableRows}
          </tbody>
        </table>
      </div>
    </section>
  </div>

  <script>
    (function () {
      var chkStop = document.getElementById('chkStopAutoRefresh');
      var chkKeep = document.getElementById('chkKeepSame');
      var form = document.getElementById('pendingFilterForm');
      var tbody = document.getElementById('pendingTableBody');

      function collectSeenIds() {
        var rows = tbody ? tbody.querySelectorAll('tr[data-order-id]') : [];
        var ids = [];
        for (var i = 0; i < rows.length; i++) {
          var id = rows[i].getAttribute('data-order-id');
          if (id) ids.push(id);
        }
        return ids;
      }

      function refreshPendingTable() {
        if ((chkStop && chkStop.checked) || !form || !tbody) return;
        var params = new URLSearchParams(new FormData(form));
        if (chkKeep && chkKeep.checked) {
          params.set('keepSame', '1');
          var seen = collectSeenIds();
          if (seen.length) params.set('seenIds', seen.join(','));
        } else {
          params.delete('keepSame');
        }
        fetch('/api/admin/reports/pending-recharge/data?' + params.toString(), {
          credentials: 'same-origin',
          headers: { 'Accept': 'application/json' },
        })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.ok && typeof data.tableRows === 'string') {
              tbody.innerHTML = data.tableRows;
            }
          })
          .catch(function () {});
      }

      setInterval(refreshPendingTable, 10000);
    })();
  </script>
</body>
</html>`;

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(html);
  }

  /**
   * GET /api/admin/reports/pending-recharge/data - 10-Second Auto-Refresh JSON Feed
   */
  async function handleGetPendingRechargeData(request, response, searchParams) {
    const filters = parsePendingReportFilters(searchParams);
    const seenIdsRaw = String(searchParams.get('seenIds') || '').trim();
    const seenIds = seenIdsRaw ? seenIdsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const result = await queryPendingReportOrders(filters, seenIds);
    sendJson(response, 200, {
      ok: true,
      count: result.rows.length,
      tableRows: renderPendingTableRows(result.rows),
    });
  }

  async function getConfiguredLiveRefreshSeconds() {
    if (typeof getGeneralSettings !== 'function') return 10;
    try {
      const gen = await getGeneralSettings();
      const parsed = parseInt(gen?.liveRechargeRefreshSeconds, 10);
      return Number.isFinite(parsed) && parsed >= 2 ? Math.min(300, parsed) : 10;
    } catch (_) {
      return 10;
    }
  }

  /**
   * 3. GET /admin/reports/live-recharge - Live Auto-Refreshing Recharge Report
   * Matches /admin/reports/recharge-report layout directly from the top with NO filters or extra cards above the table,
   * auto-refreshing according to `liveRechargeRefreshSeconds` in General Settings.
   */
  async function sendAdminLiveRechargeReportPage(admin, response) {
    const [refreshSeconds, result] = await Promise.all([
      getConfiguredLiveRefreshSeconds(),
      db.query(`
        SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
               r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
               r.cost_minor, r.buyer_margin_percent,
               r.status, r.idempotency_key, r.provider_reference,
               r.response_payload, r.with_gst,
               r.request_received_at, r.response_at, r.duration_ms,
               r.dispute_status, r.dispute_reason, r.dispute_resolution_note,
               r.created_at, r.updated_at,
               u_buyer.username AS buyer_username, u_buyer.name AS buyer_name,
               u_buyer.business_name AS buyer_business_name
        FROM recharge_orders r
        LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
        ORDER BY r.created_at DESC
        LIMIT 50
      `),
    ]);

    const tableRows = renderTableRows(result.rows);

    const bodyHtml = `
      <div class="rr-wrap" data-live-refresh-seconds="${refreshSeconds}">
        <section class="rr-card-3d" aria-label="Live Recharge Transactions">
          <div class="table-responsive">
            <table class="table table-hover table-recharge mb-0">
              <thead>
                ${renderTableHeaderHtml()}
              </thead>
              <tbody id="rechargeTableBody">
                ${tableRows}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      ${renderModalsHtml()}
    `;

    const html = renderAdminShellPage({
      title: 'Live Recharge Report - Admin Panel',
      activePath: '/admin/reports/live-recharge',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss: COMMON_REPORT_CSS,
      bodyHtml,
      extraScripts: renderScriptsHtml({
        isLive: true,
        includeCoreLibs: false,
        liveRefreshSeconds: refreshSeconds,
      }),
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(html);
  }

  /**
   * 4. GET /api/admin/reports/live-recharge/data - Auto-Refresh API for Live Table
   */
  async function handleGetLiveRechargeData(request, response) {
    const [refreshSeconds, result] = await Promise.all([
      getConfiguredLiveRefreshSeconds(),
      db.query(`
        SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
               r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
               r.cost_minor, r.buyer_margin_percent,
               r.status, r.idempotency_key, r.provider_reference,
               r.response_payload, r.with_gst,
               r.request_received_at, r.response_at, r.duration_ms,
               r.dispute_status, r.dispute_reason, r.dispute_resolution_note,
               r.created_at, r.updated_at,
               u_buyer.username AS buyer_username, u_buyer.name AS buyer_name,
               u_buyer.business_name AS buyer_business_name
        FROM recharge_orders r
        LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
        ORDER BY r.created_at DESC
        LIMIT 50
      `),
    ]);

    const tableRows = renderTableRows(result.rows);
    const nowTime = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });

    sendJson(response, 200, {
      ok: true,
      refreshSeconds,
      tableRows,
      lastUpdated: nowTime,
    });
  }

  /**
   * Helper to stream CSV
   */
  function streamCsv(rows, response, filenamePrefix) {
    const csvHeader = [
      'Recharge ID',
      'Date Time (IST)',
      'Duration (Sec)',
      'Buyer Name',
      'Buyer ID',
      'Buyer Margin (%)',
      'Buyer Margin (INR)',
      'Operator',
      'Circle',
      'Mobile Number',
      'Amount',
      'Status',
      'Ope ID',
      'Supplier ID',
      'Client ID',
      'Dispute Status',
    ].join(',') + '\r\n';

    const csvRows = rows.map((row) => {
      let mobile = row.mobile_number || '';
      if (!mobile && row.mobile_ciphertext && decryptMobile) {
        try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = 'Hidden'; }
      }
      const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
      let durationSec = '1.0s';
      if (payload.duration_ms) {
        durationSec = (Number(payload.duration_ms) / 1000).toFixed(1) + 's';
      } else if (row.updated_at && row.created_at) {
        const diffMs = Math.max(500, new Date(row.updated_at).getTime() - new Date(row.created_at).getTime());
        durationSec = (diffMs / 1000).toFixed(1) + 's';
      }
      const supplierId = payload.supplierTxnId || payload.txnid || payload.operatorTxnId || '';
      const opeId = row.provider_reference || '';
      const amountFormatted = (Number(row.amount_minor || 0) / 100).toFixed(2);

      const bMarginAmt = (Number(row.margin_minor || 0) / 100).toFixed(2);
      const bMarginPct = row.buyer_margin_percent != null && Number(row.buyer_margin_percent) > 0
        ? Number(row.buyer_margin_percent).toFixed(2)
        : (row.amount_minor > 0 && row.margin_minor ? ((Number(row.margin_minor) / Number(row.amount_minor)) * 100).toFixed(2) : '0.00');

      const sanitize = (val) => `"${String(val || '').replace(/"/g, '""')}"`;

      return [
        sanitize('RCH-' + row.id.slice(0, 8).toUpperCase()),
        sanitize(formatDateTime(row.created_at)),
        sanitize(durationSec),
        sanitize(row.buyer_name || row.buyer_username || ''),
        sanitize(row.user_id),
        sanitize(bMarginPct + '%'),
        sanitize(bMarginAmt),
        sanitize(row.operator_name || row.operator_code || ''),
        sanitize(row.circle_name || 'All'),
        sanitize(mobile),
        sanitize(amountFormatted),
        sanitize(row.status.toUpperCase()),
        sanitize(opeId),
        sanitize(supplierId),
        sanitize(row.idempotency_key || ''),
        sanitize(row.dispute_status || 'none'),
      ].join(',');
    }).join('\r\n');

    response.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filenamePrefix}-${getTodayString()}.csv"`,
      'cache-control': 'no-store',
    });
    response.end(csvHeader + csvRows);
  }

  /**
   * POST /api/admin/recharge-report/mark-failed - Fail a successful recharge and refund buyer
   */
  async function handleMarkFailed(request, response, input, admin) {
    const orderId = String(input.orderId || '').trim();
    const reason = String(input.reason || 'Failed by Administrator').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const orderRes = await client.query(
        `SELECT id, user_id, amount_minor, cost_minor, margin_minor,
                mobile_number, status, idempotency_key, response_payload
         FROM recharge_orders
         WHERE id = $1 FOR UPDATE`,
        [orderId],
      );
      if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
      const order = orderRes.rows[0];

      if (order.status !== 'successful' && order.status !== 'pending' && order.status !== 'processing') {
        throw httpError('Only successful or pending transactions can be marked as failed.', 400);
      }

      const buyerId = order.user_id;
      // Check if buyer margin was already credited
      const marginEntryRes = await client.query(
        "SELECT 1 FROM wallet_entries WHERE (idempotency_key = $1 OR idempotency_key = $2) LIMIT 1",
        [`rech_comm_${order.idempotency_key}`, `cb_comm_${order.id}`],
      );
      const marginWasCredited = marginEntryRes.rowCount > 0 || order.status === 'successful';
      const refundAmountMinor = marginWasCredited
        ? BigInt(order.cost_minor || order.amount_minor || '0')
        : BigInt(order.amount_minor || '0');

      // Credit refund to User's unified wallet
      const buyerWalletRes = await client.query(
        "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
        [buyerId],
      );
      if (!buyerWalletRes.rowCount) throw httpError('Buyer wallet not found.', 404);
      const buyerWallet = buyerWalletRes.rows[0];

      const newBuyerBal = BigInt(buyerWallet.balance_minor || 0) + refundAmountMinor;
      await client.query(
        "UPDATE wallets SET balance_minor = $1, updated_at = now() WHERE id = $2",
        [newBuyerBal, buyerWallet.id],
      );

      await client.query(
        `INSERT INTO wallet_entries (
           wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description
         ) VALUES (
           $1, $2, $3, 'refund', 'admin_failed_refund', $4, $5, $6
         ) ON CONFLICT (wallet_id, idempotency_key) DO NOTHING`,
        [
          buyerWallet.id, buyerId, refundAmountMinor, order.id,
          `adm_fail_ref_${order.id}`, `Refund for Failed Recharge (${order.mobile_number || ''})`,
        ],
      );

      // Update order status to failed / refunded
      const updatedPayload = typeof order.response_payload === 'object' && order.response_payload !== null
        ? order.response_payload
        : {};
      updatedPayload.admin_failed_by = admin.id;
      updatedPayload.admin_failed_at = new Date().toISOString();
      updatedPayload.admin_failed_reason = reason;

      await client.query(
        `UPDATE recharge_orders
         SET status = 'failed', dispute_status = 'accepted', dispute_resolution_note = $1,
             response_payload = $2, updated_at = now()
         WHERE id = $3`,
        [reason, JSON.stringify(updatedPayload), order.id],
      );

      await client.query('COMMIT');

      if (typeof dispatchBuyerCallback === 'function') {
        try {
          const infoRes = await db.query(
            `SELECT r.id, r.idempotency_key, r.operator_code, r.mobile_number, r.amount_minor,
                    u.callback_url, COALESCE(w.balance_minor, 0) AS balance_minor
             FROM recharge_orders r
             JOIN users u ON u.id = r.user_id
             LEFT JOIN wallets w ON w.user_id = r.user_id AND w.currency = 'INR'
             WHERE r.id = $1 LIMIT 1`,
            [order.id],
          );
          if (infoRes.rowCount > 0 && infoRes.rows[0].callback_url) {
            const inf = infoRes.rows[0];
            dispatchBuyerCallback({
              callbackUrl: inf.callback_url,
              payload: {
                status: 'FAILURE',
                recharge_id: inf.id,
                txnId: inf.id,
                ref_id: inf.idempotency_key,
                refId: inf.idempotency_key,
                operator: inf.operator_code || '',
                operatorCode: inf.operator_code || '',
                operatorId: '',
                number: inf.mobile_number || '',
                amount: (Number(inf.amount_minor || 0) / 100).toFixed(2),
                buyer_margin: '0.00',
                balance: (Number(inf.balance_minor || 0) / 100).toFixed(2),
                statuscode: '2',
                message: reason || 'Failed by Administrator',
              },
            }).catch(() => {});
          }
        } catch (_) {}
      }

      sendJson(response, 200, { ok: true, message: 'Transaction marked as failed and buyer wallet refunded successfully.' });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * POST /api/admin/recharge-report/mark-success - Manually approve a pending recharge and credit buyer margin
   */
  async function handleMarkSuccess(request, response, input, admin) {
    const orderId = String(input.orderId || '').trim();
    const opeIdInput = String(input.opeId || '').trim();
    const reason = String(input.reason || 'Marked Success by Administrator').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);

    const client = await db.connect();
    let finalBalanceMinor = 0n;
    let marginMinor = 0n;
    let order = null;
    let finalOpeId = '';

    try {
      await client.query('BEGIN');
      const orderRes = await client.query(
        `SELECT id, user_id, amount_minor, cost_minor, margin_minor, buyer_margin_percent,
                operator_code, mobile_number, status, idempotency_key, provider_reference, response_payload
         FROM recharge_orders
         WHERE id = $1 FOR UPDATE`,
        [orderId],
      );
      if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
      order = orderRes.rows[0];

      const st = String(order.status || '').toLowerCase();
      if (!['pending', 'processing', 'in_process'].includes(st)) {
        throw httpError('Only pending transactions can be marked as success.', 400);
      }

      marginMinor = BigInt(order.margin_minor || '0');
      const amtMinor = BigInt(order.amount_minor || '0');
      if (marginMinor === 0n && Number(order.buyer_margin_percent || 0) > 0 && amtMinor > 0n) {
        marginMinor = BigInt(Math.round(Number(amtMinor) * (Number(order.buyer_margin_percent) / 100.0)));
        if (marginMinor > amtMinor) marginMinor = amtMinor;
      }

      const buyerWalletRes = await client.query(
        "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
        [order.user_id],
      );
      if (!buyerWalletRes.rowCount) throw httpError('Buyer wallet not found.', 404);
      const buyerWallet = buyerWalletRes.rows[0];
      finalBalanceMinor = BigInt(buyerWallet.balance_minor || 0);

      const commCheck = await client.query(
        'SELECT 1 FROM wallet_entries WHERE (idempotency_key = $1 OR idempotency_key = $2) LIMIT 1',
        [`rech_comm_${order.idempotency_key}`, `cb_comm_${order.id}`],
      );
      if (!commCheck.rowCount && marginMinor > 0n) {
        finalBalanceMinor += marginMinor;
        await client.query(
          'UPDATE wallets SET balance_minor = $1, updated_at = now() WHERE id = $2',
          [finalBalanceMinor, buyerWallet.id],
        );
        await client.query(
          `INSERT INTO wallet_entries (
             wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description
           ) VALUES ($1, $2, $3, 'credit', 'buyer_margin', $4, $5, $6)
           ON CONFLICT (wallet_id, idempotency_key) DO NOTHING`,
          [
            buyerWallet.id,
            order.user_id,
            marginMinor,
            order.id,
            `cb_comm_${order.id}`,
            `Manual Success Margin (${order.mobile_number || ''})`,
          ],
        );
      }

      finalOpeId = opeIdInput || order.provider_reference || 'MANUAL SUCCESS';
      const updatedPayload = typeof order.response_payload === 'object' && order.response_payload !== null
        ? { ...order.response_payload }
        : {};
      updatedPayload.admin_success_by = admin.id;
      updatedPayload.admin_success_at = new Date().toISOString();
      updatedPayload.admin_success_reason = reason;
      updatedPayload.operatorTxnId = finalOpeId;

      await client.query(
        `UPDATE recharge_orders
         SET status = 'successful',
             provider_reference = $1,
             margin_minor = $2,
             cost_minor = $3,
             response_payload = $4::jsonb,
             updated_at = now()
         WHERE id = $5`,
        [
          finalOpeId,
          marginMinor,
          amtMinor > marginMinor ? amtMinor - marginMinor : amtMinor,
          JSON.stringify(updatedPayload),
          order.id,
        ],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (typeof dispatchBuyerCallback === 'function' && order) {
      try {
        const uRes = await db.query('SELECT callback_url FROM users WHERE id = $1 LIMIT 1', [order.user_id]);
        const cbUrl = uRes.rows[0]?.callback_url;
        if (cbUrl) {
          const amtNum = Number(order.amount_minor || 0);
          const pctStr = amtNum > 0 && marginMinor > 0n
            ? ((Number(marginMinor) / amtNum) * 100).toFixed(2)
            : Number(order.buyer_margin_percent || 0).toFixed(2);
          dispatchBuyerCallback({
            callbackUrl: cbUrl,
            payload: {
              status: 'SUCCESS',
              recharge_id: order.id,
              txnId: order.id,
              ref_id: order.idempotency_key,
              refId: order.idempotency_key,
              operator: order.operator_code || '',
              operatorCode: order.operator_code || '',
              operatorId: finalOpeId,
              number: order.mobile_number || '',
              amount: (amtNum / 100).toFixed(2),
              buyer_margin: pctStr,
              balance: (Number(finalBalanceMinor) / 100).toFixed(2),
              statuscode: '0',
              message: reason || 'Transaction Successful',
            },
          }).catch(() => {});
        }
      } catch (_) {}
    }

    sendJson(response, 200, { ok: true, message: 'Pending recharge marked as Success successfully.', opeId: finalOpeId });
  }

  /**
   * POST /api/admin/recharge-report/update-ope-id - Update operator reference ID
   */
  async function handleUpdateOpeId(request, response, input) {
    const orderId = String(input.orderId || '').trim();
    const opeId = String(input.opeId || '').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);

    const updateRes = await db.query(
      `UPDATE recharge_orders
       SET provider_reference = $1, updated_at = now()
       WHERE id = $2 RETURNING id, provider_reference`,
      [opeId || null, orderId],
    );

    if (!updateRes.rowCount) throw httpError('Transaction not found.', 404);
    sendJson(response, 200, { ok: true, message: 'Operator ID updated successfully.', opeId });
  }

  /**
   * POST /api/admin/recharge-report/resend-callback - Resend callback webhook to buyer
   */
  async function handleResendCallback(request, response, input) {
    const orderId = String(input.orderId || '').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);

    const orderRes = await db.query(
      `SELECT r.id, r.user_id, r.status, r.idempotency_key, r.operator_code, r.mobile_number,
              r.amount_minor, r.provider_reference, r.response_payload, u.callback_url
       FROM recharge_orders r
       JOIN users u ON u.id = r.user_id
       WHERE r.id = $1`,
      [orderId],
    );

    if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
    const order = orderRes.rows[0];

    if (!order.callback_url) {
      throw httpError('Buyer has not configured a Callback URL in their Settings.', 400);
    }

    let urlObj;
    try {
      urlObj = await assertSafePublicUrl(order.callback_url);
    } catch (urlErr) {
      await db.query(
        `UPDATE recharge_orders
         SET callback_status = 'failed',
             callback_attempts = callback_attempts + 1,
             callback_last_sent_at = now(),
             callback_response = $1
         WHERE id = $2`,
        [`SSRF Blocked: ${urlErr.message}`, orderId],
      ).catch(() => {});
      throw httpError(`Callback URL is unsafe or private: ${urlErr.message}`, 400);
    }

    const payload = {
      status: order.status === 'successful' ? 'SUCCESS' : (order.status === 'pending' ? 'PENDING' : 'FAILURE'),
      recharge_id: order.id,
      ref_id: order.idempotency_key,
      operator: order.operator_code || '',
      number: order.mobile_number || '',
      amount: (Number(order.amount_minor) / 100).toFixed(2),
      buyer_margin: (order.amount_minor && Number(order.amount_minor) > 0 && order.margin_minor)
        ? ((Number(order.margin_minor) / Number(order.amount_minor)) * 100).toFixed(2)
        : '0.00',
      opt_id: order.provider_reference || '',
      statuscode: order.status === 'successful' ? '0' : (order.status === 'pending' ? '1' : '2'),
    };

    try {
      let cbRes = await fetch(urlObj.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Exchange-Recharge-Engine/1.0',
          'x-exchange-event': 'recharge.status_update',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });

      let resText = await cbRes.text().catch(() => '');

      if (cbRes.status === 405) {
        // Fallback to GET for legacy endpoints
        const getUrlObj = new URL(urlObj.toString());
        for (const [k, v] of Object.entries(payload)) {
          if (v !== undefined && v !== null) {
            getUrlObj.searchParams.set(k, String(v));
          }
        }
        cbRes = await fetch(getUrlObj.toString(), {
          method: 'GET',
          headers: { 'user-agent': 'Exchange-Recharge-Engine/1.0' },
          signal: AbortSignal.timeout(10000),
        });
        resText = await cbRes.text().catch(() => '');
      }

      const isDelivered = cbRes.status >= 200 && cbRes.status < 300;
      await db.query(
        `UPDATE recharge_orders
         SET callback_status = $1,
             callback_attempts = callback_attempts + 1,
             callback_last_sent_at = now(),
             callback_response = $2
         WHERE id = $3`,
        [isDelivered ? 'delivered' : 'failed', `HTTP ${cbRes.status}: ${resText.slice(0, 200)}`, order.id],
      );

      sendJson(response, 200, {
        ok: true,
        message: `Callback sent to ${order.callback_url} (HTTP ${cbRes.status} ${cbRes.statusText})`,
      });
    } catch (cbErr) {
      await db.query(
        `UPDATE recharge_orders
         SET callback_status = 'failed',
             callback_attempts = callback_attempts + 1,
             callback_last_sent_at = now(),
             callback_response = $1
         WHERE id = $2`,
        [`Error: ${cbErr.message}`, order.id],
      ).catch(() => {});
      throw httpError(`Callback delivery failed: ${cbErr.message}`, 502);
    }
  }

  /**
   * GET /api/admin/recharge-report/log - Retrieve complete raw log for a transaction
   */
  async function handleGetLog(request, response, url) {
    const orderId = String(url.searchParams.get('orderId') || url.searchParams.get('rechargeId') || '').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);

    const orderRes = await db.query(
      `SELECT r.id, r.user_id, r.mobile_number, r.mobile_ciphertext,
              r.operator_name, r.operator_code, r.circle_name, r.amount_minor, r.margin_minor,
              r.cost_minor, r.status, r.idempotency_key, r.provider_reference,
              r.response_payload, r.with_gst, r.dispute_status, r.dispute_reason, r.dispute_resolution_note,
              r.dispute_created_at, r.dispute_resolved_at,
              r.callback_status, r.callback_response, r.callback_last_sent_at,
              r.created_at, r.updated_at,
              u_buyer.username AS buyer_username, u_buyer.name AS buyer_name, u_buyer.callback_url AS buyer_callback_url
       FROM recharge_orders r
       LEFT JOIN users u_buyer ON u_buyer.id = r.user_id
       WHERE r.id::text = $1 OR r.idempotency_key = $1 OR r.provider_reference = $1`,
      [orderId],
    );

    if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
    const row = orderRes.rows[0];

    let mobile = row.mobile_number || '';
    if (!mobile && row.mobile_ciphertext && decryptMobile) {
      try { mobile = decryptMobile(row.mobile_ciphertext); } catch (_) { mobile = '••••••••••'; }
    }

    const payload = typeof row.response_payload === 'object' && row.response_payload !== null ? row.response_payload : {};
    let durationSec = '0.0s';
    if (payload.duration_ms) {
      durationSec = (Number(payload.duration_ms) / 1000).toFixed(1) + 's';
    } else if (row.updated_at && row.created_at) {
      const diffMs = Math.max(0, new Date(row.updated_at).getTime() - new Date(row.created_at).getTime());
      durationSec = (diffMs / 1000).toFixed(1) + 's';
    }

    const amountFormatted = (Number(row.amount_minor || 0) / 100).toFixed(2);
    const systemRechargeId = 'RCH-' + row.id.slice(0, 8).toUpperCase();
    const shortRechargeId = row.provider_reference || row.id.replace(/-/g, '').slice(0, 8).toUpperCase();

    // Check if recharge_order_logs has explicit database records
    let logsDbRes = { rowCount: 0, rows: [] };
    try {
      logsDbRes = await db.query(
        `SELECT id, recharge_id, client_id, log_type, url, request_data, response_data,
                request_time, response_time, status, attempt_num, created_at
         FROM recharge_order_logs
         WHERE order_id = $1
         ORDER BY created_at ASC`,
        [row.id],
      );
    } catch (_) {}

    // Extract Inbound & Routing information
    const inboundReq = payload.inbound_request || {};
    const routingAttempts = Array.isArray(payload.routing_attempts) ? payload.routing_attempts : [];
    const firstAttempt = routingAttempts[0] || {};
    const buyerName = row.buyer_name || row.buyer_username || 'Buyer';
    const buyerUsername = row.buyer_username || 'user';
    const providerName = firstAttempt.api_name || firstAttempt.provider_name || 'Admin Recharge API';
    const providerUsername = 'admin-api';

    const inboundReqUrl = inboundReq.url
      ? (inboundReq.url.startsWith('http') ? inboundReq.url : `/webservices/api/recharge${inboundReq.url}`)
      : `/webservices/api/recharge?username=${row.buyer_username || '****'}&number=${mobile}&operator=${row.operator_code || 'AT'}&amount=${amountFormatted}&ref_id=${row.idempotency_key || '-'}`;

    const inboundParams = inboundReq.params || {
      number: mobile,
      amount: amountFormatted,
      operator: row.operator_code || row.operator_name || 'AT',
      ref_id: row.idempotency_key || '-',
      circle: row.circle_name || 'All',
    };

    const outboundTargetUrl = firstAttempt.target_url || payload.targetUrl || 'Admin Recharge Gateway';
    const outboundRequestData = firstAttempt.request_data || '';

    const providerRawResp = typeof firstAttempt.raw_response === 'string'
      ? firstAttempt.raw_response
      : (firstAttempt.raw_response ? JSON.stringify(firstAttempt.raw_response, null, 2) : (payload.error || payload.message || 'No provider response recorded'));

    const buyerOutgoingResp = JSON.stringify({
      status: row.status === 'successful' ? 'SUCCESS' : (row.status === 'pending' ? 'PENDING' : 'FAILURE'),
      errorcode: row.status === 'successful' ? '0' : (row.status === 'pending' ? '0' : '160'),
      message: row.status === 'successful' ? 'Recharge Request Accepted Successfully' : (row.status === 'pending' ? 'Recharge Request Submitted (Pending Provider Status)' : (payload.message || payload.error || 'Recharge request failed')),
      recharge_id: shortRechargeId,
      ref_id: row.idempotency_key || '',
      operator: row.operator_code || '',
      number: mobile,
      amount: amountFormatted,
      buyer_margin: row.amount_minor && Number(row.amount_minor) > 0 && row.margin_minor ? ((Number(row.margin_minor) / Number(row.amount_minor)) * 100).toFixed(2) : '0.00',
      opt_id: row.provider_reference || '',
      closing_balance: 'Restored / Deducted',
      time: formatDateTime(row.response_at || row.updated_at || row.created_at),
    }, null, 2);

    const lifecycle = [
      {
        step: 1,
        title: `1. Request Received from Buyer`,
        party: buyerName,
        party_username: buyerUsername,
        party_role: 'Buyer',
        badge: 'badge-primary',
        time: formatDateTime(inboundReq.received_at || row.request_received_at || row.created_at),
        method: inboundReq.method || 'GET',
        ip: inboundReq.ip || '-',
        url: inboundReqUrl,
        data: typeof inboundParams === 'object' ? JSON.stringify(inboundParams, null, 2) : String(inboundParams),
        summary: `Mobile: ${mobile} | Amount: ₹${amountFormatted} | Operator: ${row.operator_name || row.operator_code} | Ref ID: ${row.idempotency_key}`,
        status: 'RECEIVED',
      },
      {
        step: 2,
        title: `2. Forwarded to Admin Recharge API`,
        party: providerName,
        party_username: providerUsername,
        party_role: 'Provider API',
        badge: 'badge-info',
        time: formatDateTime(firstAttempt.timestamp || row.request_received_at || row.created_at),
        method: 'GET',
        url: outboundTargetUrl,
        data: outboundRequestData || '-',
        summary: `API: ${providerName} | Target URL Dispatched`,
        status: 'DISPATCHED',
      },
      {
        step: 3,
        title: `3. Provider API Response`,
        party: providerName,
        party_username: providerUsername,
        party_role: 'Provider API',
        badge: firstAttempt.status === 'SUCCESS' ? 'badge-success' : (firstAttempt.status === 'PENDING' ? 'badge-warning' : 'badge-danger'),
        time: formatDateTime(new Date(new Date(firstAttempt.timestamp || row.created_at).getTime() + (Number(firstAttempt.latency_ms) || 1000))),
        latency_ms: firstAttempt.latency_ms || payload.duration_ms || 0,
        latency_formatted: ((Number(firstAttempt.latency_ms || payload.duration_ms || 0)) / 1000).toFixed(1) + 's',
        status: (firstAttempt.status || (row.status === 'successful' ? 'SUCCESS' : (row.status === 'pending' ? 'PENDING' : 'FAILURE'))).toUpperCase(),
        opt_id: firstAttempt.operator_txnid || row.provider_reference || '',
        supplier_txnid: firstAttempt.supplier_txnid || '',
        url: outboundTargetUrl,
        data: providerRawResp,
        summary: firstAttempt.message || (firstAttempt.status === 'SUCCESS' ? 'Success' : (payload.error || 'Completed')),
      },
      {
        step: 4,
        title: `4. Final Response to Buyer`,
        party: buyerName,
        party_username: buyerUsername,
        party_role: 'Buyer',
        badge: row.status === 'successful' ? 'badge-success' : (row.status === 'pending' ? 'badge-warning' : 'badge-danger'),
        time: formatDateTime(row.response_at || row.updated_at || row.created_at),
        duration: durationSec,
        http_code: row.status === 'successful' || row.status === 'pending' ? '200 OK' : '400 Bad Request',
        status: (row.status === 'successful' ? 'SUCCESS' : (row.status === 'pending' ? 'PENDING' : 'FAILURE')),
        url: inboundReqUrl,
        data: buyerOutgoingResp,
        summary: `Final Status: ${(row.status || '').toUpperCase()} | Ref: ${row.idempotency_key} | Duration: ${durationSec}`,
      },
    ];

    if (row.callback_status || row.callback_last_sent_at) {
      lifecycle.push({
        step: 5,
        title: `5. Callback Delivered to Buyer`,
        party: buyerName,
        party_username: buyerUsername,
        party_role: 'Webhook',
        badge: row.callback_status === 'delivered' ? 'badge-success' : 'badge-warning',
        time: formatDateTime(row.callback_last_sent_at || row.updated_at),
        url: row.buyer_callback_url || '-',
        data: row.callback_response || 'Callback Delivered',
        summary: `Status: ${row.callback_status || 'delivered'} | Attempts: ${row.callback_attempts || 1}`,
      });
    }

    let waterfall = [];

    if (logsDbRes.rowCount > 0) {
      waterfall = logsDbRes.rows.map((entry) => ({
        recharge_id: entry.recharge_id || shortRechargeId,
        client_id: entry.client_id || (entry.log_type === 'Request' ? row.idempotency_key : ''),
        log_type: entry.log_type,
        req_time: formatDateTime(entry.request_time || entry.created_at),
        resp_time: formatDateTime(entry.response_time || entry.created_at),
        url: entry.url || '-',
        request_data: entry.request_data || '-',
        response_data: entry.response_data || '-',
        status: entry.status || row.status,
      }));
    } else {
      waterfall.push({
        recharge_id: shortRechargeId,
        client_id: row.idempotency_key || '-',
        log_type: 'Request',
        req_time: formatDateTime(inboundReq.received_at || row.created_at),
        resp_time: formatDateTime(row.updated_at || row.created_at),
        url: inboundReqUrl,
        request_data: typeof inboundParams === 'object' ? JSON.stringify(inboundParams) : String(inboundParams),
        response_data: buyerOutgoingResp,
        status: row.status,
      });

      if (routingAttempts.length > 0) {
        routingAttempts.forEach((att, aIdx) => {
          const attemptReqTime = formatDateTime(att.timestamp || row.created_at);
          const attemptRespTime = formatDateTime(new Date(new Date(att.timestamp || row.created_at).getTime() + (Number(att.latency_ms) || 1000)));
          const attUrl = att.target_url || outboundTargetUrl;
          const attReqData = att.request_data || outboundRequestData || '-';
          const attRespData = typeof att.raw_response === 'string'
            ? att.raw_response
            : (att.raw_response ? JSON.stringify(att.raw_response) : providerRawResp);

          waterfall.push({
            recharge_id: shortRechargeId,
            client_id: '',
            log_type: aIdx === 0 ? 'SupplierRequest' : `SupplierRequest (Attempt ${aIdx + 1} / Rehit)`,
            req_time: attemptReqTime,
            resp_time: attemptRespTime,
            url: attUrl,
            request_data: attReqData,
            response_data: attRespData,
            status: att.status || row.status,
          });
        });
      } else {
        waterfall.push({
          recharge_id: shortRechargeId,
          client_id: '',
          log_type: 'SupplierRequest',
          req_time: formatDateTime(firstAttempt.timestamp || row.created_at),
          resp_time: formatDateTime(new Date(new Date(firstAttempt.timestamp || row.created_at).getTime() + (Number(firstAttempt.latency_ms) || 1000))),
          url: outboundTargetUrl,
          request_data: outboundRequestData || '-',
          response_data: providerRawResp,
          status: firstAttempt.status || row.status,
        });
      }

      if (row.callback_status || row.callback_last_sent_at) {
        waterfall.push({
          recharge_id: shortRechargeId,
          client_id: row.idempotency_key || '',
          log_type: 'Callback',
          req_time: formatDateTime(row.callback_last_sent_at || row.updated_at),
          resp_time: formatDateTime(row.callback_last_sent_at || row.updated_at),
          url: row.buyer_callback_url || '-',
          request_data: JSON.stringify({
            status: row.status,
            number: mobile,
            amount: amountFormatted,
            ref_id: row.idempotency_key,
            opt_id: row.provider_reference || '',
          }),
          response_data: row.callback_response || 'HTTP 200 OK - Callback Delivered',
          status: row.callback_status || 'delivered',
        });
      }
    }

    sendJson(response, 200, {
      ok: true,
      log: {
        id: row.id,
        idempotency_key: row.idempotency_key,
        mobile,
        operator_name: row.operator_name,
        operator_code: row.operator_code,
        amount_minor: row.amount_minor,
        status: row.status,
        provider_reference: row.provider_reference,
        buyer_username: row.buyer_username,
        buyer_name: row.buyer_name,
        created_at: formatDateTime(row.created_at),
        updated_at: formatDateTime(row.updated_at),
        duration_sec: durationSec,
        response_payload: payload,
      },
      lifecycle,
      waterfall,
    });
  }

  /**
   * POST /api/admin/recharge-report/raise-dispute - Record admin dispute
   */
  async function handleRaiseDispute(request, response, input, admin) {
    const orderId = String(input.orderId || '').trim();
    const reason = String(input.reason || '').trim();
    if (!orderId) throw httpError('Order ID is required.', 400);
    if (!reason) throw httpError('Dispute reason is required.', 400);

    const orderRes = await db.query(
      'SELECT id, user_id, status FROM recharge_orders WHERE id = $1',
      [orderId],
    );
    if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
    const order = orderRes.rows[0];

    const dispCode = 'DSP-' + order.id.slice(0, 8).toUpperCase();
    await db.query(
      `UPDATE recharge_orders
       SET dispute_status = 'pending', dispute_reason = $1, dispute_created_at = now(), updated_at = now()
       WHERE id = $2`,
      [reason, order.id],
    );

    await db.query(
      `INSERT INTO recharge_disputes (
         order_id, buyer_id, dispute_code, reason, status, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'pending', now(), now())
       ON CONFLICT DO NOTHING`,
      [order.id, order.user_id, dispCode, reason],
    ).catch(() => {});

    sendJson(response, 200, { ok: true, message: 'Dispute recorded successfully.', disputeCode: dispCode });
  }

  return {
    sendAdminRechargeReportPage,
    sendAdminPendingRechargeReportPage,
    handleGetPendingRechargeData,
    sendAdminLiveRechargeReportPage,
    handleGetLiveRechargeData,
    handleMarkFailed,
    handleMarkSuccess,
    handleUpdateOpeId,
    handleResendCallback,
    handleGetLog,
    handleRaiseDispute,
  };
};
