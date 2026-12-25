'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AVAILABLE_SERVICES = ['Mobile', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'FASTag'];

module.exports = function createAdminApiListPage({
  db,
  executeStockApiCall,
  assertSafePublicUrl,
  sendJson,
  httpError,
}) {
  async function ensureApiConnectionsTable() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_api_connections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        short_name TEXT NOT NULL DEFAULT '',
        callback_slug TEXT,
        callback_url TEXT,
        source_type TEXT NOT NULL DEFAULT 'template',
        template_id UUID REFERENCES developer_api_templates(id) ON DELETE SET NULL,
        template_name TEXT,
        services JSONB NOT NULL DEFAULT '[]'::jsonb,
        credentials_ciphertext TEXT,
        config JSONB NOT NULL DEFAULT '{}'::jsonb,
        alert_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        last_balance_value TEXT DEFAULT '',
        last_balance_at TIMESTAMPTZ,
        last_test_status TEXT DEFAULT 'untested',
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE admin_api_connections ADD COLUMN IF NOT EXISTS callback_slug TEXT;
      ALTER TABLE admin_api_connections ADD COLUMN IF NOT EXISTS callback_url TEXT;
    `);
  }

  async function sendAdminApiListPage(admin, response, searchParams, serverIp = '') {
    await ensureApiConnectionsTable();

    const search = String(searchParams.get('search') || '').trim().slice(0, 100);
    const activeFilter = String(searchParams.get('active') || '').trim().toLowerCase();
    const limit = ['10', '25', '50', '100', '500'].includes(searchParams.get('limit')) ? searchParams.get('limit') : '50';

    const where = [];
    const values = [];
    const add = (v) => { values.push(v); return `$${values.length}`; };

    if (search) {
      const p = add(`%${search}%`);
      where.push(`(name ILIKE ${p} OR COALESCE(template_name,'') ILIKE ${p} OR COALESCE(callback_slug,'') ILIKE ${p})`);
    }
    if (activeFilter === 'true' || activeFilter === 'active') where.push('is_active = true');
    else if (activeFilter === 'false' || activeFilter === 'inactive') where.push('is_active = false');

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    values.push(Number(limit));

    const [apisRes, opsRes] = await Promise.all([
      db.query(
        `SELECT id, name, short_name, callback_slug, callback_url, source_type, template_name,
                services, config, alert_settings, last_balance_value, last_balance_at,
                last_test_status, is_active, created_at
         FROM admin_api_connections
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT $${values.length}`,
        values,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, operator_name, operator_code, service_type
         FROM operator_definitions
         WHERE deleted_at IS NULL
         ORDER BY operator_name ASC`,
      ).catch(() => ({ rows: [] })),
    ]);

    const apis = apisRes.rows || [];
    const operators = opsRes.rows || [];
    const ourIpAddress = process.env.SERVER_PUBLIC_IP || serverIp || '116.202.172.205';

    const rowsHtml = apis.map((api, idx) => {
      const cfg = api.config && typeof api.config === 'object' ? api.config : {};
      const alerts = api.alert_settings && typeof api.alert_settings === 'object' ? api.alert_settings : {};
      const services = Array.isArray(api.services) ? api.services : [];
      const balUrl = cfg.balance?.url || '';
      const rchUrl = cfg.recharge?.url || '';
      const stUrl = cfg.statusCheck?.url || '';
      const dispUrl = cfg.dispute?.url || '';
      const cbUrl = api.callback_url || `/CallBack/api/${api.callback_slug || ''}`;
      const balVal = api.last_balance_value ? String(api.last_balance_value) : '—';
      const balTime = api.last_balance_at
        ? new Date(api.last_balance_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '';

      const sourceLabel = api.source_type === 'template'
        ? `Preset: ${api.template_name || 'Template'}`
        : 'Custom Document / URL';

      const editPayload = escapeHtml(JSON.stringify({
        id: api.id,
        name: api.name,
        services,
        balance: cfg.balance || {},
        recharge: cfg.recharge || {},
        statusCheck: cfg.statusCheck || {},
        dispute: cfg.dispute || {},
        alertSettings: alerts,
        operatorCodes: cfg.operatorCodes || {},
      }));

      return `<tr data-api-row="${escapeHtml(api.id)}">
        <td class="al-sr">${idx + 1}</td>
        <td>
          <div class="al-name">${escapeHtml(api.name)}</div>
          <div class="al-meta">
            <span class="al-src-pill ${api.source_type === 'template' ? 'tpl' : 'doc'}">${escapeHtml(sourceLabel)}</span>
            ${services.slice(0, 4).map((s) => `<span class="al-svc-tag">${escapeHtml(s)}</span>`).join('')}
          </div>
        </td>
        <td class="al-cb-cell">
          <div class="al-cb-wrap">
            <code class="al-cb-txt" title="${escapeHtml(cbUrl)}">${escapeHtml(cbUrl)}</code>
            <button type="button" class="al-copy-btn" data-copy-text="${escapeHtml(cbUrl)}" title="Copy Callback URL"><i class="fa fa-copy"></i></button>
          </div>
        </td>
        <td class="al-ep-cell">
          <div title="${escapeHtml(balUrl)}"><strong>Bal:</strong> ${escapeHtml(balUrl || '-')}</div>
          <div title="${escapeHtml(rchUrl)}"><strong>Rch:</strong> ${escapeHtml(rchUrl || '-')}</div>
          ${stUrl ? `<div title="${escapeHtml(stUrl)}"><strong>Sts:</strong> ${escapeHtml(stUrl)}</div>` : ''}
        </td>
        <td class="al-bal-cell">
          <div class="al-bal-row">
            <span class="al-bal-val" data-bal-val="${escapeHtml(api.id)}">${escapeHtml(balVal)}</span>
            <button type="button" class="al-chk-btn" data-check-bal="${escapeHtml(api.id)}" title="Fetch Live Balance"><i class="fa fa-refresh"></i></button>
          </div>
          <div class="al-bal-sub" data-bal-sub="${escapeHtml(api.id)}">${balTime ? `Updated: ${escapeHtml(balTime)}` : escapeHtml(api.last_test_status || 'untested')}</div>
        </td>
        <td class="text-center">
          <button type="button" class="al-chip-btn" data-open-opcodes="${escapeHtml(api.id)}" data-api-json="${editPayload}">
            <i class="fa fa-code"></i> OpCodes (${Object.keys(cfg.operatorCodes || {}).length})
          </button>
        </td>
        <td class="text-center">
          <label class="al-switch" title="${api.is_active ? 'Active in Routing' : 'Inactive'}">
            <input type="checkbox" data-toggle-api="${escapeHtml(api.id)}" ${api.is_active ? 'checked' : ''}>
            <span class="al-slider"></span>
          </label>
        </td>
        <td>
          <div class="al-actions">
            <button type="button" class="al-act-btn edit" data-edit-api="${editPayload}" title="Edit API Configuration"><i class="fa fa-pencil"></i></button>
            <button type="button" class="al-act-btn del" data-delete-api="${escapeHtml(api.id)}" data-api-name="${escapeHtml(api.name)}" title="Delete API"><i class="fa fa-trash"></i></button>
          </div>
        </td>
      </tr>`;
    }).join('');

    const opsJson = JSON.stringify(operators).replace(/</g, '\\u003c');

    const extraCss = `
      .al-wrap { width: 100%; padding: 0; }
      .al-top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .al-title-group { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .al-title-group h4 { margin: 0; font-size: 16px; font-weight: 800; color: #0f2942; }
      .al-ip-pill {
        background: #e0f2fe;
        color: #0369a1;
        border: 1px solid #bae6fd;
        border-radius: 99px;
        padding: 3px 11px;
        font-size: 11px;
        font-weight: 700;
      }
      .al-ip-pill code { font-weight: 800; color: #0f2942; }
      .al-top-actions { display: flex; gap: 7px; align-items: center; }
      .al-btn {
        height: 29px;
        padding: 0 13px;
        border: none;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 800;
        color: #fff !important;
        text-decoration: none !important;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .al-btn-cyan { background: linear-gradient(145deg, #38bdf8, #0284c7); box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.35); }
      .al-btn-emerald { background: linear-gradient(145deg, #34d399, #059669); box-shadow: 0 5px 12px -3px rgba(5, 150, 105, 0.35); }
      .al-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 8px;
      }
      .al-toolbar {
        padding: 7px 12px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .al-filter-form { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .al-input, .al-select {
        height: 27px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        background: #fff;
        border: 1px solid #d4e3f3;
        border-radius: 7px;
        outline: none;
      }
      .al-table { width: 100%; border-collapse: collapse; margin: 0; }
      .al-table thead th {
        background: #e9f1fa;
        color: #51657a;
        border-bottom: 1px solid #d8e5f3;
        border-top: none;
        white-space: nowrap;
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 6px 7px;
      }
      .al-table tbody td {
        vertical-align: middle;
        border-bottom: 1px solid rgba(216, 229, 243, 0.85);
        font-size: 10.5px;
        padding: 5px 7px;
        color: #0f2942;
      }
      .al-table tbody tr:hover { background: rgba(224, 242, 254, 0.35); }
      .al-sr { width: 32px; text-align: center; font-weight: 800; color: #51657a; }
      .al-name { font-size: 12px; font-weight: 800; color: #0f2942; }
      .al-meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
      .al-src-pill { padding: 1px 7px; border-radius: 99px; font-size: 9.5px; font-weight: 800; }
      .al-src-pill.tpl { background: #e0f2fe; color: #0369a1; }
      .al-src-pill.doc { background: #ede9fe; color: #6d28d9; }
      .al-svc-tag { background: #f1f5f9; color: #334155; padding: 1px 5px; border-radius: 4px; font-size: 9px; font-weight: 700; }
      .al-cb-cell { max-width: 230px; }
      .al-cb-wrap { display: flex; align-items: center; gap: 4px; }
      .al-cb-txt {
        display: block;
        max-width: 195px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        background: #f0f9ff;
        color: #0369a1;
        padding: 2px 6px;
        border-radius: 5px;
        font-size: 10px;
      }
      .al-copy-btn {
        border: 1px solid #bae6fd;
        background: #fff;
        color: #0284c7;
        border-radius: 5px;
        width: 22px;
        height: 22px;
        font-size: 10px;
        cursor: pointer;
        flex-shrink: 0;
      }
      .al-ep-cell { max-width: 260px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9.5px; }
      .al-ep-cell > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .al-bal-cell { white-space: nowrap; }
      .al-bal-row { display: flex; align-items: center; gap: 5px; }
      .al-bal-val { font-size: 12px; font-weight: 800; color: #059669; }
      .al-bal-sub { font-size: 9.5px; color: #64748b; font-weight: 600; }
      .al-chk-btn {
        width: 22px;
        height: 22px;
        border-radius: 6px;
        border: 1px solid #bae6fd;
        background: #f0f9ff;
        color: #0284c7;
        font-size: 10px;
        cursor: pointer;
      }
      .al-chip-btn {
        padding: 3px 8px;
        border-radius: 7px;
        border: 1px solid #7dd3fc;
        background: #f0f9ff;
        color: #0369a1;
        font-size: 10.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      .al-chip-btn:hover { background: #e0f2fe; }
      .al-switch { position: relative; display: inline-block; width: 34px; height: 18px; margin: 0; }
      .al-switch input { opacity: 0; width: 0; height: 0; }
      .al-slider { position: absolute; inset: 0; background: #cbd5e1; border-radius: 99px; cursor: pointer; transition: 0.2s; }
      .al-slider::before { content: ""; position: absolute; left: 2px; top: 2px; width: 14px; height: 14px; background: #fff; border-radius: 50%; transition: 0.2s; }
      .al-switch input:checked + .al-slider { background: linear-gradient(145deg, #34d399, #059669); }
      .al-switch input:checked + .al-slider::before { transform: translateX(16px); }
      .al-actions { display: flex; gap: 4px; justify-content: center; }
      .al-act-btn {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        border: 1px solid rgba(255,255,255,0.8);
        color: #fff;
        font-size: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .al-act-btn.edit { background: linear-gradient(145deg, #60a5fa, #2563eb); }
      .al-act-btn.del { background: linear-gradient(145deg, #fb7185, #e11d48); }

      /* Modals */
      .al-modal {
        position: fixed;
        inset: 0;
        z-index: 1070;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 14px;
        background: rgba(15, 41, 66, 0.45);
        backdrop-filter: blur(3px);
      }
      .al-modal.open { display: flex; }
      .al-modal-card {
        width: min(760px, 100%);
        max-height: 90vh;
        overflow-y: auto;
        background: #fff;
        border-radius: 14px;
        border-top: 3px solid #0284c7;
        box-shadow: 0 22px 55px rgba(15, 41, 66, 0.28);
      }
      .al-modal-head {
        padding: 10px 15px;
        background: linear-gradient(180deg, #f6faff, #e8f2fd);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .al-modal-head h4 { margin: 0; font-size: 14px; font-weight: 800; color: #0f2942; }
      .al-modal-body { padding: 13px 15px; }
      .al-m-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      @media (max-width: 700px) { .al-m-grid { grid-template-columns: 1fr; } }
      .al-lbl { display: block; font-size: 10.5px; font-weight: 700; color: #51657a; margin-bottom: 2px; }
      .al-modal-foot {
        padding: 9px 15px;
        background: #f8fafc;
        border-top: 1px solid #d8e5f3;
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .al-err { display: none; background: #ffe4e6; color: #be123c; border: 1px solid #fda4af; border-radius: 7px; padding: 6px 9px; font-size: 11px; font-weight: 700; margin-bottom: 8px; }
      .al-err.show { display: block; }
    `;

    const bodyHtml = `
      <div class="al-wrap">
        <div class="al-top-bar">
          <div class="al-title-group">
            <h4>Configured APIs</h4>
            <span class="al-ip-pill">Whitelist IP: <code>${escapeHtml(ourIpAddress)}</code></span>
          </div>
          <div class="al-top-actions">
            <a href="/admin/routings/general" class="al-btn al-btn-cyan"><i class="fa fa-random"></i> General Routings</a>
            <a href="/admin/apis/add" class="al-btn al-btn-emerald"><i class="fa fa-plus"></i> Add API</a>
          </div>
        </div>

        <section class="al-card" aria-label="Configured API List">
          <div class="al-toolbar">
            <form method="GET" action="/admin/apis/list" class="al-filter-form" id="alFilterForm">
              <input name="search" class="al-input" style="width:200px;" value="${escapeHtml(search)}" placeholder="Search API name or callback...">
              <select name="active" class="al-select">
                <option value="">All Status</option>
                <option value="active"${activeFilter === 'active' || activeFilter === 'true' ? ' selected' : ''}>Active Only</option>
                <option value="inactive"${activeFilter === 'inactive' || activeFilter === 'false' ? ' selected' : ''}>Inactive Only</option>
              </select>
              <select name="limit" class="al-select">
                <option value="10"${limit === '10' ? ' selected' : ''}>10</option>
                <option value="25"${limit === '25' ? ' selected' : ''}>25</option>
                <option value="50"${limit === '50' ? ' selected' : ''}>50</option>
                <option value="100"${limit === '100' ? ' selected' : ''}>100</option>
              </select>
              <button type="submit" class="al-btn al-btn-cyan" style="height:27px;padding:0 11px;">Filter</button>
              <a href="/admin/apis/list" style="font-size:11px;font-weight:700;color:#51657a;">Reset</a>
            </form>
            <span style="background:#e0f2fe;color:#0369a1;padding:2px 9px;border-radius:99px;font-size:10.5px;font-weight:800;">${apis.length} API(s)</span>
          </div>

          <div class="table-responsive">
            <table class="table table-hover al-table">
              <thead>
                <tr>
                  <th class="text-center">#</th>
                  <th>API NAME &amp; SOURCE</th>
                  <th>CALLBACK URL</th>
                  <th>ENDPOINTS</th>
                  <th>BALANCE</th>
                  <th class="text-center">OPCODES</th>
                  <th class="text-center">ACTIVE</th>
                  <th class="text-center">ACTION</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || '<tr><td colspan="8" class="text-center py-4 text-muted font-weight-bold">No APIs added yet. Click "+ Add API" to add your first supplier API.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Modal 1: Edit API Endpoints & Alert Settings -->
      <div class="al-modal" id="editApiModal" role="dialog" aria-modal="true" aria-labelledby="editApiTitle">
        <div class="al-modal-card">
          <div class="al-modal-head">
            <h4 id="editApiTitle">Edit API Configuration</h4>
            <button type="button" class="close" data-close-al>&times;</button>
          </div>
          <form id="editApiForm" autocomplete="off">
            <div class="al-modal-body">
              <div class="al-err" id="editApiErr"></div>
              <input type="hidden" id="editApiId">
              <div class="al-m-grid">
                <div>
                  <label class="al-lbl" for="editApiName">API Name *</label>
                  <input id="editApiName" class="al-input" style="width:100%;" required maxlength="100">
                </div>
                <div>
                  <label class="al-lbl" for="editBalKey">Balance Key</label>
                  <input id="editBalKey" class="al-input" style="width:100%;" placeholder="balance">
                </div>
                <div style="grid-column:1/-1;">
                  <label class="al-lbl" for="editBalUrl">Balance URL *</label>
                  <input id="editBalUrl" class="al-input" style="width:100%;" required>
                </div>
                <div style="grid-column:1/-1;">
                  <label class="al-lbl" for="editRchUrl">Recharge URL</label>
                  <input id="editRchUrl" class="al-input" style="width:100%;">
                </div>
                <div>
                  <label class="al-lbl" for="editRchStatusKey">Recharge Status Key</label>
                  <input id="editRchStatusKey" class="al-input" style="width:100%;" placeholder="status">
                </div>
                <div>
                  <label class="al-lbl" for="editRchSuccess">Success Codes</label>
                  <input id="editRchSuccess" class="al-input" style="width:100%;" placeholder="SUCCESS,1">
                </div>
                <div style="grid-column:1/-1;">
                  <label class="al-lbl" for="editStUrl">Status Check URL</label>
                  <input id="editStUrl" class="al-input" style="width:100%;">
                </div>
                <div style="grid-column:1/-1;">
                  <label class="al-lbl" for="editDispUrl">Dispute URL</label>
                  <input id="editDispUrl" class="al-input" style="width:100%;">
                </div>
                <div>
                  <label class="al-lbl" for="editWaNums">WhatsApp Alert Nos</label>
                  <input id="editWaNums" class="al-input" style="width:100%;">
                </div>
                <div>
                  <label class="al-lbl" for="editStopRehit">Stop Rehit Messages (# separated)</label>
                  <input id="editStopRehit" class="al-input" style="width:100%;">
                </div>
              </div>
              <div style="margin-top:8px;">
                <span class="al-lbl">Services</span>
                <div style="display:flex;flex-wrap:wrap;gap:8px;">
                  ${AVAILABLE_SERVICES.map((s) => `<label style="font-size:11px;font-weight:700;margin:0;display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" class="edit-svc-chk" value="${escapeHtml(s)}"> ${escapeHtml(s)}</label>`).join('')}
                </div>
              </div>
            </div>
            <div class="al-modal-foot">
              <button type="button" class="btn btn-sm btn-outline-secondary" data-close-al>Cancel</button>
              <button type="submit" id="btnSaveApiEdit" class="al-btn al-btn-emerald">Save Changes</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Modal 2: Operator Codes Mapping -->
      <div class="al-modal" id="opcodeModal" role="dialog" aria-modal="true" aria-labelledby="opcodeTitle">
        <div class="al-modal-card" style="width:min(620px,100%);">
          <div class="al-modal-head">
            <h4 id="opcodeTitle">Operator Code Mapping</h4>
            <button type="button" class="close" data-close-al>&times;</button>
          </div>
          <form id="opcodeForm">
            <div class="al-modal-body">
              <div class="al-err" id="opcodeErr"></div>
              <input type="hidden" id="opcodeApiId">
              <div class="table-responsive" style="max-height:55vh;overflow-y:auto;">
                <table class="table table-sm al-table">
                  <thead>
                    <tr>
                      <th>Operator Name</th>
                      <th>Portal Code</th>
                      <th>Supplier API OpCode</th>
                    </tr>
                  </thead>
                  <tbody id="opcodeTbody"></tbody>
                </table>
              </div>
            </div>
            <div class="al-modal-foot">
              <button type="button" class="btn btn-sm btn-outline-secondary" data-close-al>Close</button>
              <button type="submit" id="btnSaveOpcodes" class="al-btn al-btn-emerald">Save OpCodes</button>
            </div>
          </form>
        </div>
      </div>

      <script id="alOperatorsJson" type="application/json">${opsJson}</script>
    `;

    const extraScripts = `
      <script>
        (function () {
          var operators = [];
          try { operators = JSON.parse(document.getElementById('alOperatorsJson').textContent || '[]'); } catch (_) {}

          function esc(v) {
            return String(v || '').replace(/[&<>"']/g, function (c) {
              return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
          }

          function closeAllModals() {
            document.querySelectorAll('.al-modal.open').forEach(function (m) { m.classList.remove('open'); });
          }
          document.querySelectorAll('[data-close-al]').forEach(function (b) { b.addEventListener('click', closeAllModals); });

          document.querySelectorAll('[data-copy-text]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              navigator.clipboard.writeText(btn.dataset.copyText || '').then(function () {
                btn.innerHTML = '<i class="fa fa-check text-success"></i>';
                setTimeout(function () { btn.innerHTML = '<i class="fa fa-copy"></i>'; }, 1500);
              }).catch(function () {});
            });
          });

          // Live Check Balance
          document.querySelectorAll('[data-check-bal]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.dataset.checkBal;
              var ico = btn.querySelector('i');
              btn.disabled = true;
              if (ico) ico.className = 'fa fa-spinner fa-spin';
              try {
                var res = await fetch('/api/admin/apis/' + id + '/check-balance', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Balance fetch failed.');
                var valEl = document.querySelector('[data-bal-val="' + id + '"]');
                var subEl = document.querySelector('[data-bal-sub="' + id + '"]');
                if (valEl) valEl.textContent = data.balance || '0.00';
                if (subEl) subEl.textContent = 'Live OK (' + (data.latencyMs || 0) + 'ms)';
              } catch (err) {
                var subEl2 = document.querySelector('[data-bal-sub="' + id + '"]');
                if (subEl2) subEl2.textContent = 'Err: ' + err.message;
              } finally {
                btn.disabled = false;
                if (ico) ico.className = 'fa fa-refresh';
              }
            });
          });

          // Toggle Active / Inactive
          document.querySelectorAll('[data-toggle-api]').forEach(function (chk) {
            chk.addEventListener('change', async function () {
              var id = chk.dataset.toggleApi;
              var next = chk.checked;
              chk.disabled = true;
              try {
                var res = await fetch('/api/admin/apis/' + id + '/toggle', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ isActive: next }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to update API status.');
              } catch (err) {
                chk.checked = !next;
                window.alert(err.message);
              } finally {
                chk.disabled = false;
              }
            });
          });

          // Edit Modal
          function buildEditUrl(ep) {
            if (!ep || !ep.url) return '';
            var base = String(ep.url).trim();
            var params = Array.isArray(ep.parameters) ? ep.parameters : [];
            if (!params.length || base.indexOf('?') !== -1) return base;
            var qs = params
              .filter(function (p) { return p && p.key; })
              .map(function (p) { return encodeURIComponent(String(p.key).trim()) + '=' + String(p.value || ''); })
              .join('&');
            return qs ? (base + '?' + qs) : base;
          }

          document.querySelectorAll('[data-edit-api]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                var d = JSON.parse(btn.dataset.editApi);
                document.getElementById('editApiErr').classList.remove('show');
                document.getElementById('editApiId').value = d.id;
                document.getElementById('editApiName').value = d.name || '';
                document.getElementById('editBalUrl').value = buildEditUrl(d.balance);
                document.getElementById('editBalKey').value = d.balance?.balanceKey || '';
                document.getElementById('editRchUrl').value = buildEditUrl(d.recharge);
                document.getElementById('editRchStatusKey').value = d.recharge?.statusKey || '';
                document.getElementById('editRchSuccess').value = d.recharge?.successCodes || '';
                document.getElementById('editStUrl').value = buildEditUrl(d.statusCheck);
                document.getElementById('editDispUrl').value = buildEditUrl(d.dispute);
                document.getElementById('editWaNums').value = d.alertSettings?.whatsappNumbers || '';
                document.getElementById('editStopRehit').value = d.alertSettings?.stopRehitMessages || '';
                var svcs = new Set(Array.isArray(d.services) ? d.services : []);
                document.querySelectorAll('.edit-svc-chk').forEach(function (c) { c.checked = svcs.has(c.value); });
                document.getElementById('editApiModal').classList.add('open');
              } catch (_) {}
            });
          });

          document.getElementById('editApiForm').addEventListener('submit', async function (e) {
            e.preventDefault();
            var id = document.getElementById('editApiId').value;
            var errEl = document.getElementById('editApiErr');
            errEl.classList.remove('show');
            var btn = document.getElementById('btnSaveApiEdit');
            btn.disabled = true;
            try {
              var svcs = Array.from(document.querySelectorAll('.edit-svc-chk:checked')).map(function (c) { return c.value; });
              var res = await fetch('/api/admin/apis/' + id + '/update', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  name: document.getElementById('editApiName').value.trim(),
                  services: svcs,
                  balanceUrl: document.getElementById('editBalUrl').value.trim(),
                  balanceKey: document.getElementById('editBalKey').value.trim(),
                  rechargeUrl: document.getElementById('editRchUrl').value.trim(),
                  statusKey: document.getElementById('editRchStatusKey').value.trim(),
                  successCodes: document.getElementById('editRchSuccess').value.trim(),
                  statusCheckUrl: document.getElementById('editStUrl').value.trim(),
                  disputeUrl: document.getElementById('editDispUrl').value.trim(),
                  whatsappNumbers: document.getElementById('editWaNums').value.trim(),
                  stopRehitMessages: document.getElementById('editStopRehit').value.trim(),
                }),
              });
              var data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Update failed.');
              location.reload();
            } catch (err) {
              errEl.textContent = err.message;
              errEl.classList.add('show');
            } finally {
              btn.disabled = false;
            }
          });

          // Operator Codes Modal
          document.querySelectorAll('[data-open-opcodes]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                var d = JSON.parse(btn.dataset.apiJson);
                document.getElementById('opcodeErr').classList.remove('show');
                document.getElementById('opcodeApiId').value = d.id;
                document.getElementById('opcodeTitle').textContent = 'Operator Codes — ' + d.name;
                var map = d.operatorCodes || {};
                var tbody = document.getElementById('opcodeTbody');
                if (!operators.length) {
                  tbody.innerHTML = '<tr><td colspan="3" class="text-center text-muted py-3">No operators created yet. Add operators first.</td></tr>';
                } else {
                  tbody.innerHTML = operators.map(function (op) {
                    var existing = map[op.operator_code] || map[op.operator_name] || map[String(op.operator_name || '').toUpperCase()] || '';
                    return '<tr>' +
                      '<td><strong>' + esc(op.operator_name) + '</strong> <small class="text-muted">(' + esc(op.service_type) + ')</small></td>' +
                      '<td><code>' + esc(op.operator_code) + '</code></td>' +
                      '<td><input type="text" class="al-input opcode-inp" data-portal-code="' + esc(op.operator_code) + '" value="' + esc(existing) + '" placeholder="Supplier Code (e.g. AT)"></td>' +
                      '</tr>';
                  }).join('');
                }
                document.getElementById('opcodeModal').classList.add('open');
              } catch (_) {}
            });
          });

          document.getElementById('opcodeForm').addEventListener('submit', async function (e) {
            e.preventDefault();
            var id = document.getElementById('opcodeApiId').value;
            var operatorCodes = {};
            document.querySelectorAll('.opcode-inp').forEach(function (inp) {
              var val = inp.value.trim();
              if (val) operatorCodes[inp.dataset.portalCode] = val;
            });
            var btn = document.getElementById('btnSaveOpcodes');
            btn.disabled = true;
            try {
              var res = await fetch('/api/admin/apis/' + id + '/opcodes', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ operatorCodes: operatorCodes }),
              });
              var data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Could not save OpCodes.');
              location.reload();
            } catch (err) {
              var errEl = document.getElementById('opcodeErr');
              errEl.textContent = err.message;
              errEl.classList.add('show');
            } finally {
              btn.disabled = false;
            }
          });

          // Delete API
          document.querySelectorAll('[data-delete-api]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              if (!window.confirm('Delete API "' + btn.dataset.apiName + '"?')) return;
              btn.disabled = true;
              try {
                var res = await fetch('/api/admin/apis/' + btn.dataset.deleteApi + '/delete', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Delete failed.');
                location.reload();
              } catch (err) {
                window.alert(err.message);
                btn.disabled = false;
              }
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'API List - Admin Panel',
      activePath: '/admin/apis/list',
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

  async function handleCheckAdminApiBalance(request, response, apiId) {
    await ensureApiConnectionsTable();
    if (!UUID_REGEX.test(apiId)) throw httpError('Invalid API ID.', 400);
    const res = await db.query(
      'SELECT id, config FROM admin_api_connections WHERE id = $1 LIMIT 1',
      [apiId],
    );
    if (!res.rowCount) throw httpError('API record not found.', 404);
    const cfg = res.rows[0].config || {};
    const balCfg = cfg.balance || {};
    if (!balCfg.url) throw httpError('Balance URL is not configured for this API.', 400);

    await assertSafePublicUrl(balCfg.url);
    const callRes = await executeStockApiCall({
      url: balCfg.url,
      requestType: balCfg.requestType || 'GET',
      responseType: balCfg.responseType || 'JSON',
      parameters: Array.isArray(balCfg.parameters) ? balCfg.parameters : [],
      balanceKey: balCfg.balanceKey || 'balance',
    });

    const extracted = callRes.extractedBalance !== null ? String(callRes.extractedBalance) : '0.00';
    await db.query(
      `UPDATE admin_api_connections
       SET last_balance_value = $2, last_balance_at = now(), last_test_status = 'passed', updated_at = now()
       WHERE id = $1`,
      [apiId, extracted],
    );

    sendJson(response, 200, {
      ok: true,
      balance: extracted,
      latencyMs: callRes.latencyMs || 0,
      status: callRes.status || 200,
    });
  }

  async function handleToggleAdminApiStatus(request, response, apiId, input) {
    await ensureApiConnectionsTable();
    if (!UUID_REGEX.test(apiId)) throw httpError('Invalid API ID.', 400);
    const isActive = Boolean(input.isActive);
    const res = await db.query(
      'UPDATE admin_api_connections SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING id, is_active',
      [apiId, isActive],
    );
    if (!res.rowCount) throw httpError('API record not found.', 404);
    sendJson(response, 200, { ok: true, isActive: res.rows[0].is_active });
  }

  async function handleUpdateAdminApiConnection(request, response, apiId, input) {
    await ensureApiConnectionsTable();
    if (!UUID_REGEX.test(apiId)) throw httpError('Invalid API ID.', 400);

    const existing = await db.query('SELECT id, config, alert_settings FROM admin_api_connections WHERE id = $1 LIMIT 1', [apiId]);
    if (!existing.rowCount) throw httpError('API record not found.', 404);

    const name = String(input.name || '').trim().slice(0, 100);
    const balanceUrl = String(input.balanceUrl || '').trim();
    if (!name) throw httpError('API Name is required.', 400);
    if (!balanceUrl) throw httpError('Balance URL is required.', 400);

    for (const u of [balanceUrl, input.rechargeUrl, input.statusCheckUrl, input.disputeUrl]) {
      if (u) await assertSafePublicUrl(String(u).trim());
    }

    const oldCfg = existing.rows[0].config || {};
    const oldAlerts = existing.rows[0].alert_settings || {};

    function mergeEditedEndpoint(oldEp, rawUrl, extraFields = {}) {
      const baseOld = oldEp && typeof oldEp === 'object' ? oldEp : {};
      const cleaned = String(rawUrl || '').trim();
      if (!cleaned) {
        return { ...baseOld, url: '', ...extraFields };
      }
      const qIdx = cleaned.indexOf('?');
      if (qIdx === -1) {
        return { ...baseOld, url: cleaned, ...extraFields };
      }
      const baseUrl = cleaned.slice(0, qIdx);
      const queryPart = cleaned.slice(qIdx + 1);
      const parsedParams = [];
      for (const pair of queryPart.split('&')) {
        if (!pair) continue;
        const eqIdx = pair.indexOf('=');
        const key = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
        const val = eqIdx === -1 ? '' : pair.slice(eqIdx + 1);
        const k = String(key || '').trim();
        if (k) parsedParams.push({ key: k, value: String(val || '') });
      }
      return {
        ...baseOld,
        url: baseUrl,
        parameters: parsedParams,
        ...extraFields,
      };
    }

    const nextCfg = {
      ...oldCfg,
      balance: mergeEditedEndpoint(oldCfg.balance, balanceUrl, {
        balanceKey: String(input.balanceKey || oldCfg.balance?.balanceKey || 'balance').trim(),
      }),
      recharge: mergeEditedEndpoint(oldCfg.recharge, input.rechargeUrl, {
        statusKey: String(input.statusKey || oldCfg.recharge?.statusKey || 'status').trim(),
        successCodes: String(input.successCodes || oldCfg.recharge?.successCodes || 'SUCCESS,1').trim(),
      }),
      statusCheck: mergeEditedEndpoint(oldCfg.statusCheck, input.statusCheckUrl),
      dispute: mergeEditedEndpoint(oldCfg.dispute, input.disputeUrl),
    };

    const nextAlerts = {
      ...oldAlerts,
      whatsappNumbers: String(input.whatsappNumbers || '').trim(),
      stopRehitMessages: String(input.stopRehitMessages || '').trim(),
    };
    const services = Array.isArray(input.services) ? input.services.map(String) : [];

    await db.query(
      `UPDATE admin_api_connections
       SET name = $2, services = $3::jsonb, config = $4::jsonb, alert_settings = $5::jsonb, updated_at = now()
       WHERE id = $1`,
      [apiId, name, JSON.stringify(services), JSON.stringify(nextCfg), JSON.stringify(nextAlerts)],
    );
    sendJson(response, 200, { ok: true, message: 'API updated successfully.' });
  }

  async function handleUpdateAdminApiOpcodes(request, response, apiId, input) {
    await ensureApiConnectionsTable();
    if (!UUID_REGEX.test(apiId)) throw httpError('Invalid API ID.', 400);
    const existing = await db.query('SELECT id, config FROM admin_api_connections WHERE id = $1 LIMIT 1', [apiId]);
    if (!existing.rowCount) throw httpError('API record not found.', 404);

    const operatorCodes = input.operatorCodes && typeof input.operatorCodes === 'object' ? input.operatorCodes : {};
    const oldCfg = existing.rows[0].config || {};
    const nextCfg = { ...oldCfg, operatorCodes };
    await db.query(
      'UPDATE admin_api_connections SET config = $2::jsonb, updated_at = now() WHERE id = $1',
      [apiId, JSON.stringify(nextCfg)],
    );
    sendJson(response, 200, { ok: true, message: 'Operator codes saved successfully.' });
  }

  async function handleDeleteAdminApiConnection(request, response, apiId) {
    await ensureApiConnectionsTable();
    if (!UUID_REGEX.test(apiId)) throw httpError('Invalid API ID.', 400);
    const res = await db.query('DELETE FROM admin_api_connections WHERE id = $1 RETURNING id', [apiId]);
    if (!res.rowCount) throw httpError('API record not found.', 404);
    sendJson(response, 200, { ok: true, message: 'API deleted successfully.' });
  }

  return {
    sendAdminApiListPage,
    handleCheckAdminApiBalance,
    handleToggleAdminApiStatus,
    handleUpdateAdminApiConnection,
    handleUpdateAdminApiOpcodes,
    handleDeleteAdminApiConnection,
  };
};
