'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const ALLOWED_SERVICES = [
  'Mobile Recharge',
  'DTH',
  'Postpaid',
  'Electricity',
  'Gas',
  'Water',
  'Broadband',
  'Insurance',
  'FASTag',
  'Other',
];

module.exports = function createAdminShowOperatorsPage({ db, formatMinorUnits }) {
  async function sendAdminShowOperatorsPage(admin, response, searchParams) {
    const service = searchParams.get('service') || '';
    const search = String(searchParams.get('search') || '').trim().slice(0, 100);
    const pageSize = ['10', '25', '50', '100', '500'].includes(searchParams.get('limit')) ? searchParams.get('limit') : '10';
    if (service && !ALLOWED_SERVICES.includes(service)) throw Object.assign(new Error('Invalid Service Type.'), { statusCode: 400 });

    await db.query(`
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS check_r_offer BOOLEAN DEFAULT false;
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS heavy_refresh BOOLEAN DEFAULT false;
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS edit_amount BOOLEAN DEFAULT false;
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS api_status TEXT DEFAULT 'active';
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS retail_status TEXT DEFAULT 'active';
      ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS traffic_status TEXT DEFAULT 'START';
    `).catch(() => {});

    const values = [];
    const conditions = ['deleted_at IS NULL'];
    if (service) { values.push(service); conditions.push(`service_type = $${values.length}`); }
    if (search) { values.push(`%${search}%`); conditions.push(`(operator_name ILIKE $${values.length} OR operator_code ILIKE $${values.length})`); }
    values.push(Number(pageSize));

    const result = await db.query(
      `SELECT id, operator_name, service_type, operator_code, minimum_amount_minor, maximum_amount_minor,
              stop_amounts_minor, operator_number_length, status, created_at,
              minimum_margin_percent, maximum_margin_percent,
              COALESCE(api_status, status, 'active') AS api_status,
              COALESCE(retail_status, status, 'active') AS retail_status,
              COALESCE(traffic_status, 'START') AS traffic_status
       FROM operator_definitions WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC LIMIT $${values.length}`,
      values,
    );

    const rows = result.rows.map((operator, index) => {
      const minMargin = operator.minimum_margin_percent != null ? Number(operator.minimum_margin_percent).toFixed(2) : '0.00';
      const maxMargin = operator.maximum_margin_percent != null ? Number(operator.maximum_margin_percent).toFixed(2) : '100.00';
      const minAmt = String(formatMinorUnits(operator.minimum_amount_minor)).replace(/\.00$/, '');
      const maxAmt = String(formatMinorUnits(operator.maximum_amount_minor)).replace(/\.00$/, '');
      const editData = escapeHtml(JSON.stringify({
        id: operator.id,
        operatorName: operator.operator_name,
        serviceType: operator.service_type,
        operatorCode: operator.operator_code,
        minimumAmount: formatMinorUnits(operator.minimum_amount_minor),
        maximumAmount: formatMinorUnits(operator.maximum_amount_minor),
        stopAmounts: (operator.stop_amounts_minor || []).map(formatMinorUnits).join(', '),
        operatorNumberLength: operator.operator_number_length || '',
        minimumMarginPercent: minMargin,
        maximumMarginPercent: maxMargin,
      }));
      const st = operator.status === 'active' ? 'active' : 'inactive';
      const apiSt = (operator.api_status || st) === 'active' ? 'active' : 'inactive';
      const retSt = (operator.retail_status || st) === 'active' ? 'active' : 'inactive';
      const trafficSt = String(operator.traffic_status || 'START').toUpperCase() === 'STOP' ? 'STOP' : 'START';

      return `<tr>
        <td class="ol-sr">${index + 1}</td>
        <td>
          <div class="ol-op-cell">
            <img src="/api/operator-logo/${operator.id}" alt="${escapeHtml(operator.operator_name)}" class="operator-avatar" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'">
            <span class="operator-avatar ol-fallback" style="display:none;">${escapeHtml(operator.operator_name.trim().slice(0, 2).toUpperCase())}</span>
            <strong class="ol-op-name">${escapeHtml(operator.operator_name)}</strong>
          </div>
        </td>
        <td><span class="operator-code">${escapeHtml(operator.operator_code)}</span></td>
        <td><span class="service-badge">${escapeHtml(operator.service_type)}</span></td>
        <td class="ol-num">₹${escapeHtml(minAmt)}</td>
        <td class="ol-num">₹${escapeHtml(maxAmt)}</td>
        <td><span class="ol-margin-chip">${minMargin}% - ${maxMargin}%</span></td>
        <td>
          <select class="ol-status-select" data-op-field="status" data-op-id="${operator.id}" aria-label="Status">
            <option value="active"${st === 'active' ? ' selected' : ''}>Active</option>
            <option value="inactive"${st === 'inactive' ? ' selected' : ''}>Inactive</option>
          </select>
        </td>
        <td>
          <select class="ol-status-select" data-op-field="apiStatus" data-op-id="${operator.id}" aria-label="API Status">
            <option value="active"${apiSt === 'active' ? ' selected' : ''}>Active</option>
            <option value="inactive"${apiSt === 'inactive' ? ' selected' : ''}>Inactive</option>
          </select>
        </td>
        <td>
          <select class="ol-status-select" data-op-field="retailStatus" data-op-id="${operator.id}" aria-label="Retail Status">
            <option value="active"${retSt === 'active' ? ' selected' : ''}>Active</option>
            <option value="inactive"${retSt === 'inactive' ? ' selected' : ''}>Inactive</option>
          </select>
        </td>
        <td class="text-center">
          <button type="button" class="ol-traffic-btn ${trafficSt === 'START' ? 'on' : 'off'}" data-traffic-id="${operator.id}" data-traffic-val="${trafficSt}">${trafficSt}</button>
        </td>
        <td>
          <div class="operator-actions">
            <button type="button" class="operator-action edit" title="Edit Operator" data-edit="${editData}"><i class="fa fa-pencil"></i></button>
            <a class="operator-action margin-link" href="/admin/all-buyer-margin?operatorId=${encodeURIComponent(operator.id)}" title="Operator Margin">M</a>
            <button type="button" class="operator-action delete" title="Delete Operator" data-delete="${operator.id}" data-name="${escapeHtml(operator.operator_name)}"><i class="fa fa-trash"></i></button>
          </div>
        </td>
      </tr>`;
    }).join('');

    const selected = (value) => service === value ? ' selected' : '';
    const selectedLimit = (value) => pageSize === String(value) ? ' selected' : '';

    const extraCss = `
      .ol-wrap { width: 100%; padding: 0; }
      .ol-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 14px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 8px;
      }
      .ol-filter-bar {
        padding: 7px 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .ol-filter-form {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ol-filter-label {
        font-size: 11px;
        font-weight: 800;
        color: #0f2942;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        margin: 0;
      }
      .ol-select, .ol-input {
        height: 28px;
        padding: 2px 8px;
        font-size: 11.5px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 8px;
        outline: none;
      }
      .ol-btn-add {
        height: 29px;
        padding: 0 14px;
        border-radius: 9px;
        background: linear-gradient(145deg, #38bdf8 0%, #0284c7 100%);
        color: #fff !important;
        font-size: 11.5px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        text-decoration: none !important;
        box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.36), inset 0 1px 1px rgba(255,255,255,0.5);
      }
      .ol-btn-add:hover { transform: translateY(-1px); color: #fff !important; }
      .ol-btn-search {
        height: 28px;
        padding: 0 12px;
        border: none;
        border-radius: 8px;
        background: linear-gradient(145deg, #34d399 0%, #059669 100%);
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .ol-btn-reset {
        height: 28px;
        padding: 0 11px;
        border-radius: 8px;
        border: 1px solid #d4e3f3;
        background: #fff;
        color: #51657a !important;
        font-size: 11px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        text-decoration: none !important;
      }
      .ol-toolbar {
        padding: 6px 12px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ol-show-wrap { display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 700; color: #0f2942; }
      .ol-count-pill { background: #e0f2fe; color: #0369a1; padding: 1px 8px; border-radius: 99px; font-size: 10.5px; font-weight: 800; }
      .operator-table { width: 100%; border-collapse: collapse; margin: 0; }
      .operator-table thead th {
        background: #e9f1fa;
        color: #51657a;
        border-bottom: 1px solid #d8e5f3;
        border-top: none;
        white-space: nowrap;
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 6px 6px;
      }
      .operator-table tbody td {
        vertical-align: middle;
        border-bottom: 1px solid rgba(216, 229, 243, 0.85);
        font-size: 11px;
        padding: 4px 6px;
        color: #0f2942;
        white-space: nowrap;
      }
      .operator-table tbody tr:hover { background: rgba(224, 242, 254, 0.38); }
      .ol-sr { text-align: center; font-weight: 800; color: #51657a; width: 38px; }
      .ol-op-cell { display: flex; align-items: center; gap: 7px; }
      .operator-avatar {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        object-fit: contain;
        background: #ffffff;
        border: 1px solid #d4e3f3;
        padding: 2px;
        flex-shrink: 0;
      }
      .operator-avatar.ol-fallback {
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff;
        font-size: 10px;
        font-weight: 800;
        align-items: center;
        justify-content: center;
      }
      .ol-op-name { font-size: 11.5px; font-weight: 800; color: #0f2942; }
      .operator-code {
        font-weight: 800;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: #0284c7;
        background: #f0f9ff;
        padding: 2px 7px;
        border-radius: 6px;
        font-size: 10.5px;
      }
      .service-badge {
        background: #e9f2fc;
        color: #0f2942;
        border-radius: 99px;
        padding: 2px 8px;
        font-size: 10.5px;
        font-weight: 700;
      }
      .ol-num { font-weight: 700; color: #0f2942; font-variant-numeric: tabular-nums; }
      .ol-margin-chip {
        background: #ecfdf5;
        color: #047857;
        border: 1px solid #a7f3d0;
        padding: 1px 7px;
        border-radius: 99px;
        font-size: 10px;
        font-weight: 800;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .ol-status-select {
        height: 24px;
        padding: 1px 6px;
        font-size: 10.5px;
        font-weight: 700;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 6px;
      }
      .ol-traffic-btn {
        border: none;
        border-radius: 99px;
        padding: 2px 10px;
        font-size: 10px;
        font-weight: 800;
        cursor: pointer;
      }
      .ol-traffic-btn.on { background: #dcfce7; color: #059669; }
      .ol-traffic-btn.off { background: #ffe4e6; color: #dc2626; }
      .operator-actions { display: flex; gap: 4px; justify-content: center; }
      .operator-action {
        width: 24px;
        height: 24px;
        border: 1px solid rgba(255,255,255,0.8);
        border-radius: 50%;
        color: #fff !important;
        font-size: 10px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        text-decoration: none !important;
        box-shadow: 0 3px 7px -2px rgba(24, 58, 102, 0.24), inset 0 1px 1px rgba(255,255,255,0.5);
      }
      .operator-action:hover { transform: translateY(-1px) scale(1.05); }
      .operator-action.edit { background: linear-gradient(145deg, #60a5fa, #2563eb); }
      .operator-action.margin-link { background: linear-gradient(145deg, #38bdf8, #0284c7); }
      .operator-action.delete { background: linear-gradient(145deg, #fb7185, #e11d48); }

      .operator-modal-backdrop { position: fixed; inset: 0; background: rgba(15, 41, 66, 0.45); backdrop-filter: blur(3px); z-index: 1040; display: none; }
      .operator-modal-backdrop.open { display: block; }
      .operator-modal { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; padding: 18px; z-index: 1050; }
      .operator-modal.open { display: flex; }
      .operator-modal-card { width: min(700px, 100%); max-height: 92vh; overflow: auto; background: #fff; border-radius: 14px; border: 1px solid rgba(255,255,255,0.95); box-shadow: 0 20px 60px rgba(15,41,66,0.28); }
      .operator-modal-head { padding: 12px 18px; background: linear-gradient(180deg, #f6faff, #e8f2fd); border-bottom: 1px solid #d8e5f3; display: flex; justify-content: space-between; align-items: center; }
      .operator-modal-head h4 { margin: 0; color: #0f2942; font-weight: 800; font-size: 14px; }
      .operator-modal-body { padding: 16px; }
      .operator-modal-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; }
      .operator-modal-grid .form-group { margin: 0; }
      .operator-modal-grid label { font-weight: 700; color: #51657a; font-size: 11.5px; margin-bottom: 2px; }
      .operator-modal-actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
      .operator-save { background: linear-gradient(145deg, #34d399, #059669); color: #fff; border: 0; border-radius: 8px; padding: 7px 18px; font-weight: 800; font-size: 12px; }
      .operator-error { display: none; background: #fff0f1; color: #b8334a; padding: 8px 11px; border-radius: 6px; margin-bottom: 12px; }
      .operator-error.show { display: block; }
      @media (max-width: 700px) { .operator-modal-grid { grid-template-columns: 1fr; } .operator-modal-actions { grid-column: auto; } }
    `;

    const bodyHtml = `
      <div class="ol-wrap">
        <section class="ol-card" aria-label="Filter Operators">
          <div class="ol-filter-bar">
            <form method="GET" action="/admin/operator/list" class="ol-filter-form" id="opFilterForm">
              <label class="ol-filter-label" for="service">Select Service Type :</label>
              <select id="service" name="service" class="ol-select" style="min-width:190px;">
                <option value="">All Services</option>
                ${ALLOWED_SERVICES.map((item) => `<option value="${escapeHtml(item)}"${selected(item)}>${escapeHtml(item)}</option>`).join('')}
              </select>
              <input id="search" name="search" class="ol-input" value="${escapeHtml(search)}" maxlength="100" placeholder="Name or Code">
              <input type="hidden" name="limit" value="${escapeHtml(pageSize)}">
              <button type="submit" class="ol-btn-search"><i class="fa fa-search mr-1"></i> Search</button>
              <a class="ol-btn-reset" href="/admin/operator/list">Reset</a>
            </form>
            <a class="ol-btn-add" href="/admin/operator/add"><i class="fa fa-plus"></i> Add Operator</a>
          </div>
        </section>

        <section class="ol-card" aria-label="List of Operators">
          <div class="ol-toolbar">
            <div class="ol-show-wrap">
              <span>Show</span>
              <select id="limit" class="ol-select" style="width:68px;height:25px;" onchange="var f=document.getElementById('opFilterForm'); if(f){ f.elements.namedItem('limit').value=this.value; f.submit(); }">
                <option value="10"${selectedLimit(10)}>10</option>
                <option value="25"${selectedLimit(25)}>25</option>
                <option value="50"${selectedLimit(50)}>50</option>
                <option value="100"${selectedLimit(100)}>100</option>
                <option value="500"${selectedLimit(500)}>500</option>
              </select>
              <span>entries</span>
              <span class="ol-count-pill">List of Operators: ${result.rowCount}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <label for="olQuickFilter" style="margin:0;font-size:11.5px;font-weight:700;color:#51657a;">Search:</label>
              <input id="olQuickFilter" type="text" class="ol-input" style="width:170px;height:25px;" placeholder="Filter table rows...">
            </div>
          </div>

          <div class="table-responsive">
            <table class="table table-hover operator-table" id="operatorsListTable">
              <thead>
                <tr>
                  <th class="text-center">SR NO</th>
                  <th>OPERATOR NAME</th>
                  <th>OPERATOR CODE</th>
                  <th>SERVICE TYPE</th>
                  <th>MIN AMOUNT</th>
                  <th>MAX AMOUNT</th>
                  <th>Allowed Margin (%)</th>
                  <th>STATUS</th>
                  <th>API STATUS</th>
                  <th>RETAIL STATUS</th>
                  <th class="text-center">TRAFFIC STATUS</th>
                  <th class="text-center">ACTION</th>
                </tr>
              </thead>
              <tbody>
                ${rows || '<tr><td colspan="12" class="text-center py-4 text-muted font-weight-bold">No operator has been created yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div class="operator-modal-backdrop" id="operatorBackdrop"></div>
      <div class="operator-modal" id="operatorModal" aria-hidden="true">
        <section class="operator-modal-card" role="dialog" aria-modal="true" aria-labelledby="operatorModalTitle">
          <header class="operator-modal-head">
            <h4 id="operatorModalTitle">Edit Operator</h4>
            <button type="button" class="close" id="closeOperatorModal" aria-label="Close">&times;</button>
          </header>
          <form class="operator-modal-body" id="operatorEditForm">
            <div class="operator-error" id="operatorError" role="alert"></div>
            <div class="operator-modal-grid">
              <div class="form-group"><label for="editOperatorName">Operator Name *</label><input id="editOperatorName" class="form-control form-control-sm" maxlength="100" required></div>
              <div class="form-group"><label for="editOperatorCode">Operator Code *</label><input id="editOperatorCode" class="form-control form-control-sm" maxlength="40" required></div>
              <div class="form-group"><label for="editServiceType">Service Type *</label><select id="editServiceType" class="form-control form-control-sm" required>${ALLOWED_SERVICES.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join('')}</select></div>
              <div class="form-group"><label for="editMinAmount">Minimum Amount *</label><input id="editMinAmount" type="number" min="0" max="100000000" step="0.01" class="form-control form-control-sm" required></div>
              <div class="form-group"><label for="editMaxAmount">Maximum Amount *</label><input id="editMaxAmount" type="number" min="0.01" max="100000000" step="0.01" class="form-control form-control-sm" required></div>
              <div class="form-group"><label for="editMinMargin">Minimum Margin (%)</label><input id="editMinMargin" type="number" min="0" max="100" step="0.01" class="form-control form-control-sm" placeholder="0.00"></div>
              <div class="form-group"><label for="editMaxMargin">Maximum Margin (%)</label><input id="editMaxMargin" type="number" min="0" max="100" step="0.01" class="form-control form-control-sm" placeholder="100.00"></div>
              <div class="form-group"><label for="editStopAmounts">Stop Amounts</label><input id="editStopAmounts" class="form-control form-control-sm" placeholder="Comma separated"></div>
              <div class="form-group"><label for="editNumberLength">Operator Number Length</label><input id="editNumberLength" type="number" min="1" max="30" class="form-control form-control-sm"></div>
              <div class="form-group" style="grid-column: 1 / -1;"><label for="editOperatorLogo">Change Operator Logo</label><input type="file" id="editOperatorLogo" class="form-control-file" accept="image/png,image/jpeg,image/webp,image/svg+xml"><small class="form-text text-muted">Upload PNG / JPEG / SVG logo (max 2 MB) to update operator logo.</small></div>
              <div class="operator-modal-actions">
                <button type="button" class="btn btn-sm btn-outline-secondary" id="cancelOperatorEdit">Cancel</button>
                <button type="submit" class="operator-save" id="saveOperatorEdit">Save Changes</button>
              </div>
            </div>
          </form>
        </section>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var q = document.getElementById('olQuickFilter');
          var tbl = document.getElementById('operatorsListTable');
          if (q && tbl && tbl.tBodies[0]) {
            q.addEventListener('input', function () {
              var term = q.value.trim().toLowerCase();
              var trs = tbl.tBodies[0].rows;
              for (var i = 0; i < trs.length; i++) {
                var txt = (trs[i].textContent || '').toLowerCase();
                trs[i].style.display = (!term || txt.indexOf(term) !== -1) ? '' : 'none';
              }
            });
          }

          var modal = document.getElementById('operatorModal');
          var backdrop = document.getElementById('operatorBackdrop');
          var form = document.getElementById('operatorEditForm');
          var error = document.getElementById('operatorError');
          var save = document.getElementById('saveOperatorEdit');
          var editingId = '';

          function close() {
            modal.classList.remove('open');
            backdrop.classList.remove('open');
            modal.setAttribute('aria-hidden', 'true');
            document.body.style.overflow = '';
          }
          function open(data) {
            editingId = data.id;
            document.getElementById('editOperatorName').value = data.operatorName;
            document.getElementById('editOperatorCode').value = data.operatorCode;
            document.getElementById('editServiceType').value = data.serviceType;
            document.getElementById('editMinAmount').value = data.minimumAmount;
            document.getElementById('editMaxAmount').value = data.maximumAmount;
            document.getElementById('editMinMargin').value = data.minimumMarginPercent || '0.00';
            document.getElementById('editMaxMargin').value = data.maximumMarginPercent || '100.00';
            document.getElementById('editStopAmounts').value = data.stopAmounts;
            document.getElementById('editNumberLength').value = data.operatorNumberLength;
            document.getElementById('editOperatorLogo').value = '';
            error.classList.remove('show');
            error.textContent = '';
            modal.classList.add('open');
            backdrop.classList.add('open');
            modal.setAttribute('aria-hidden', 'false');
            document.body.style.overflow = 'hidden';
          }

          document.querySelectorAll('[data-edit]').forEach(function (button) {
            button.addEventListener('click', function () {
              try { open(JSON.parse(button.dataset.edit)); } catch (_) { window.alert('Could not open operator details.'); }
            });
          });
          document.getElementById('closeOperatorModal').addEventListener('click', close);
          document.getElementById('cancelOperatorEdit').addEventListener('click', close);
          backdrop.addEventListener('click', close);
          document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            save.disabled = true;
            error.classList.remove('show');
            var payload = {
              operatorName: document.getElementById('editOperatorName').value,
              operatorCode: document.getElementById('editOperatorCode').value,
              serviceType: document.getElementById('editServiceType').value,
              minimumAmount: document.getElementById('editMinAmount').value,
              maximumAmount: document.getElementById('editMaxAmount').value,
              minimumMarginPercent: document.getElementById('editMinMargin').value,
              maximumMarginPercent: document.getElementById('editMaxMargin').value,
              stopAmounts: document.getElementById('editStopAmounts').value,
              operatorNumberLength: document.getElementById('editNumberLength').value,
            };
            var logoFile = document.getElementById('editOperatorLogo').files && document.getElementById('editOperatorLogo').files[0];
            if (logoFile) {
              if (logoFile.size > 2 * 1024 * 1024) {
                error.textContent = 'Logo file must be under 2 MB.';
                error.classList.add('show');
                save.disabled = false;
                return;
              }
              payload.logoMime = logoFile.type || 'image/png';
              payload.logoData = await new Promise(function (res, rej) {
                var r = new FileReader();
                r.onload = function () { res(String(r.result).split(',')[1]); };
                r.onerror = rej;
                r.readAsDataURL(logoFile);
              });
            }
            try {
              var response = await fetch('/api/admin/operators/' + editingId + '/update', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              });
              var data = await response.json();
              if (!response.ok) throw new Error(data.error || 'Operator update failed.');
              location.reload();
            } catch (err) {
              error.textContent = err.message;
              error.classList.add('show');
            } finally {
              save.disabled = false;
            }
          });

          document.querySelectorAll('[data-op-field]').forEach(function (sel) {
            var prev = sel.value;
            sel.addEventListener('change', async function () {
              var body = {};
              body[sel.dataset.opField] = sel.value;
              sel.disabled = true;
              try {
                var res = await fetch('/api/admin/operators/' + sel.dataset.opId + '/status', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(body),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Status update failed.');
                prev = sel.value;
              } catch (err) {
                sel.value = prev;
                window.alert(err.message);
              } finally {
                sel.disabled = false;
              }
            });
          });

          document.querySelectorAll('[data-traffic-id]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var next = btn.dataset.trafficVal === 'START' ? 'STOP' : 'START';
              btn.disabled = true;
              try {
                var res = await fetch('/api/admin/operators/' + btn.dataset.trafficId + '/status', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ trafficStatus: next }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Traffic update failed.');
                btn.dataset.trafficVal = next;
                btn.textContent = next;
                btn.className = 'ol-traffic-btn ' + (next === 'START' ? 'on' : 'off');
              } catch (err) {
                window.alert(err.message);
              } finally {
                btn.disabled = false;
              }
            });
          });

          document.querySelectorAll('[data-delete]').forEach(function (button) {
            button.addEventListener('click', async function () {
              if (!window.confirm('Are you sure you want to delete operator ' + button.dataset.name + '?')) return;
              button.disabled = true;
              try {
                var res = await fetch('/api/admin/operators/' + button.dataset.delete + '/delete', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to delete operator.');
                location.reload();
              } catch (err) {
                window.alert(err.message);
                button.disabled = false;
              }
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Operator List - Admin Panel',
      activePath: '/admin/operator/list',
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
    });
    response.end(html);
  }

  return { sendAdminShowOperatorsPage };
};
