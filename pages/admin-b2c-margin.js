'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const {
  ensureB2cMarginTable,
  parseAndValidateAmountsSpec,
  resolveBestB2cRule,
  calculateB2cBreakdown,
} = require('../lib/b2c-margin-service');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function classifyServiceGroup(serviceType) {
  const st = String(serviceType || '').trim().toLowerCase();
  if (st.includes('mobile') || st === 'prepaid') return 'Mobile';
  if (st.includes('dth')) return 'DTH';
  return 'BBPS';
}

function minorToInputStr(minorVal) {
  const n = Number(minorVal || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  return (n / 100).toFixed(2).replace(/\.00$/, '');
}

function pctToInputStr(pctVal) {
  const n = Number(pctVal || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Number(n.toFixed(4)));
}

module.exports = function createAdminB2cMarginPage({ db, sendJson, httpError }) {
  async function sendAdminB2cMarginPage(admin, response, searchParams = new URLSearchParams()) {
    await ensureB2cMarginTable(db);

    const filterGroup = String(searchParams.get('service') || '').trim();
    const [opsRes, rulesRes] = await Promise.all([
      db.query(
        `SELECT id, operator_name, operator_code, service_type, status
         FROM operator_definitions
         WHERE deleted_at IS NULL
         ORDER BY
           CASE
             WHEN lower(service_type) LIKE '%mobile%' OR lower(service_type) = 'prepaid' THEN 1
             WHEN lower(service_type) LIKE '%dth%' THEN 2
             ELSE 3
           END ASC,
           operator_name ASC`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, operator_id, operator_name, service_type, amounts_spec,
                margin_flat_minor, commission_percent, cashback_flat_minor, cashback_percent,
                is_active, created_at, updated_at
         FROM b2c_margin_rules
         ORDER BY (amounts_spec = '') DESC, amounts_spec ASC, created_at ASC`,
      ).catch(() => ({ rows: [] })),
    ]);

    const operators = opsRes.rows || [];
    const rules = rulesRes.rows || [];

    const rulesByOpId = new Map();
    for (const r of rules) {
      const k = r.operator_id ? String(r.operator_id) : String(r.operator_name || '').toLowerCase();
      if (!rulesByOpId.has(k)) rulesByOpId.set(k, []);
      rulesByOpId.get(k).push(r);
    }

    const totalSpecificRules = rules.filter((r) => String(r.amounts_spec || '').trim() !== '').length;
    const activeDefaultCount = operators.filter((op) => {
      const list = rulesByOpId.get(op.id) || [];
      return list.some((r) => !String(r.amounts_spec || '').trim() && r.is_active !== false);
    }).length;

    const tableRowsHtml = operators.map((op, idx) => {
      const opGroup = classifyServiceGroup(op.service_type);
      const opRules = rulesByOpId.get(op.id) || [];
      const defaultRule = opRules.find((r) => !String(r.amounts_spec || '').trim()) || null;
      const specificRules = opRules.filter((r) => String(r.amounts_spec || '').trim() !== '');

      const defMargin = defaultRule ? minorToInputStr(defaultRule.margin_flat_minor) : '';
      const defComm = defaultRule ? pctToInputStr(defaultRule.commission_percent) : '';
      const defCbFlat = defaultRule ? minorToInputStr(defaultRule.cashback_flat_minor) : '';
      const defCbPct = defaultRule ? pctToInputStr(defaultRule.cashback_percent) : '';
      const defActive = !defaultRule || defaultRule.is_active !== false;
      const visibleByFilter = !filterGroup || opGroup.toLowerCase() === filterGroup.toLowerCase();

      const badgeColor = opGroup === 'Mobile' ? 'b2c-svc-mobile' : (opGroup === 'DTH' ? 'b2c-svc-dth' : 'b2c-svc-bbps');

      let html = `
        <tr class="b2c-default-row"
            data-op-id="${escapeHtml(op.id)}"
            data-op-name="${escapeHtml(op.operator_name)}"
            data-service-type="${escapeHtml(op.service_type)}"
            data-service-group="${escapeHtml(opGroup)}"
            data-rule-id="${escapeHtml(defaultRule ? defaultRule.id : '')}"
            ${visibleByFilter ? '' : 'style="display:none;"'}>
          <td class="text-center b2c-sr">${idx + 1}</td>
          <td>
            <div class="b2c-op-cell">
              <img src="/api/operator-logo/${escapeHtml(op.id)}" class="b2c-op-logo" alt="" onerror="this.style.display='none'">
              <div>
                <div class="b2c-op-name">${escapeHtml(op.operator_name)}</div>
                <div class="b2c-op-meta"><code>${escapeHtml(op.operator_code || '-')}</code> &bull; <span class="b2c-svc-pill ${badgeColor}">${escapeHtml(op.service_type)}</span></div>
              </div>
            </div>
          </td>
          <td>
            <div class="b2c-amt-badge-wrap">
              <span class="b2c-amt-pill all">All Amounts</span>
              <button type="button" class="b2c-add-spec-btn" data-open-rule-modal data-op-id="${escapeHtml(op.id)}" data-op-name="${escapeHtml(op.operator_name)}" data-service-type="${escapeHtml(op.service_type)}" title="Add Amount / Range Specific Rule">+ Specific</button>
            </div>
          </td>
          <td>
            <div class="b2c-input-prefix">
              <span>&#8377;</span>
              <input type="number" step="0.01" min="0" class="b2c-num-input" data-def-margin value="${escapeHtml(defMargin)}" placeholder="0">
            </div>
          </td>
          <td>
            <div class="b2c-input-prefix">
              <input type="number" step="0.01" min="0" max="100" class="b2c-num-input" data-def-comm value="${escapeHtml(defComm)}" placeholder="0">
              <span>%</span>
            </div>
          </td>
          <td>
            <div class="b2c-cb-pair">
              <div class="b2c-input-prefix compact" title="Flat Cashback in ₹ (Post-Recharge Wallet Credit)">
                <span>&#8377;</span>
                <input type="number" step="0.01" min="0" class="b2c-num-input" data-def-cb-flat value="${escapeHtml(defCbFlat)}" placeholder="0">
              </div>
              <div class="b2c-input-prefix compact" title="Cashback in % (Post-Recharge Wallet Credit)">
                <input type="number" step="0.01" min="0" max="100" class="b2c-num-input" data-def-cb-pct value="${escapeHtml(defCbPct)}" placeholder="0">
                <span>%</span>
              </div>
            </div>
          </td>
          <td class="text-center">
            <label class="b2c-switch" title="Active Status">
              <input type="checkbox" data-def-active${defActive ? ' checked' : ''}>
              <span class="b2c-slider"></span>
            </label>
          </td>
        </tr>`;

      for (const sr of specificRules) {
        html += `
        <tr class="b2c-spec-row"
            data-op-id="${escapeHtml(op.id)}"
            data-op-name="${escapeHtml(op.operator_name)}"
            data-service-group="${escapeHtml(opGroup)}"
            data-rule-id="${escapeHtml(sr.id)}"
            ${visibleByFilter ? '' : 'style="display:none;"'}>
          <td class="text-center text-muted" style="font-size:11px;">&#8627;</td>
          <td class="b2c-spec-op-cell">
            <span class="b2c-spec-tag">${escapeHtml(op.operator_name)} &bull; Override Rule</span>
          </td>
          <td>
            <div class="b2c-amt-badge-wrap">
              <span class="b2c-amt-pill spec">&#8377; ${escapeHtml(sr.amounts_spec)}</span>
            </div>
          </td>
          <td><span class="b2c-val-chip margin">&#8377;${escapeHtml(minorToInputStr(sr.margin_flat_minor) || '0')}</span></td>
          <td><span class="b2c-val-chip comm">${escapeHtml(pctToInputStr(sr.commission_percent) || '0')}%</span></td>
          <td>
            <span class="b2c-val-chip cb">
              &#8377;${escapeHtml(minorToInputStr(sr.cashback_flat_minor) || '0')} + ${escapeHtml(pctToInputStr(sr.cashback_percent) || '0')}%
            </span>
          </td>
          <td class="text-center">
            <div class="b2c-spec-actions">
              <button type="button" class="b2c-mini-btn edit" title="Edit Rule"
                data-edit-rule='${escapeHtml(JSON.stringify({
                  id: sr.id,
                  operatorId: sr.operator_id,
                  operatorName: sr.operator_name,
                  serviceType: sr.service_type,
                  amountsSpec: sr.amounts_spec,
                  marginFlat: minorToInputStr(sr.margin_flat_minor),
                  commissionPercent: pctToInputStr(sr.commission_percent),
                  cashbackFlat: minorToInputStr(sr.cashback_flat_minor),
                  cashbackPercent: pctToInputStr(sr.cashback_percent),
                  isActive: sr.is_active !== false,
                }))}'><i class="fa fa-pencil"></i></button>
              <button type="button" class="b2c-mini-btn ${sr.is_active !== false ? 'on' : 'off'}" data-toggle-rule="${escapeHtml(sr.id)}" title="Toggle Active/Inactive">${sr.is_active !== false ? 'ON' : 'OFF'}</button>
              <button type="button" class="b2c-mini-btn del" data-delete-rule="${escapeHtml(sr.id)}" title="Delete Rule"><i class="fa fa-trash"></i></button>
            </div>
          </td>
        </tr>`;
      }
      return html;
    }).join('');

    const opOptionsHtml = operators.map((op) => (
      `<option value="${escapeHtml(op.id)}" data-name="${escapeHtml(op.operator_name)}" data-service="${escapeHtml(op.service_type)}">${escapeHtml(op.operator_name)} (${escapeHtml(op.service_type)})</option>`
    )).join('');

    const extraCss = `
      .b2c-wrap { width: 100%; }
      .b2c-header {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        margin-bottom: 10px;
      }
      .b2c-title { margin: 0; font-size: 16px; font-weight: 800; color: #0f2942; display: flex; align-items: center; gap: 8px; }
      .b2c-scope-badge {
        font-size: 10.5px; font-weight: 800; padding: 3px 9px; border-radius: 999px;
        background: rgba(14,165,233,0.12); color: #0369a1; border: 1px solid rgba(14,165,233,0.28);
      }
      .b2c-toolbar {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        padding: 10px 12px; margin-bottom: 10px;
      }
      .b2c-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
      .b2c-tab {
        border: 1px solid #cbd5e1; background: #fff; color: #334155; font-size: 12px; font-weight: 700;
        padding: 5px 12px; border-radius: 8px; cursor: pointer;
      }
      .b2c-tab.active {
        background: linear-gradient(135deg, #1e3a8a, #2563eb); color: #fff; border-color: #1d4ed8;
        box-shadow: 0 4px 10px rgba(37,99,235,0.25);
      }
      .b2c-search {
        height: 32px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12px; min-width: 210px;
      }
      .b2c-btn-primary {
        height: 32px; padding: 0 14px; border: none; border-radius: 8px; font-size: 12px; font-weight: 800;
        background: linear-gradient(135deg, #059669, #10b981); color: #fff; cursor: pointer;
        display: inline-flex; align-items: center; gap: 6px;
      }
      .b2c-btn-accent {
        height: 32px; padding: 0 13px; border: none; border-radius: 8px; font-size: 12px; font-weight: 800;
        background: linear-gradient(135deg, #4338ca, #6366f1); color: #fff; cursor: pointer;
        display: inline-flex; align-items: center; gap: 6px;
      }
      .b2c-sim-bar {
        display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; margin-bottom: 10px;
        background: linear-gradient(135deg, #f0f9ff, #ecfdf5); border: 1px solid #bae6fd; border-radius: 10px;
        font-size: 12px;
      }
      .b2c-table-card { overflow-x: auto; padding: 0; }
      .b2c-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .b2c-table th {
        background: #0f2942; color: #f8fafc; font-weight: 700; font-size: 11px; text-transform: uppercase;
        letter-spacing: .03em; padding: 8px 9px; white-space: nowrap; text-align: left;
      }
      .b2c-table td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
      .b2c-default-row:hover { background: #f8fafc; }
      .b2c-spec-row { background: #f8fafc; }
      .b2c-op-cell { display: flex; align-items: center; gap: 8px; }
      .b2c-op-logo { width: 26px; height: 26px; border-radius: 6px; object-fit: contain; background: #fff; border: 1px solid #e2e8f0; }
      .b2c-op-name { font-weight: 800; color: #0f172a; font-size: 12.5px; }
      .b2c-op-meta { font-size: 11px; color: #64748b; display: flex; align-items: center; gap: 5px; }
      .b2c-svc-pill { padding: 1px 6px; border-radius: 5px; font-size: 10px; font-weight: 800; }
      .b2c-svc-mobile { background: #dbeafe; color: #1d4ed8; }
      .b2c-svc-dth { background: #fae8ff; color: #86198f; }
      .b2c-svc-bbps { background: #dcfce7; color: #15803d; }
      .b2c-amt-badge-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .b2c-amt-pill { font-size: 10.5px; font-weight: 800; padding: 2px 8px; border-radius: 999px; }
      .b2c-amt-pill.all { background: #e2e8f0; color: #334155; }
      .b2c-amt-pill.spec { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
      .b2c-add-spec-btn {
        font-size: 10.5px; font-weight: 800; padding: 2px 7px; border-radius: 6px;
        border: 1px dashed #2563eb; background: #eff6ff; color: #1d4ed8; cursor: pointer;
      }
      .b2c-add-spec-btn:hover { background: #dbeafe; }
      .b2c-input-prefix {
        display: inline-flex; align-items: center; border: 1px solid #cbd5e1; border-radius: 7px;
        background: #fff; overflow: hidden; height: 29px; width: 104px;
      }
      .b2c-input-prefix.compact { width: 82px; }
      .b2c-input-prefix span {
        padding: 0 6px; font-size: 11px; font-weight: 800; color: #475569; background: #f1f5f9; height: 100%;
        display: inline-flex; align-items: center;
      }
      .b2c-num-input {
        width: 100%; border: none; outline: none; padding: 0 6px; font-size: 12px; font-weight: 700; color: #0f172a; background: transparent;
      }
      .b2c-cb-pair { display: flex; align-items: center; gap: 5px; }
      .b2c-spec-tag { font-size: 11px; font-weight: 700; color: #4f46e5; padding-left: 10px; }
      .b2c-val-chip { font-size: 11.5px; font-weight: 800; padding: 2px 8px; border-radius: 6px; display: inline-block; }
      .b2c-val-chip.margin { background: #e0f2fe; color: #0369a1; }
      .b2c-val-chip.comm { background: #ede9fe; color: #6d28d9; }
      .b2c-val-chip.cb { background: #dcfce7; color: #15803d; }
      .b2c-spec-actions { display: inline-flex; gap: 4px; align-items: center; }
      .b2c-mini-btn {
        border: 1px solid #cbd5e1; background: #fff; border-radius: 6px; padding: 2px 7px;
        font-size: 10.5px; font-weight: 800; cursor: pointer;
      }
      .b2c-mini-btn.edit { color: #1d4ed8; border-color: #93c5fd; }
      .b2c-mini-btn.on { background: #dcfce7; color: #15803d; border-color: #86efac; }
      .b2c-mini-btn.off { background: #fee2e2; color: #b91c1c; border-color: #fca5a5; }
      .b2c-mini-btn.del { color: #dc2626; border-color: #fca5a5; }
      .b2c-switch { position: relative; display: inline-block; width: 34px; height: 18px; margin: 0; }
      .b2c-switch input { opacity: 0; width: 0; height: 0; }
      .b2c-slider {
        position: absolute; cursor: pointer; inset: 0; background: #cbd5e1; border-radius: 999px; transition: .2s;
      }
      .b2c-slider:before {
        position: absolute; content: ""; height: 14px; width: 14px; left: 2px; bottom: 2px;
        background: #fff; border-radius: 50%; transition: .2s;
      }
      .b2c-switch input:checked + .b2c-slider { background: #10b981; }
      .b2c-switch input:checked + .b2c-slider:before { transform: translateX(16px); }
      .b2c-modal-backdrop {
        display: none; position: fixed; inset: 0; z-index: 9999; background: rgba(15,23,42,0.55);
        backdrop-filter: blur(4px); align-items: center; justify-content: center; padding: 14px;
      }
      .b2c-modal-box {
        width: 100%; max-width: 520px; background: #fff; border-radius: 14px;
        box-shadow: 0 22px 48px rgba(15,23,42,0.3); overflow: hidden;
      }
      .b2c-modal-hd {
        background: #0f2942; color: #fff; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center;
      }
      .b2c-modal-bd { padding: 16px; }
      .b2c-fg { margin-bottom: 10px; }
      .b2c-fg label { display: block; font-size: 11.5px; font-weight: 800; color: #334155; margin-bottom: 4px; }
      .b2c-ctrl {
        width: 100%; height: 34px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0 10px; font-size: 12.5px; font-weight: 600;
      }
    `;

    const bodyHtml = `
      <div class="b2c-wrap">
        <div class="b2c-header">
          <div>
            <h4 class="b2c-title">
              <i class="fa fa-percent text-primary"></i>
              B2C Margin, Commission &amp; Cashback Rules
              <span class="b2c-scope-badge">Direct Signup Users Only (USER)</span>
            </h4>
            <div class="text-muted" style="font-size:11.5px;">
              <strong>Margin (&#8377;)</strong> &amp; <strong>Commission (%)</strong> reduce payable amount upfront.
              <strong>Cashback (&#8377; / %)</strong> credits to user Wallet after recharge succeeds. Specific amount/range overrides All Amount.
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span class="badge badge-light border" style="font-size:11px;padding:6px 10px;">Operators: <strong>${operators.length}</strong> | Active Default: <strong>${activeDefaultCount}</strong> | Specific Rules: <strong>${totalSpecificRules}</strong></span>
            <button type="button" class="b2c-btn-accent" id="b2cNewRuleTopBtn"><i class="fa fa-plus"></i> Add Specific Amount Rule</button>
            <button type="button" class="b2c-btn-primary" id="b2cSaveAllBtn"><i class="fa fa-save"></i> Save All Default Rules</button>
          </div>
        </div>

        <div class="card-3d b2c-toolbar">
          <div class="b2c-tabs" id="b2cServiceTabs">
            <button type="button" class="b2c-tab active" data-group="">All Operators (${operators.length})</button>
            <button type="button" class="b2c-tab" data-group="Mobile">Mobile Recharge</button>
            <button type="button" class="b2c-tab" data-group="DTH">DTH</button>
            <button type="button" class="b2c-tab" data-group="BBPS">BBPS &amp; Utilities</button>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <input type="search" id="b2cOpSearch" class="b2c-search" placeholder="Search operator or amount...">
            <span id="b2cSaveToast" style="font-size:12px;font-weight:800;"></span>
          </div>
        </div>

        <div class="b2c-sim-bar">
          <strong style="color:#0369a1;"><i class="fa fa-calculator"></i> Live B2C Simulator:</strong>
          <select id="b2cSimOp" class="b2c-ctrl" style="width:185px;height:28px;font-size:12px;">
            ${opOptionsHtml || '<option value="">No Operators</option>'}
          </select>
          <input id="b2cSimAmt" type="number" min="1" step="1" value="299" class="b2c-ctrl" style="width:95px;height:28px;font-size:12px;" placeholder="Amount">
          <button type="button" id="b2cSimRunBtn" class="b2c-tab active" style="height:28px;padding:0 10px;">Preview</button>
          <span id="b2cSimOut" style="font-weight:700;color:#0f172a;">Select operator &amp; amount to preview USER checkout breakdown.</span>
        </div>

        <div class="card-3d b2c-table-card">
          <table class="b2c-table" id="b2cMarginTable">
            <thead>
              <tr>
                <th style="width:42px;text-align:center;">#</th>
                <th>Operator (Mobile / DTH / BBPS)</th>
                <th>Amount Scope</th>
                <th>Margin (&#8377; Instant Off)</th>
                <th>Commission (% Instant Off)</th>
                <th>Cashback (&#8377; + % Post-Success)</th>
                <th style="width:125px;text-align:center;">Status / Actions</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml || '<tr><td colspan="7" class="text-center py-4 text-muted">No operators added yet. Please add operators under Admin &rarr; Operator &rarr; Add Operator.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="b2c-modal-backdrop" id="b2cRuleModal">
        <div class="b2c-modal-box">
          <div class="b2c-modal-hd">
            <strong id="b2cModalTitle"><i class="fa fa-sliders"></i> Add Specific Amount / Range Rule</strong>
            <button type="button" id="b2cCloseModal" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
          </div>
          <div class="b2c-modal-bd">
            <input type="hidden" id="b2cRuleId">
            <div class="b2c-fg">
              <label for="b2cRuleOp">Operator *</label>
              <select id="b2cRuleOp" class="b2c-ctrl">${opOptionsHtml}</select>
            </div>
            <div class="b2c-fg">
              <label for="b2cRuleAmounts">Amounts (Blank = All Amounts; Examples: <code>299</code> or <code>100-200, 500-800</code>)</label>
              <input id="b2cRuleAmounts" type="text" class="b2c-ctrl" placeholder="e.g. 299 or 100-200, 500-800">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="b2c-fg">
                <label for="b2cRuleMargin">Margin (&#8377; Upfront Off)</label>
                <input id="b2cRuleMargin" type="number" step="0.01" min="0" class="b2c-ctrl" placeholder="e.g. 2">
              </div>
              <div class="b2c-fg">
                <label for="b2cRuleComm">Commission (% Upfront Off)</label>
                <input id="b2cRuleComm" type="number" step="0.01" min="0" max="100" class="b2c-ctrl" placeholder="e.g. 1">
              </div>
              <div class="b2c-fg">
                <label for="b2cRuleCbFlat">Cashback Flat (&#8377; After Success)</label>
                <input id="b2cRuleCbFlat" type="number" step="0.01" min="0" class="b2c-ctrl" placeholder="e.g. 5">
              </div>
              <div class="b2c-fg">
                <label for="b2cRuleCbPct">Cashback % (After Success)</label>
                <input id="b2cRuleCbPct" type="number" step="0.01" min="0" max="100" class="b2c-ctrl" placeholder="e.g. 1.5">
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
              <label style="font-size:12px;font-weight:700;display:flex;align-items:center;gap:6px;margin:0;">
                <input id="b2cRuleActive" type="checkbox" checked> Rule Active
              </label>
              <div style="display:flex;gap:8px;">
                <button type="button" id="b2cCancelModal" class="b2c-tab">Cancel</button>
                <button type="button" id="b2cSaveRuleBtn" class="b2c-btn-primary"><i class="fa fa-check"></i> Save Rule</button>
              </div>
            </div>
            <div id="b2cModalMsg" style="margin-top:8px;font-size:12px;font-weight:700;"></div>
          </div>
        </div>
      </div>

      <script>
        (function () {
          var activeGroup = '';
          var toastEl = document.getElementById('b2cSaveToast');
          function setToast(ok, txt) {
            if (!toastEl) return;
            toastEl.style.color = ok ? '#059669' : '#dc2626';
            toastEl.textContent = txt || '';
          }

          function applyFilter() {
            var q = String((document.getElementById('b2cOpSearch') || {}).value || '').trim().toLowerCase();
            document.querySelectorAll('#b2cMarginTable tbody tr[data-op-id]').forEach(function (tr) {
              var grp = String(tr.getAttribute('data-service-group') || '');
              var text = tr.textContent.toLowerCase();
              var grpOk = !activeGroup || grp.toLowerCase() === activeGroup.toLowerCase();
              var qOk = !q || text.indexOf(q) !== -1;
              tr.style.display = (grpOk && qOk) ? '' : 'none';
            });
          }

          document.querySelectorAll('#b2cServiceTabs .b2c-tab').forEach(function (btn) {
            btn.addEventListener('click', function () {
              document.querySelectorAll('#b2cServiceTabs .b2c-tab').forEach(function (b) { b.classList.remove('active'); });
              btn.classList.add('active');
              activeGroup = btn.getAttribute('data-group') || '';
              applyFilter();
            });
          });
          var searchEl = document.getElementById('b2cOpSearch');
          if (searchEl) searchEl.addEventListener('input', applyFilter);

          // Bulk Save Default ("All Amounts") Rules
          var saveAllBtn = document.getElementById('b2cSaveAllBtn');
          if (saveAllBtn) {
            saveAllBtn.addEventListener('click', async function () {
              var items = [];
              document.querySelectorAll('#b2cMarginTable tbody tr.b2c-default-row').forEach(function (tr) {
                items.push({
                  ruleId: tr.getAttribute('data-rule-id') || null,
                  operatorId: tr.getAttribute('data-op-id'),
                  operatorName: tr.getAttribute('data-op-name'),
                  serviceType: tr.getAttribute('data-service-type'),
                  marginFlat: (tr.querySelector('[data-def-margin]') || {}).value || '0',
                  commissionPercent: (tr.querySelector('[data-def-comm]') || {}).value || '0',
                  cashbackFlat: (tr.querySelector('[data-def-cb-flat]') || {}).value || '0',
                  cashbackPercent: (tr.querySelector('[data-def-cb-pct]') || {}).value || '0',
                  isActive: Boolean((tr.querySelector('[data-def-active]') || {}).checked),
                });
              });
              saveAllBtn.disabled = true;
              setToast(true, 'Saving rules...');
              try {
                var res = await fetch('/api/admin/b2c-setting/margin/bulk-save', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ items: items }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to save.');
                setToast(true, 'Saved ' + (data.savedCount || items.length) + ' rule(s)!');
                setTimeout(function () { window.location.reload(); }, 450);
              } catch (err) {
                setToast(false, err.message || 'Save failed.');
                saveAllBtn.disabled = false;
              }
            });
          }

          // Specific Rule Modal
          var modal = document.getElementById('b2cRuleModal');
          var modalTitle = document.getElementById('b2cModalTitle');
          var ruleIdIn = document.getElementById('b2cRuleId');
          var ruleOpIn = document.getElementById('b2cRuleOp');
          var ruleAmtIn = document.getElementById('b2cRuleAmounts');
          var ruleMarginIn = document.getElementById('b2cRuleMargin');
          var ruleCommIn = document.getElementById('b2cRuleComm');
          var ruleCbFlatIn = document.getElementById('b2cRuleCbFlat');
          var ruleCbPctIn = document.getElementById('b2cRuleCbPct');
          var ruleActIn = document.getElementById('b2cRuleActive');
          var modalMsg = document.getElementById('b2cModalMsg');

          function openRuleModal(opts) {
            if (!modal) return;
            opts = opts || {};
            if (modalTitle) modalTitle.innerHTML = opts.id ? '<i class="fa fa-pencil"></i> Edit Specific Amount Rule' : '<i class="fa fa-plus"></i> Add Specific Amount / Range Rule';
            if (ruleIdIn) ruleIdIn.value = opts.id || '';
            if (ruleOpIn && opts.operatorId) ruleOpIn.value = opts.operatorId;
            if (ruleAmtIn) ruleAmtIn.value = opts.amountsSpec || '';
            if (ruleMarginIn) ruleMarginIn.value = opts.marginFlat || '';
            if (ruleCommIn) ruleCommIn.value = opts.commissionPercent || '';
            if (ruleCbFlatIn) ruleCbFlatIn.value = opts.cashbackFlat || '';
            if (ruleCbPctIn) ruleCbPctIn.value = opts.cashbackPercent || '';
            if (ruleActIn) ruleActIn.checked = opts.isActive !== false;
            if (modalMsg) modalMsg.textContent = '';
            modal.style.display = 'flex';
          }

          document.getElementById('b2cNewRuleTopBtn')?.addEventListener('click', function () { openRuleModal({}); });
          document.getElementById('b2cCloseModal')?.addEventListener('click', function () { modal.style.display = 'none'; });
          document.getElementById('b2cCancelModal')?.addEventListener('click', function () { modal.style.display = 'none'; });
          modal?.addEventListener('click', function (ev) { if (ev.target === modal) modal.style.display = 'none'; });

          document.querySelectorAll('[data-open-rule-modal]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              openRuleModal({ operatorId: btn.getAttribute('data-op-id') });
            });
          });
          document.querySelectorAll('[data-edit-rule]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                openRuleModal(JSON.parse(btn.getAttribute('data-edit-rule')));
              } catch (_) {}
            });
          });

          document.getElementById('b2cSaveRuleBtn')?.addEventListener('click', async function () {
            var btn = document.getElementById('b2cSaveRuleBtn');
            var opSel = ruleOpIn && ruleOpIn.selectedIndex >= 0 ? ruleOpIn.options[ruleOpIn.selectedIndex] : null;
            var payload = {
              id: ruleIdIn ? ruleIdIn.value : '',
              operatorId: ruleOpIn ? ruleOpIn.value : '',
              operatorName: opSel ? (opSel.getAttribute('data-name') || '') : '',
              serviceType: opSel ? (opSel.getAttribute('data-service') || 'Mobile Recharge') : 'Mobile Recharge',
              amountsSpec: ruleAmtIn ? ruleAmtIn.value : '',
              marginFlat: ruleMarginIn ? ruleMarginIn.value : '0',
              commissionPercent: ruleCommIn ? ruleCommIn.value : '0',
              cashbackFlat: ruleCbFlatIn ? ruleCbFlatIn.value : '0',
              cashbackPercent: ruleCbPctIn ? ruleCbPctIn.value : '0',
              isActive: ruleActIn ? ruleActIn.checked : true,
            };
            btn.disabled = true;
            if (modalMsg) { modalMsg.style.color = '#0284c7'; modalMsg.textContent = 'Saving rule...'; }
            try {
              var res = await fetch('/api/admin/b2c-setting/margin/save-rule', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              });
              var data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Could not save rule.');
              window.location.reload();
            } catch (err) {
              if (modalMsg) { modalMsg.style.color = '#dc2626'; modalMsg.textContent = err.message; }
              btn.disabled = false;
            }
          });

          document.querySelectorAll('[data-toggle-rule]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.getAttribute('data-toggle-rule');
              var res = await fetch('/api/admin/b2c-setting/margin/' + encodeURIComponent(id) + '/toggle', {
                method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
              });
              if (res.ok) window.location.reload();
            });
          });

          document.querySelectorAll('[data-delete-rule]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              if (!window.confirm('Delete this specific amount rule?')) return;
              var id = btn.getAttribute('data-delete-rule');
              var res = await fetch('/api/admin/b2c-setting/margin/' + encodeURIComponent(id) + '/delete', {
                method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
              });
              if (res.ok) window.location.reload();
            });
          });

          async function runSimulator() {
            var opId = (document.getElementById('b2cSimOp') || {}).value || '';
            var amt = (document.getElementById('b2cSimAmt') || {}).value || '299';
            var out = document.getElementById('b2cSimOut');
            if (!opId || !out) return;
            try {
              var res = await fetch('/api/admin/b2c-setting/margin/preview?operatorId=' + encodeURIComponent(opId) + '&amount=' + encodeURIComponent(amt), {
                credentials: 'same-origin',
              });
              var d = await res.json();
              if (!res.ok) throw new Error(d.error || 'Preview error');
              var b = d.breakdown;
              out.innerHTML = 'Value: <strong>&#8377;' + b.rechargeValueFormatted + '</strong> | ' +
                'Margin: <strong style="color:#0369a1;">-&#8377;' + b.marginFormatted + '</strong> | ' +
                'Comm (' + b.commissionPercent + '%): <strong style="color:#6d28d9;">-&#8377;' + b.commissionFormatted + '</strong> | ' +
                'User Pays: <strong style="color:#15803d;">&#8377;' + b.payableFormatted + '</strong> | ' +
                'Cashback After Recharge: <strong style="color:#b45309;">+&#8377;' + b.cashbackFormatted + '</strong> (' + b.matchedAmountLabel + ')';
            } catch (e) {
              out.textContent = e.message;
            }
          }
          document.getElementById('b2cSimRunBtn')?.addEventListener('click', runSimulator);
          document.getElementById('b2cSimOp')?.addEventListener('change', runSimulator);
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'B2C Margin Settings - Admin Panel',
      activePath: '/admin/b2c-setting/margin',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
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

  function parseNonNegMinor(val, label) {
    const n = Number(val === '' || val === null || val === undefined ? 0 : val);
    if (!Number.isFinite(n) || n < 0) throw httpError(`${label} must be a non-negative number.`, 400);
    return Math.round(n * 100);
  }

  function parsePct(val, label) {
    const n = Number(val === '' || val === null || val === undefined ? 0 : val);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw httpError(`${label} must be between 0 and 100.`, 400);
    return Number(n.toFixed(4));
  }

  async function upsertRuleRecord(client, item) {
    const operatorId = String(item.operatorId || '').trim();
    if (!UUID_REGEX.test(operatorId)) throw httpError('Valid operator ID is required.', 400);
    const opRes = await client.query(
      'SELECT id, operator_name, service_type FROM operator_definitions WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [operatorId],
    );
    if (!opRes.rowCount) throw httpError('Operator not found.', 404);
    const op = opRes.rows[0];

    const amountsSpec = parseAndValidateAmountsSpec(item.amountsSpec || '');
    const marginFlatMinor = parseNonNegMinor(item.marginFlat, 'Margin (₹)');
    const commissionPercent = parsePct(item.commissionPercent, 'Commission (%)');
    const cashbackFlatMinor = parseNonNegMinor(item.cashbackFlat, 'Cashback Flat (₹)');
    const cashbackPercent = parsePct(item.cashbackPercent, 'Cashback (%)');
    const isActive = item.isActive !== false;

    const existingId = item.id || item.ruleId;
    if (existingId && UUID_REGEX.test(String(existingId))) {
      await client.query(
        `UPDATE b2c_margin_rules
         SET operator_id = $1, operator_name = $2, service_type = $3, amounts_spec = $4,
             margin_flat_minor = $5, commission_percent = $6, cashback_flat_minor = $7,
             cashback_percent = $8, is_active = $9, updated_at = now()
         WHERE id = $10`,
        [op.id, op.operator_name, op.service_type, amountsSpec, String(marginFlatMinor), commissionPercent, String(cashbackFlatMinor), cashbackPercent, isActive, existingId],
      );
      return existingId;
    }

    const dupRes = await client.query(
      'SELECT id FROM b2c_margin_rules WHERE operator_id = $1 AND amounts_spec = $2 LIMIT 1',
      [op.id, amountsSpec],
    );
    if (dupRes.rowCount > 0) {
      await client.query(
        `UPDATE b2c_margin_rules
         SET operator_name = $1, service_type = $2, margin_flat_minor = $3, commission_percent = $4,
             cashback_flat_minor = $5, cashback_percent = $6, is_active = $7, updated_at = now()
         WHERE id = $8`,
        [op.operator_name, op.service_type, String(marginFlatMinor), commissionPercent, String(cashbackFlatMinor), cashbackPercent, isActive, dupRes.rows[0].id],
      );
      return dupRes.rows[0].id;
    }

    const ins = await client.query(
      `INSERT INTO b2c_margin_rules (
         operator_id, operator_name, service_type, amounts_spec,
         margin_flat_minor, commission_percent, cashback_flat_minor, cashback_percent, is_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [op.id, op.operator_name, op.service_type, amountsSpec, String(marginFlatMinor), commissionPercent, String(cashbackFlatMinor), cashbackPercent, isActive],
    );
    return ins.rows[0].id;
  }

  async function handleBulkSaveB2cDefaults(request, response, input = {}) {
    await ensureB2cMarginTable(db);
    const items = Array.isArray(input.items) ? input.items : [];
    const client = await db.connect();
    let savedCount = 0;
    try {
      await client.query('BEGIN');
      for (const item of items) {
        await upsertRuleRecord(client, { ...item, amountsSpec: '' });
        savedCount += 1;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    sendJson(response, 200, { ok: true, savedCount });
  }

  async function handleSaveB2cRule(request, response, input = {}) {
    await ensureB2cMarginTable(db);
    const client = await db.connect();
    let id = null;
    try {
      await client.query('BEGIN');
      id = await upsertRuleRecord(client, input);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    sendJson(response, 200, { ok: true, id });
  }

  async function handleToggleB2cRule(request, response, ruleId) {
    if (!UUID_REGEX.test(String(ruleId || ''))) throw httpError('Invalid rule ID.', 400);
    await ensureB2cMarginTable(db);
    const upd = await db.query(
      'UPDATE b2c_margin_rules SET is_active = NOT is_active, updated_at = now() WHERE id = $1 RETURNING id, is_active',
      [ruleId],
    );
    if (!upd.rowCount) throw httpError('Rule not found.', 404);
    sendJson(response, 200, { ok: true, rule: upd.rows[0] });
  }

  async function handleDeleteB2cRule(request, response, ruleId) {
    if (!UUID_REGEX.test(String(ruleId || ''))) throw httpError('Invalid rule ID.', 400);
    await ensureB2cMarginTable(db);
    const del = await db.query('DELETE FROM b2c_margin_rules WHERE id = $1 RETURNING id', [ruleId]);
    if (!del.rowCount) throw httpError('Rule not found.', 404);
    sendJson(response, 200, { ok: true, deletedId: ruleId });
  }

  async function handlePreviewB2cRule(request, response, searchParams) {
    await ensureB2cMarginTable(db);
    const operatorId = String(searchParams.get('operatorId') || '').trim();
    const amt = Number(searchParams.get('amount') || 0);
    if (!UUID_REGEX.test(operatorId)) throw httpError('Valid operator ID is required.', 400);
    const rulesRes = await db.query('SELECT * FROM b2c_margin_rules WHERE operator_id = $1 AND is_active = true', [operatorId]);
    const matched = resolveBestB2cRule(rulesRes.rows || [], { operatorId, amountRupees: amt });
    const breakdown = calculateB2cBreakdown({ rechargeValueRupees: amt, rule: matched });
    sendJson(response, 200, { ok: true, breakdown });
  }

  return {
    sendAdminB2cMarginPage,
    handleBulkSaveB2cDefaults,
    handleSaveB2cRule,
    handleToggleB2cRule,
    handleDeleteB2cRule,
    handlePreviewB2cRule,
  };
};
