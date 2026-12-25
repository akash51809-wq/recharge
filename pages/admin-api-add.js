'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { getClientIp, verifyIpWhitelisted } = require('../lib/client-ip');
const {
  extractTextFromDocumentBuffer,
  parseApiDocumentationText,
  matchDocumentAgainstTemplates,
} = require('../lib/api-doc-parser');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AVAILABLE_SERVICES = ['Mobile', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'FASTag'];
const MAX_DOC_BYTES = 5 * 1024 * 1024;

function timingSafeStrEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function buildCallbackSlug(name) {
  const cleaned = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'api-endpoint';
}

module.exports = function createAdminApiAddPage({
  db,
  encryptServiceConfig,
  executeStockApiCall,
  assertSafePublicUrl,
  applyTemplateCredentials,
  DEFAULT_DEVELOPER_APIS,
  getGeneralSettings,
  dispatchBuyerCallback,
  reconcileSupplierOrderCallback,
  sendJson,
  httpError,
}) {
  async function ensureApiTablesAndPresets() {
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
      CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_api_connections_cb_slug ON admin_api_connections (lower(callback_slug)) WHERE callback_slug IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_admin_api_connections_created ON admin_api_connections (created_at DESC);
    `);

    if (Array.isArray(DEFAULT_DEVELOPER_APIS) && DEFAULT_DEVELOPER_APIS.length > 0) {
      for (const tpl of DEFAULT_DEVELOPER_APIS) {
        await db.query(
          `INSERT INTO developer_api_templates (
             name, developer_name, service_type, description, is_active, required_parameters, config
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
           ON CONFLICT (name) DO NOTHING`,
          [
            tpl.name,
            tpl.developer_name || '',
            tpl.service_type || 'Mobile Recharge',
            tpl.description || '',
            tpl.is_active !== false,
            JSON.stringify(tpl.required_parameters || []),
            JSON.stringify(tpl.config || {}),
          ],
        ).catch(() => {});
      }
    }
  }

  async function sendAdminApiAddPage(admin, response, requestHostIp = '') {
    await ensureApiTablesAndPresets();

    const tplRes = await db.query(
      `SELECT id, name, developer_name, service_type, description, required_parameters, config
       FROM developer_api_templates
       WHERE is_active = true
       ORDER BY name ASC`,
    ).catch(() => ({ rows: [] }));

    const templates = (tplRes.rows && tplRes.rows.length > 0)
      ? tplRes.rows
      : (DEFAULT_DEVELOPER_APIS || []).map((t, i) => ({ ...t, id: `preset-${i + 1}` }));

    const ourIpAddress = process.env.SERVER_PUBLIC_IP || requestHostIp || '116.202.172.205';
    const templatesJsonSafe = JSON.stringify(templates).replace(/</g, '\\u003c');

    const defaultCbSecret = crypto.randomBytes(16).toString('hex');
    const extraCss = `
      .aa-wrap { width: 100%; padding: 0; }
      .aa-alert {
        display: none;
        padding: 7px 12px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 700;
        margin-bottom: 8px;
      }
      .aa-alert.show { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .aa-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #065f46; }
      .aa-alert.err { background: #ffe4e6; border: 1px solid #fda4af; color: #be123c; }
      .aa-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        padding: 8px 12px 10px;
        margin-bottom: 8px;
      }
      .aa-sec-title {
        font-size: 11.5px;
        font-weight: 800;
        color: #0284c7;
        text-transform: uppercase;
        letter-spacing: 0.35px;
        margin: 0 0 7px;
        padding-bottom: 4px;
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .aa-sec-left { display: inline-flex; align-items: center; gap: 6px; }
      .aa-sec-left::before {
        content: "";
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        box-shadow: 0 0 0 2.5px rgba(14, 165, 233, 0.16);
      }
      .aa-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-bottom: 2px;
        white-space: nowrap;
      }
      .aa-lbl .req { color: #e11d48; }
      .aa-lbl .hint { color: #e11d48; font-style: italic; font-weight: 600; font-size: 9.5px; }
      .aa-input, .aa-select {
        width: 100%;
        height: 28px;
        padding: 3px 9px;
        font-size: 11.5px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 8px;
        box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.05);
        outline: none;
      }
      .aa-input:focus, .aa-select:focus {
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.18);
      }
      .aa-select-source { border: 1.5px solid #0284c7; font-weight: 800; }
      .aa-ip-box {
        background: #e9f1fa !important;
        color: #0f2942;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-weight: 800;
        text-align: center;
      }
      .aa-cb-box {
        background: #f0f9ff !important;
        border: 1px solid #bae6fd !important;
        color: #0369a1;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-weight: 700;
        font-size: 11px;
      }
      .aa-basic-grid {
        display: grid;
        grid-template-columns: 1.3fr 1.3fr 0.85fr;
        gap: 8px;
        align-items: end;
      }
      .aa-cb-grid {
        display: grid;
        grid-template-columns: 1.4fr 1fr;
        gap: 8px;
        align-items: end;
        margin-top: 7px;
      }
      @media (max-width: 1024px) {
        .aa-basic-grid, .aa-cb-grid { grid-template-columns: 1fr; }
      }
      .aa-svc-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
      }
      .aa-svc-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 9px;
        border-radius: 99px;
        background: rgba(244, 249, 255, 0.9);
        border: 1px solid #d4e3f3;
        font-size: 10.5px;
        font-weight: 700;
        color: #0f2942;
        margin: 0;
        cursor: pointer;
      }
      .aa-svc-pill input { accent-color: #0284c7; width: 12px; height: 12px; cursor: pointer; }
      .aa-cred-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: 8px;
      }
      .aa-doc-drop {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        background: linear-gradient(155deg, rgba(240, 249, 255, 0.9), rgba(224, 242, 254, 0.55));
        border: 1.5px dashed #38bdf8;
        border-radius: 10px;
        padding: 8px 12px;
        margin-bottom: 8px;
      }
      .aa-pipeline {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 6px;
        margin-bottom: 8px;
      }
      @media (max-width: 820px) { .aa-pipeline { grid-template-columns: repeat(2, 1fr); } }
      .aa-step-pill {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 9px;
        border-radius: 9px;
        font-size: 10.5px;
        font-weight: 800;
        background: #f1f5f9;
        color: #64748b;
        border: 1px solid #e2e8f0;
      }
      .aa-step-pill.running { background: #e0f2fe; color: #0369a1; border-color: #7dd3fc; }
      .aa-step-pill.done { background: #dcfce7; color: #047857; border-color: #86efac; }
      .aa-step-pill.err { background: #ffe4e6; color: #be123c; border-color: #fda4af; }
      .aa-dyn-box {
        background: rgba(244, 249, 255, 0.9);
        border: 1px solid #bae6fd;
        border-radius: 10px;
        padding: 8px 10px;
        margin-bottom: 8px;
      }
      .aa-tabs { display: flex; gap: 5px; margin-bottom: 7px; flex-wrap: wrap; }
      .aa-tab-btn {
        border: 1px solid #d4e3f3;
        background: #f4f9ff;
        color: #51657a;
        font-size: 11px;
        font-weight: 700;
        padding: 4px 11px;
        border-radius: 8px;
        cursor: pointer;
      }
      .aa-tab-btn.active {
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff;
        border-color: transparent;
      }
      .aa-tab-pane { display: none; }
      .aa-tab-pane.active { display: block; }
      .aa-ep-grid {
        display: grid;
        grid-template-columns: 2fr 0.7fr 0.7fr 1fr;
        gap: 7px;
        align-items: end;
      }
      @media (max-width: 960px) { .aa-ep-grid { grid-template-columns: 1fr 1fr; } }
      .aa-alert-row1 {
        display: grid;
        grid-template-columns: 1fr 1.6fr;
        gap: 8px;
        margin-bottom: 7px;
      }
      .aa-alert-row2 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      @media (max-width: 820px) {
        .aa-alert-row1, .aa-alert-row2 { grid-template-columns: 1fr; }
      }
      .aa-preview-box {
        background: #0f2942;
        color: #7dd3fc;
        border-radius: 9px;
        padding: 7px 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        max-height: 92px;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-all;
        margin-top: 6px;
      }
      .aa-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 12px;
        border-radius: 12px;
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        box-shadow: var(--card-shadow);
      }
      .aa-btn {
        height: 29px;
        padding: 0 14px;
        border: none;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 800;
        color: #fff;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .aa-btn:disabled { opacity: 0.6; cursor: not-allowed; }
      .aa-btn-emerald { background: linear-gradient(145deg, #34d399, #059669); box-shadow: 0 5px 12px -3px rgba(5, 150, 105, 0.36); }
      .aa-btn-cyan { background: linear-gradient(145deg, #38bdf8, #0284c7); box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.36); }
      .aa-btn-rose { background: linear-gradient(145deg, #fb7185, #e11d48); box-shadow: 0 5px 12px -3px rgba(225, 29, 72, 0.36); }
      .aa-modal {
        position: fixed;
        inset: 0;
        z-index: 1080;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 18px;
        background: rgba(15, 41, 66, 0.45);
        backdrop-filter: blur(3px);
      }
      .aa-modal.open { display: flex; }
      .aa-modal-card {
        width: min(460px, 100%);
        background: #ffffff;
        border-radius: 15px;
        border-top: 3px solid #f59e0b;
        box-shadow: 0 22px 55px rgba(15, 41, 66, 0.28);
        overflow: hidden;
      }
      .aa-modal-head {
        background: linear-gradient(180deg, #fffaf0, #fef3c7);
        padding: 11px 16px;
        border-bottom: 1px solid #fde68a;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13px;
        font-weight: 800;
        color: #92400e;
      }
      .aa-modal-body { padding: 14px 16px; font-size: 12.5px; color: #0f2942; font-weight: 600; }
      .aa-modal-foot { padding: 10px 16px; background: #f8fafc; border-top: 1px solid #e2e8f0; display: flex; justify-content: flex-end; gap: 8px; }
    `;

    const templateOptions = templates.map((t) => {
      const sub = t.developer_name ? ` (${t.developer_name})` : '';
      return `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}${escapeHtml(sub)}</option>`;
    }).join('');

    const servicePills = AVAILABLE_SERVICES.map((svc) => `
      <label class="aa-svc-pill">
        <input type="checkbox" name="services" value="${escapeHtml(svc)}" ${svc === 'Mobile' || svc === 'DTH' ? 'checked' : ''}>
        <span>${escapeHtml(svc)}</span>
      </label>`).join('');

    const bodyHtml = `
      <div class="aa-wrap">
        <div id="apiAddAlert" class="aa-alert" role="status" aria-live="polite"></div>

        <form id="adminApiAddForm" autocomplete="off">
          <!-- Card 1: API's Basic Details -->
          <section class="aa-card" aria-label="API Basic Details">
            <div class="aa-sec-title">
              <span class="aa-sec-left">API's Basic Details</span>
              <span id="sourceModeBadge" style="font-size:10.5px;font-weight:700;background:#e0f2fe;color:#0369a1;padding:2px 9px;border-radius:99px;">Choose Source</span>
            </div>

            <div class="aa-basic-grid">
              <div>
                <label class="aa-lbl" for="apiSourceSelect">Source (Preconfigured / Other) <span class="req">*</span></label>
                <select id="apiSourceSelect" name="source" class="aa-select aa-select-source" required>
                  <option value="">Select Source</option>
                  <optgroup label="Preconfigured APIs">
                    ${templateOptions}
                  </optgroup>
                  <optgroup label="New / Custom Document">
                    <option value="other">Other (Upload API Document)</option>
                  </optgroup>
                </select>
              </div>
              <div>
                <label class="aa-lbl" for="apiNameInput">API Name <span class="req">*</span></label>
                <input id="apiNameInput" name="name" type="text" class="aa-input" maxlength="100" required placeholder="Enter unique API Name manually (e.g. My Roundpay)">
              </div>
              <div>
                <label class="aa-lbl" for="ourIpInput">OUR IP ADDRESS</label>
                <input id="ourIpInput" type="text" class="aa-input aa-ip-box" value="${escapeHtml(ourIpAddress)}" readonly>
              </div>
            </div>

            <div class="aa-cb-grid">
              <div>
                <label class="aa-lbl" for="apiCallbackUrlBox">Callback URL <span class="hint">(Auto-generated per API Name — Share with provider for Balance / Status / Complain replies)</span></label>
                <div style="display:flex;gap:5px;align-items:center;">
                  <input id="apiCallbackUrlBox" name="callbackUrl" type="text" class="aa-input aa-cb-box" readonly value="https://.../CallBack/api/enter-api-name">
                  <button type="button" id="btnCopyCallback" class="aa-btn aa-btn-cyan" style="height:28px;padding:0 11px;font-size:11px;flex-shrink:0;" title="Copy Callback URL">
                    <i class="fa fa-copy"></i> Copy
                  </button>
                  <button type="button" id="btnCopySecuredCallback" class="aa-btn aa-btn-slate" style="height:28px;padding:0 10px;font-size:10.5px;flex-shrink:0;" title="Copy Callback URL with Secret Token">
                    <i class="fa fa-lock"></i> With Secret
                  </button>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:6px;margin-top:6px;align-items:center;">
                  <input id="apiCallbackSecretBox" type="text" class="aa-input font-monospace" style="height:26px;font-size:10.5px;" value="${escapeHtml(defaultCbSecret)}" placeholder="Callback Secret (HMAC / ?secret=)">
                  <input id="apiCallbackAllowedIps" type="text" class="aa-input font-monospace" style="height:26px;font-size:10.5px;" placeholder="Optional Callback Server IP(s), comma-separated">
                  <label style="display:inline-flex;align-items:center;gap:5px;font-size:10.5px;font-weight:700;color:#0f2942;margin:0;cursor:pointer;white-space:nowrap;">
                    <input id="chkRequireCbAuth" type="checkbox"> Require Auth
                  </label>
                </div>
              </div>
              <div>
                <span class="aa-lbl">Available Services</span>
                <div class="aa-svc-row">${servicePills}</div>
              </div>
            </div>
          </section>

          <!-- Dynamic Card 2A: Preconfigured API Credentials -->
          <section class="aa-card" id="presetCredentialsCard" style="display:none;" aria-label="Preconfigured API Credentials">
            <div class="aa-sec-title">
              <span class="aa-sec-left" id="presetCardTitle">Enter Required API Credentials</span>
              <button type="button" id="btnTestPresetBalance" class="aa-btn aa-btn-cyan" style="height:24px;padding:0 11px;font-size:10.5px;">
                <i class="fa fa-bolt"></i> Auto-Test Balance
              </button>
            </div>
            <div id="presetDesc" style="font-size:11px;font-weight:600;color:#51657a;margin-bottom:7px;"></div>
            <div class="aa-cred-grid" id="presetCredentialFields"></div>
            <div id="presetTestResult" class="aa-preview-box" style="display:none;"></div>
          </section>

          <!-- Dynamic Card 2B: Other Source -> Upload API Document + Match Check + Dynamic Required Fields + Auto Test -->
          <section class="aa-card" id="otherDocumentCard" style="display:none;" aria-label="Upload API Document and Auto Configure">
            <div class="aa-sec-title">
              <span class="aa-sec-left">Upload API Document (PDF / Notepad / Word) — Auto Read, Configure &amp; Test</span>
              <button type="button" id="btnRunOtherAutoTest" class="aa-btn aa-btn-cyan" style="height:24px;padding:0 11px;font-size:10.5px;">
                <i class="fa fa-play"></i> Auto-Test Balance
              </button>
            </div>

            <div class="aa-doc-drop">
              <div style="flex:1;min-width:220px;">
                <div style="font-size:11.5px;font-weight:800;color:#0f2942;">
                  <i class="fa fa-file-text-o text-primary mr-1"></i> Upload API Doc (.pdf, .txt, .doc, .docx, .json)
                </div>
                <div id="docFileName" style="font-size:10.5px;font-weight:600;color:#51657a;">Checks against Preconfigured APIs first. If new, configures required fields &amp; auto-tests!</div>
              </div>
              <label class="aa-btn aa-btn-cyan" style="margin:0;">
                <i class="fa fa-upload"></i> Choose Document
                <input type="file" id="apiDocFileInput" class="d-none" accept=".txt,.md,.pdf,.doc,.docx,.json,.html,.htm">
              </label>
            </div>

            <div class="aa-pipeline">
              <div class="aa-step-pill" id="stepReadDoc"><i class="fa fa-file-o"></i> 1. Read &amp; Match Check</div>
              <div class="aa-step-pill" id="stepAutoConfig"><i class="fa fa-cogs"></i> 2. Auto Configure</div>
              <div class="aa-step-pill" id="stepAutoTest"><i class="fa fa-bolt"></i> 3. Auto Testing</div>
              <div class="aa-step-pill" id="stepDone"><i class="fa fa-check-circle"></i> 4. Done</div>
            </div>

            <!-- Dynamic Required Credentials / URL Inputs Detected from Uploaded New Document -->
            <div class="aa-dyn-box" id="otherDynamicFieldsBox" style="display:none;">
              <div style="font-size:11px;font-weight:800;color:#0284c7;margin-bottom:6px;text-transform:uppercase;">
                <i class="fa fa-key mr-1"></i> Required API Details Detected From Document
              </div>
              <div class="aa-cred-grid" id="otherDynamicFieldsGrid"></div>
            </div>

            <div class="aa-tabs">
              <button type="button" class="aa-tab-btn active" data-other-tab="pane-bal">Balance API</button>
              <button type="button" class="aa-tab-btn" data-other-tab="pane-rch">Recharge API</button>
              <button type="button" class="aa-tab-btn" data-other-tab="pane-st">Status Check API</button>
              <button type="button" class="aa-tab-btn" data-other-tab="pane-disp">Dispute API</button>
            </div>

            <div class="aa-tab-pane active" id="pane-bal">
              <div class="aa-ep-grid">
                <div>
                  <label class="aa-lbl" for="otherBalUrl">Balance Check URL <span class="req">*</span></label>
                  <input id="otherBalUrl" type="text" class="aa-input" placeholder="https://api.provider.com/balance?user=...">
                </div>
                <div>
                  <label class="aa-lbl" for="otherBalMethod">Method</label>
                  <select id="otherBalMethod" class="aa-select"><option value="GET">GET</option><option value="POST">POST</option><option value="JSON">JSON</option></select>
                </div>
                <div>
                  <label class="aa-lbl" for="otherBalRespType">Response</label>
                  <select id="otherBalRespType" class="aa-select"><option value="JSON">JSON</option><option value="XML">XML</option></select>
                </div>
                <div>
                  <label class="aa-lbl" for="otherBalKey">Balance Key</label>
                  <input id="otherBalKey" type="text" class="aa-input" placeholder="balance">
                </div>
              </div>
            </div>

            <div class="aa-tab-pane" id="pane-rch">
              <div class="aa-ep-grid" style="grid-template-columns:2fr 0.7fr 0.9fr 1fr 1fr;margin-bottom:7px;">
                <div>
                  <label class="aa-lbl" for="otherRchUrl">Recharge URL</label>
                  <input id="otherRchUrl" type="text" class="aa-input" placeholder="https://api.provider.com/recharge?number={NUMBER}&amount={AMOUNT}&op={OPCODE}">
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchMethod">Method</label>
                  <select id="otherRchMethod" class="aa-select"><option value="GET">GET</option><option value="POST">POST</option><option value="JSON">JSON</option></select>
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchStatusKey">Status Key</label>
                  <input id="otherRchStatusKey" type="text" class="aa-input" placeholder="status">
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchSuccess">Success Codes</label>
                  <input id="otherRchSuccess" type="text" class="aa-input" placeholder="SUCCESS,1">
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchFailed">Failed Codes</label>
                  <input id="otherRchFailed" type="text" class="aa-input" placeholder="FAILED,0,3">
                </div>
              </div>
              <div class="aa-ep-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));">
                <div>
                  <label class="aa-lbl" for="otherRchPending">Pending Codes</label>
                  <input id="otherRchPending" type="text" class="aa-input" placeholder="PENDING,2">
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchSupplierKey">Supplier Txn ID Key</label>
                  <input id="otherRchSupplierKey" type="text" class="aa-input" placeholder="txnid">
                </div>
                <div>
                  <label class="aa-lbl" for="otherRchOptKey">Operator Txn ID Key</label>
                  <input id="otherRchOptKey" type="text" class="aa-input" placeholder="opid">
                </div>
              </div>
            </div>

            <div class="aa-tab-pane" id="pane-st">
              <div class="aa-ep-grid" style="grid-template-columns:2fr 1fr 1fr;">
                <div>
                  <label class="aa-lbl" for="otherStUrl">Status Check URL</label>
                  <input id="otherStUrl" type="text" class="aa-input" placeholder="https://api.provider.com/status?txnid={TXNID}">
                </div>
                <div>
                  <label class="aa-lbl" for="otherStSupplierKey">Supplier ID Key</label>
                  <input id="otherStSupplierKey" type="text" class="aa-input" placeholder="txnid">
                </div>
                <div>
                  <label class="aa-lbl" for="otherStOptKey">Operator ID Key</label>
                  <input id="otherStOptKey" type="text" class="aa-input" placeholder="opid">
                </div>
              </div>
            </div>

            <div class="aa-tab-pane" id="pane-disp">
              <div>
                <label class="aa-lbl" for="otherDispUrl">Dispute / Complaint URL</label>
                <input id="otherDispUrl" type="text" class="aa-input" placeholder="https://api.provider.com/complaint?txnid={TXNID}&reason={REASON}">
              </div>
            </div>

            <div id="otherTestPreview" class="aa-preview-box" style="display:none;"></div>
          </section>

          <!-- Card 3: Alert Settings -->
          <section class="aa-card" aria-label="Alert Settings">
            <h6 class="aa-sec-title"><span class="aa-sec-left">Alert Settings</span></h6>
            <div class="aa-alert-row1">
              <div>
                <label class="aa-lbl" for="waAlertNums">WhatsApp No (Max 3) <span class="hint">Eg: 9999999999,8888888888</span></label>
                <input id="waAlertNums" name="whatsappNumbers" type="text" class="aa-input" placeholder="WhatsApp numbers for message">
              </div>
              <div>
                <label class="aa-lbl" for="stopRehitMsgs">Stop Rehit For This Messages <span class="hint">(Separated By #)</span></label>
                <input id="stopRehitMsgs" name="stopRehitMessages" type="text" class="aa-input" placeholder="Type error messages with # separator">
              </div>
            </div>
            <div class="aa-alert-row2">
              <div>
                <label class="aa-lbl" for="alert1">First Low Balance Alert <span class="hint">Eg: 1,00,000</span></label>
                <input id="alert1" name="firstAlert" type="number" min="0" step="any" class="aa-input" placeholder="First Low Balance Alert">
              </div>
              <div>
                <label class="aa-lbl" for="alert2">Second Low Balance Alert <span class="hint">Eg: 50,000</span></label>
                <input id="alert2" name="secondAlert" type="number" min="0" step="any" class="aa-input" placeholder="Second Low Balance Alert">
              </div>
              <div>
                <label class="aa-lbl" for="alert3">Third Low Balance Alert <span class="hint">Eg: 10,000</span></label>
                <input id="alert3" name="thirdAlert" type="number" min="0" step="any" class="aa-input" placeholder="Third Low Balance Alert">
              </div>
            </div>
          </section>

          <div class="aa-footer">
            <a href="/admin/apis/list" style="font-size:11.5px;font-weight:700;color:#0284c7;text-decoration:none;">
              <i class="fa fa-list mr-1"></i> View API List
            </a>
            <div style="display:flex;gap:7px;">
              <button type="submit" id="btnSaveAdminApi" class="aa-btn aa-btn-emerald">
                <i class="fa fa-check-circle"></i> Save &amp; Add API
              </button>
              <button type="reset" id="btnResetAdminApi" class="aa-btn aa-btn-rose">
                <i class="fa fa-refresh"></i> Reset
              </button>
            </div>
          </div>
        </form>
      </div>

      <!-- Popup Modal when Uploaded Document matches a Preconfigured API -->
      <div class="aa-modal" id="docMatchModal" role="dialog" aria-modal="true" aria-labelledby="docMatchModalTitle">
        <div class="aa-modal-card">
          <div class="aa-modal-head">
            <span id="docMatchModalTitle"><i class="fa fa-exclamation-circle mr-1"></i> Preconfigured API Match Detected</span>
            <button type="button" id="btnCloseMatchModal" class="close" aria-label="Close">&times;</button>
          </div>
          <div class="aa-modal-body" id="docMatchModalText"></div>
          <div class="aa-modal-foot">
            <button type="button" id="btnDismissMatchModal" class="btn btn-sm btn-outline-secondary">Close</button>
            <button type="button" id="btnSwitchMatchedSource" class="aa-btn aa-btn-emerald">Use Preconfigured Source</button>
          </div>
        </div>
      </div>

      <script id="developerTemplatesJson" type="application/json">${templatesJsonSafe}</script>
    `;

    const extraScripts = `
      <script>
        (function () {
          var templates = [];
          try {
            templates = JSON.parse(document.getElementById('developerTemplatesJson').textContent || '[]');
          } catch (_) {}

          var form = document.getElementById('adminApiAddForm');
          var sourceSel = document.getElementById('apiSourceSelect');
          var nameInput = document.getElementById('apiNameInput');
          var cbUrlBox = document.getElementById('apiCallbackUrlBox');
          var btnCopyCb = document.getElementById('btnCopyCallback');
          var badge = document.getElementById('sourceModeBadge');
          var presetCard = document.getElementById('presetCredentialsCard');
          var presetTitle = document.getElementById('presetCardTitle');
          var presetDesc = document.getElementById('presetDesc');
          var presetFields = document.getElementById('presetCredentialFields');
          var presetPreview = document.getElementById('presetTestResult');
          var otherCard = document.getElementById('otherDocumentCard');
          var otherDynBox = document.getElementById('otherDynamicFieldsBox');
          var otherDynGrid = document.getElementById('otherDynamicFieldsGrid');
          var otherPreview = document.getElementById('otherTestPreview');
          var alertBox = document.getElementById('apiAddAlert');
          var matchModal = document.getElementById('docMatchModal');
          var matchModalText = document.getElementById('docMatchModalText');
          var btnSwitchMatched = document.getElementById('btnSwitchMatchedSource');

          var matchedTemplateObj = null;
          var parsedDocState = null;
          var lastBalanceResult = '';
          var lastTestStatus = 'untested';

          function esc(v) {
            return String(v || '').replace(/[&<>"']/g, function (c) {
              return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
          }

          function computeCallbackUrl() {
            var rawName = nameInput ? nameInput.value.trim() : '';
            var slug = rawName
              ? rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
              : 'enter-api-name';
            if (!slug) slug = 'api-endpoint';
            var origin = window.location.origin || (window.location.protocol + '//' + window.location.host);
            return origin + '/CallBack/api/' + slug;
          }

          function syncCallbackBox() {
            if (cbUrlBox) cbUrlBox.value = computeCallbackUrl();
          }

          syncCallbackBox();
          if (nameInput) nameInput.addEventListener('input', syncCallbackBox);

          if (btnCopyCb && cbUrlBox) {
            btnCopyCb.addEventListener('click', function () {
              if (!nameInput.value.trim()) {
                showAlert(false, '<span>Please enter API Name first to copy its unique Callback URL.</span>');
                nameInput.focus();
                return;
              }
              navigator.clipboard.writeText(cbUrlBox.value).then(function () {
                btnCopyCb.innerHTML = '<i class="fa fa-check"></i> Copied';
                setTimeout(function () { btnCopyCb.innerHTML = '<i class="fa fa-copy"></i> Copy'; }, 1800);
              }).catch(function () {});
            });
          }

          var btnCopySecuredCb = document.getElementById('btnCopySecuredCallback');
          if (btnCopySecuredCb && cbUrlBox) {
            btnCopySecuredCb.addEventListener('click', function () {
              if (!nameInput.value.trim()) {
                showAlert(false, '<span>Please enter API Name first to copy its secured Callback URL.</span>');
                nameInput.focus();
                return;
              }
              var secEl = document.getElementById('apiCallbackSecretBox');
              var sec = secEl ? secEl.value.trim() : '';
              var secured = sec ? (cbUrlBox.value + '?secret=' + encodeURIComponent(sec)) : cbUrlBox.value;
              navigator.clipboard.writeText(secured).then(function () {
                btnCopySecuredCb.innerHTML = '<i class="fa fa-check"></i> Copied';
                setTimeout(function () { btnCopySecuredCb.innerHTML = '<i class="fa fa-lock"></i> With Secret'; }, 1800);
              }).catch(function () {});
            });
          }

          function showAlert(ok, msgHtml) {
            if (!alertBox) return;
            alertBox.className = 'aa-alert show ' + (ok ? 'ok' : 'err');
            alertBox.innerHTML = msgHtml;
          }

          function setStep(id, state, label) {
            var el = document.getElementById(id);
            if (!el) return;
            el.className = 'aa-step-pill ' + state;
            if (label) el.innerHTML = label;
          }

          function openMatchModal(matchObj) {
            matchedTemplateObj = matchObj;
            if (matchModalText) {
              matchModalText.innerHTML = 'This API document is match from <strong>"' + esc(matchObj.name) + '"</strong>.' +
                (matchObj.reason ? '<div style="margin-top:6px;font-size:11.5px;color:#51657a;">Matched signature: ' + esc(matchObj.reason) + '</div>' : '') +
                '<div style="margin-top:6px;font-size:11.5px;color:#0284c7;">Please select "' + esc(matchObj.name) + '" from Source so you do not need manual document setup.</div>';
            }
            if (btnSwitchMatched) btnSwitchMatched.textContent = 'Switch to ' + matchObj.name;
            if (matchModal) matchModal.classList.add('open');
          }

          function closeMatchModal() {
            if (matchModal) matchModal.classList.remove('open');
          }

          if (document.getElementById('btnCloseMatchModal')) {
            document.getElementById('btnCloseMatchModal').addEventListener('click', closeMatchModal);
          }
          if (document.getElementById('btnDismissMatchModal')) {
            document.getElementById('btnDismissMatchModal').addEventListener('click', closeMatchModal);
          }
          if (btnSwitchMatched) {
            btnSwitchMatched.addEventListener('click', function () {
              if (matchedTemplateObj && sourceSel) {
                var targetOpt = Array.from(sourceSel.options).find(function (o) {
                  return String(o.value) === String(matchedTemplateObj.id) || o.textContent.toLowerCase().indexOf(matchedTemplateObj.name.toLowerCase()) === 0;
                });
                if (targetOpt) {
                  sourceSel.value = targetOpt.value;
                  sourceSel.dispatchEvent(new Event('change'));
                }
              }
              closeMatchModal();
            });
          }

          function renderPresetCredentials(tpl) {
            if (!presetFields) return;
            presetFields.innerHTML = '';
            var reqs = Array.isArray(tpl.required_parameters) ? tpl.required_parameters : [];
            reqs.forEach(function (p) {
              var div = document.createElement('div');
              var reqMark = p.required ? ' <span class="req">*</span>' : '';
              var lbl = '<label class="aa-lbl" for="pcred_' + esc(p.key) + '">' + esc(p.label || p.key) + reqMark + '</label>';
              if (p.type === 'select' && Array.isArray(p.options)) {
                var opts = p.options.map(function (o) {
                  return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>';
                }).join('');
                div.innerHTML = lbl + '<select class="aa-select" id="pcred_' + esc(p.key) + '" data-cred-key="' + esc(p.key) + '">' + opts + '</select>';
              } else {
                var inpType = p.type === 'password' ? 'password' : 'text';
                div.innerHTML = lbl + '<input type="' + inpType + '" class="aa-input" id="pcred_' + esc(p.key) + '" data-cred-key="' + esc(p.key) + '" placeholder="' + esc(p.placeholder || '') + '" ' + (p.required ? 'required' : '') + '>';
              }
              presetFields.appendChild(div);
            });
          }

          function encodeParamValue(val) {
            var s = String(val === undefined || val === null ? '' : val);
            if (/^\{[A-Za-z0-9_]+\}$/.test(s) || /^\[[A-Za-z0-9_]+\]$/.test(s)) {
              return s;
            }
            return encodeURIComponent(s);
          }

          function applyDynamicFieldsToUrls() {
            if (!parsedDocState) return;
            var dynVals = {};
            document.querySelectorAll('[data-other-dyn]').forEach(function (inp) {
              dynVals[inp.dataset.otherDyn] = inp.value.trim();
            });

            var updateUrlString = function (urlInputId, epObj) {
              var el = document.getElementById(urlInputId);
              if (!el || !epObj || !epObj.url) return;
              var base = epObj.url;
              if (dynVals.baseUrl) {
                try {
                  var oldU = new URL(base);
                  var newOrigin = dynVals.baseUrl.replace(/\/+$/, '');
                  base = newOrigin + oldU.pathname;
                } catch (_) {}
              }
              var params = Array.isArray(epObj.parameters) ? epObj.parameters : [];
              if (!params.length) { el.value = base; return; }
              var qs = params.map(function (p) {
                var val = p.value;
                if (dynVals[p.key] !== undefined && dynVals[p.key] !== '') val = dynVals[p.key];
                return encodeURIComponent(p.key) + '=' + encodeParamValue(val);
              }).join('&');
              el.value = base + '?' + qs;
            };

            updateUrlString('otherBalUrl', parsedDocState.balance);
            updateUrlString('otherRchUrl', parsedDocState.recharge);
            updateUrlString('otherStUrl', parsedDocState.statusCheck);
            updateUrlString('otherDispUrl', parsedDocState.dispute);
          }

          function renderDynamicOtherFields(fields) {
            if (!otherDynBox || !otherDynGrid) return;
            otherDynGrid.innerHTML = '';
            if (!Array.isArray(fields) || fields.length === 0) {
              otherDynBox.style.display = 'none';
              return;
            }
            fields.forEach(function (f) {
              var div = document.createElement('div');
              var t = f.fieldType === 'password' ? 'password' : 'text';
              div.innerHTML = '<label class="aa-lbl" for="ody_' + esc(f.key) + '">' + esc(f.label) + ' <span class="req">*</span></label>' +
                '<input type="' + t + '" class="aa-input" id="ody_' + esc(f.key) + '" data-other-dyn="' + esc(f.key) + '" value="' + esc(f.defaultValue || '') + '" placeholder="' + esc(f.placeholder || '') + '">';
              div.querySelector('input').addEventListener('input', applyDynamicFieldsToUrls);
              otherDynGrid.appendChild(div);
            });
            otherDynBox.style.display = 'block';
          }

          if (sourceSel) {
            sourceSel.addEventListener('change', function () {
              var val = sourceSel.value;
              parsedDocState = null;
              lastBalanceResult = '';
              lastTestStatus = 'untested';
              if (presetPreview) presetPreview.style.display = 'none';
              if (otherPreview) otherPreview.style.display = 'none';
              if (otherDynBox) otherDynBox.style.display = 'none';

              if (!val) {
                presetCard.style.display = 'none';
                otherCard.style.display = 'none';
                badge.textContent = 'Choose Source';
                return;
              }
              if (val === 'other') {
                presetCard.style.display = 'none';
                otherCard.style.display = 'block';
                badge.textContent = 'Document Auto-Configure Mode';
                return;
              }
              var tpl = templates.find(function (t) { return String(t.id) === String(val); });
              if (!tpl) return;
              otherCard.style.display = 'none';
              presetCard.style.display = 'block';
              badge.textContent = 'Preconfigured: ' + tpl.name;
              presetTitle.textContent = tpl.name + ' — Required Credentials';
              presetDesc.textContent = tpl.description || 'Fill your credentials below. Endpoints and operator codes auto-configure automatically.';
              // Keep API Name manual — NEVER auto-fill nameInput!
              renderPresetCredentials(tpl);
            });
          }

          document.querySelectorAll('[data-other-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              document.querySelectorAll('[data-other-tab]').forEach(function (b) { b.classList.remove('active'); });
              document.querySelectorAll('.aa-tab-pane').forEach(function (p) { p.classList.remove('active'); });
              btn.classList.add('active');
              var target = document.getElementById(btn.dataset.otherTab);
              if (target) target.classList.add('active');
            });
          });

          function splitUrlToBaseAndParams(rawUrl) {
            try {
              var u = new URL(rawUrl.trim());
              var params = [];
              u.searchParams.forEach(function (v, k) { params.push({ key: k, value: v }); });
              return { url: u.origin + u.pathname, params: params };
            } catch (_) {
              return { url: String(rawUrl || '').trim(), params: [] };
            }
          }

          async function runBalanceAutoTest(isPreset) {
            var previewEl = isPreset ? presetPreview : otherPreview;
            var payload = {};
            if (isPreset) {
              var creds = {};
              document.querySelectorAll('[data-cred-key]').forEach(function (inp) {
                creds[inp.dataset.credKey] = inp.value.trim();
              });
              payload = {
                sourceType: 'template',
                templateId: sourceSel.value,
                name: nameInput.value.trim(),
                credentials: creds,
              };
            } else {
              var balParts = splitUrlToBaseAndParams(document.getElementById('otherBalUrl').value);
              if (!balParts.url) throw new Error('Balance URL is required to run auto-test.');
              payload = {
                sourceType: 'other',
                url: balParts.url,
                requestType: document.getElementById('otherBalMethod').value,
                responseType: document.getElementById('otherBalRespType').value,
                parameters: balParts.params,
                balanceKey: document.getElementById('otherBalKey').value.trim(),
              };
            }

            if (previewEl) {
              previewEl.style.display = 'block';
              previewEl.textContent = 'Running live balance test call...';
            }

            var res = await fetch('/api/admin/apis/test-balance', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Live API test failed');

            lastBalanceResult = data.extractedBalance != null ? String(data.extractedBalance) : '';
            lastTestStatus = 'passed';
            if (previewEl) {
              var rawStr = data.parsedData ? JSON.stringify(data.parsedData, null, 2) : String(data.rawText || '');
              previewEl.textContent = 'HTTP ' + (data.status || 200) + ' OK (' + (data.latencyMs || 0) + 'ms) | Extracted Balance: ' + (lastBalanceResult || 'N/A') + '\\n' + rawStr;
            }
            return data;
          }

          var btnTestPreset = document.getElementById('btnTestPresetBalance');
          if (btnTestPreset) {
            btnTestPreset.addEventListener('click', async function () {
              btnTestPreset.disabled = true;
              try {
                await runBalanceAutoTest(true);
              } catch (err) {
                lastTestStatus = 'failed';
                if (presetPreview) {
                  presetPreview.style.display = 'block';
                  presetPreview.textContent = 'Test Error: ' + err.message;
                }
              } finally {
                btnTestPreset.disabled = false;
              }
            });
          }

          var btnTestOther = document.getElementById('btnRunOtherAutoTest');
          if (btnTestOther) {
            btnTestOther.addEventListener('click', async function () {
              btnTestOther.disabled = true;
              setStep('stepAutoTest', 'running', '<i class="fa fa-spinner fa-spin"></i> 3. Auto Testing...');
              try {
                await runBalanceAutoTest(false);
                setStep('stepAutoTest', 'done', '<i class="fa fa-check"></i> 3. Test Passed');
                setStep('stepDone', 'done', '<i class="fa fa-check-circle"></i> 4. Done');
              } catch (err) {
                lastTestStatus = 'failed';
                setStep('stepAutoTest', 'err', '<i class="fa fa-exclamation-triangle"></i> 3. Check Credentials');
                if (otherPreview) {
                  otherPreview.style.display = 'block';
                  otherPreview.textContent = 'Auto-Test Result: ' + err.message;
                }
              } finally {
                btnTestOther.disabled = false;
              }
            });
          }

          var docInput = document.getElementById('apiDocFileInput');
          if (docInput) {
            docInput.addEventListener('change', async function () {
              var file = docInput.files && docInput.files[0];
              if (!file) return;
              if (file.size > 5 * 1024 * 1024) {
                showAlert(false, '<span>API Document must be under 5 MB.</span>');
                docInput.value = '';
                return;
              }
              document.getElementById('docFileName').textContent = 'Reading: ' + file.name;
              setStep('stepReadDoc', 'running', '<i class="fa fa-spinner fa-spin"></i> 1. Reading...');
              setStep('stepAutoConfig', '', '<i class="fa fa-cogs"></i> 2. Auto Configure');
              setStep('stepAutoTest', '', '<i class="fa fa-bolt"></i> 3. Auto Testing');
              setStep('stepDone', '', '<i class="fa fa-check-circle"></i> 4. Done');

              try {
                var b64 = await new Promise(function (res, rej) {
                  var r = new FileReader();
                  r.onload = function () { res(String(r.result).split(',')[1] || ''); };
                  r.onerror = rej;
                  r.readAsDataURL(file);
                });

                var parseRes = await fetch('/api/admin/apis/parse-document', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ fileName: file.name, mimeType: file.type, base64Data: b64 }),
                });
                var parseData = await parseRes.json();
                if (!parseRes.ok) throw new Error(parseData.error || 'Could not parse API document.');

                // If document matches a preconfigured template -> show popup & stop Other configuration!
                if (parseData.matchedTemplate) {
                  setStep('stepReadDoc', 'err', '<i class="fa fa-info-circle"></i> 1. Matched: ' + esc(parseData.matchedTemplate.name));
                  document.getElementById('docFileName').textContent = 'Matched preconfigured API: ' + parseData.matchedTemplate.name;
                  if (otherDynBox) otherDynBox.style.display = 'none';
                  docInput.value = '';
                  openMatchModal(parseData.matchedTemplate);
                  return;
                }

                // Strictly NEW API document
                var cfg = parseData.parsedConfig;
                parsedDocState = cfg;
                setStep('stepReadDoc', 'done', '<i class="fa fa-check"></i> 1. New API (' + (cfg.extractedUrlsCount || 0) + ' URLs)');
                setStep('stepAutoConfig', 'running', '<i class="fa fa-spinner fa-spin"></i> 2. Configuring...');

                var rebuildUrl = function (ep) {
                  if (!ep || !ep.url) return '';
                  if (!Array.isArray(ep.parameters) || ep.parameters.length === 0) return ep.url;
                  var qs = ep.parameters.map(function (p) { return encodeURIComponent(p.key) + '=' + encodeParamValue(p.value); }).join('&');
                  return ep.url + '?' + qs;
                };

                document.getElementById('otherBalUrl').value = rebuildUrl(cfg.balance);
                document.getElementById('otherBalMethod').value = cfg.balance.requestType || 'GET';
                document.getElementById('otherBalRespType').value = cfg.balance.responseType || 'JSON';
                document.getElementById('otherBalKey').value = cfg.balance.balanceKey || 'balance';

                if (cfg.recharge) {
                  document.getElementById('otherRchUrl').value = rebuildUrl(cfg.recharge);
                  document.getElementById('otherRchMethod').value = cfg.recharge.requestType || cfg.balance.requestType || 'GET';
                  document.getElementById('otherRchStatusKey').value = cfg.recharge.statusKey || 'status';
                  document.getElementById('otherRchSuccess').value = cfg.recharge.successCodes || 'SUCCESS,1';
                  document.getElementById('otherRchPending').value = cfg.recharge.pendingCodes || 'PENDING,2';
                  document.getElementById('otherRchFailed').value = cfg.recharge.failedCodes || 'FAILED,0,3';
                  document.getElementById('otherRchSupplierKey').value = cfg.recharge.supplierIdKey || 'txnid';
                  document.getElementById('otherRchOptKey').value = cfg.recharge.operatorIdKey || 'opid';
                }
                if (cfg.statusCheck) {
                  document.getElementById('otherStUrl').value = rebuildUrl(cfg.statusCheck);
                  document.getElementById('otherStSupplierKey').value = cfg.statusCheck.supplierIdKey || 'txnid';
                  document.getElementById('otherStOptKey').value = cfg.statusCheck.operatorIdKey || 'opid';
                }
                if (cfg.dispute) {
                  document.getElementById('otherDispUrl').value = rebuildUrl(cfg.dispute);
                }

                renderDynamicOtherFields(cfg.requiredFields || []);

                setStep('stepAutoConfig', 'done', '<i class="fa fa-check"></i> 2. Configured');
                setStep('stepAutoTest', 'running', '<i class="fa fa-spinner fa-spin"></i> 3. Auto Testing...');

                try {
                  await runBalanceAutoTest(false);
                  setStep('stepAutoTest', 'done', '<i class="fa fa-check"></i> 3. Tested OK');
                  setStep('stepDone', 'done', '<i class="fa fa-check-circle"></i> 4. Done');
                  document.getElementById('docFileName').textContent = 'New API Configured & Verified from ' + file.name;
                } catch (testErr) {
                  lastTestStatus = 'configured_pending_credentials';
                  setStep('stepAutoTest', 'done', '<i class="fa fa-info-circle"></i> 3. Fill Credentials & Retest');
                  setStep('stepDone', 'done', '<i class="fa fa-check-circle"></i> 4. Ready');
                  if (otherPreview) {
                    otherPreview.style.display = 'block';
                    otherPreview.textContent = 'Document parsed cleanly (' + file.name + '). Enter any required ID/Password/Token above & click Auto-Test Balance. (' + testErr.message + ')';
                  }
                }
              } catch (err) {
                setStep('stepReadDoc', 'err', '<i class="fa fa-times"></i> 1. Read Failed');
                showAlert(false, '<span>' + esc(err.message) + '</span>');
              }
            });
          }

          if (form) {
            form.addEventListener('reset', function () {
              setTimeout(function () {
                presetCard.style.display = 'none';
                otherCard.style.display = 'none';
                if (otherDynBox) otherDynBox.style.display = 'none';
                badge.textContent = 'Choose Source';
                parsedDocState = null;
                lastBalanceResult = '';
                lastTestStatus = 'untested';
                syncCallbackBox();
                if (alertBox) { alertBox.className = 'aa-alert'; alertBox.innerHTML = ''; }
              }, 0);
            });

            form.addEventListener('submit', async function (e) {
              e.preventDefault();
              var sourceVal = sourceSel.value;
              if (!sourceVal) {
                showAlert(false, '<span>Please choose a Source first.</span>');
                sourceSel.focus();
                return;
              }
              if (!nameInput.value.trim()) {
                showAlert(false, '<span>Please enter API Name manually.</span>');
                nameInput.focus();
                return;
              }
              var btnSave = document.getElementById('btnSaveAdminApi');
              btnSave.disabled = true;
              try {
                var services = Array.from(form.querySelectorAll('input[name="services"]:checked')).map(function (c) { return c.value; });
                var alertSettings = {
                  whatsappNumbers: document.getElementById('waAlertNums').value.trim(),
                  stopRehitMessages: document.getElementById('stopRehitMsgs').value.trim(),
                  firstAlert: document.getElementById('alert1').value.trim(),
                  secondAlert: document.getElementById('alert2').value.trim(),
                  thirdAlert: document.getElementById('alert3').value.trim(),
                };

                var payload = {
                  name: nameInput.value.trim(),
                  callbackUrl: computeCallbackUrl(),
                  callbackSecret: document.getElementById('apiCallbackSecretBox') ? document.getElementById('apiCallbackSecretBox').value.trim() : '',
                  allowedCallbackIps: document.getElementById('apiCallbackAllowedIps') ? document.getElementById('apiCallbackAllowedIps').value.trim() : '',
                  requireCallbackAuth: document.getElementById('chkRequireCbAuth') ? document.getElementById('chkRequireCbAuth').checked : false,
                  sourceType: sourceVal === 'other' ? 'other' : 'template',
                  templateId: sourceVal === 'other' ? null : sourceVal,
                  services: services,
                  alertSettings: alertSettings,
                  lastBalanceValue: lastBalanceResult,
                  lastTestStatus: lastTestStatus,
                };

                if (payload.sourceType === 'template') {
                  var creds = {};
                  document.querySelectorAll('[data-cred-key]').forEach(function (inp) {
                    creds[inp.dataset.credKey] = inp.value.trim();
                  });
                  payload.credentials = creds;
                } else {
                  var dynCreds = {};
                  document.querySelectorAll('[data-other-dyn]').forEach(function (inp) {
                    dynCreds[inp.dataset.otherDyn] = inp.value.trim();
                  });
                  payload.credentials = dynCreds;
                  var balParts = splitUrlToBaseAndParams(document.getElementById('otherBalUrl').value);
                  var rchParts = splitUrlToBaseAndParams(document.getElementById('otherRchUrl').value);
                  var stParts = splitUrlToBaseAndParams(document.getElementById('otherStUrl').value);
                  var dispParts = splitUrlToBaseAndParams(document.getElementById('otherDispUrl').value);
                  payload.manualConfig = {
                    balance: {
                      url: balParts.url,
                      requestType: document.getElementById('otherBalMethod').value,
                      responseType: document.getElementById('otherBalRespType').value,
                      parameters: balParts.params,
                      balanceKey: document.getElementById('otherBalKey').value.trim() || 'balance',
                    },
                    recharge: {
                      url: rchParts.url,
                      requestType: document.getElementById('otherRchMethod').value,
                      responseType: document.getElementById('otherBalRespType').value,
                      parameters: rchParts.params,
                      statusKey: document.getElementById('otherRchStatusKey').value.trim() || 'status',
                      successCodes: document.getElementById('otherRchSuccess').value.trim() || 'SUCCESS,1',
                      pendingCodes: document.getElementById('otherRchPending').value.trim() || 'PENDING,2',
                      failedCodes: document.getElementById('otherRchFailed').value.trim() || 'FAILED,0,3',
                      supplierIdKey: document.getElementById('otherRchSupplierKey').value.trim() || 'txnid',
                      operatorIdKey: document.getElementById('otherRchOptKey').value.trim() || 'opid',
                    },
                    statusCheck: {
                      url: stParts.url,
                      parameters: stParts.params,
                      supplierIdKey: document.getElementById('otherStSupplierKey').value.trim() || 'txnid',
                      operatorIdKey: document.getElementById('otherStOptKey').value.trim() || 'opid',
                    },
                    dispute: {
                      url: dispParts.url,
                      parameters: dispParts.params,
                    },
                  };
                }

                var saveRes = await fetch('/api/admin/apis/add', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                var saveData = await saveRes.json();
                if (!saveRes.ok) throw new Error(saveData.error || 'Could not save API configuration.');

                showAlert(
                  true,
                  '<span><i class="fa fa-check-circle mr-1"></i> API saved: <strong>' + esc(saveData.name) + '</strong>' +
                  ' &bull; Callback URL: <code>' + esc(saveData.callbackUrl) + '</code>' +
                  (saveData.balanceValue ? ' &bull; Live Balance: <strong>' + esc(saveData.balanceValue) + '</strong>' : '') +
                  '</span><a href="/admin/apis/list" style="color:#0284c7;text-decoration:underline;">View API List &rarr;</a>'
                );
                form.reset();
              } catch (err) {
                showAlert(false, '<span><i class="fa fa-exclamation-triangle mr-1"></i> ' + esc(err.message) + '</span>');
              } finally {
                btnSave.disabled = false;
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Add API / Quick API - Admin Panel',
      activePath: '/admin/apis/add',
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

  async function handleParseApiDocument(request, response, input) {
    await ensureApiTablesAndPresets();
    const fileName = String(input.fileName || '').trim().slice(0, 150);
    const mimeType = String(input.mimeType || '').trim().slice(0, 120);
    let extractedText = String(input.rawText || '').trim();

    if (!extractedText) {
      const b64 = String(input.base64Data || '').trim();
      if (!b64) throw httpError('Please upload an API document or provide text.', 400);
      const buffer = Buffer.from(b64, 'base64');
      if (buffer.length > MAX_DOC_BYTES) {
        throw httpError('Uploaded API document must be under 5 MB.', 400);
      }
      extractedText = extractTextFromDocumentBuffer(buffer, fileName, mimeType);
    }

    const parsedConfig = parseApiDocumentationText(extractedText, fileName);

    const tplRes = await db.query(
      'SELECT id, name, developer_name, required_parameters, config FROM developer_api_templates WHERE is_active = true',
    ).catch(() => ({ rows: [] }));
    const activeTemplates = (tplRes.rows && tplRes.rows.length > 0) ? tplRes.rows : (DEFAULT_DEVELOPER_APIS || []);

    const matchedTemplate = matchDocumentAgainstTemplates(extractedText, parsedConfig, activeTemplates);
    if (matchedTemplate) {
      sendJson(response, 200, {
        ok: true,
        matchedTemplate,
        parsedConfig: null,
      });
      return;
    }

    for (const u of [parsedConfig.balance?.url, parsedConfig.recharge?.url, parsedConfig.statusCheck?.url, parsedConfig.dispute?.url]) {
      if (u) {
        try {
          await assertSafePublicUrl(u);
        } catch (err) {
          throw httpError(`Detected unsafe or invalid API URL (${u}): ${err.message}`, 400);
        }
      }
    }

    sendJson(response, 200, {
      ok: true,
      matchedTemplate: null,
      parsedConfig,
      extractedPreview: extractedText.slice(0, 600),
    });
  }

  async function resolveTemplateForRequest(templateId) {
    if (templateId && UUID_REGEX.test(templateId)) {
      const tplRes = await db.query(
        'SELECT * FROM developer_api_templates WHERE id = $1 AND is_active = true LIMIT 1',
        [templateId],
      );
      if (tplRes.rowCount > 0) return tplRes.rows[0];
    }
    if (templateId && String(templateId).startsWith('preset-')) {
      const idx = Number(String(templateId).replace('preset-', '')) - 1;
      if (DEFAULT_DEVELOPER_APIS && DEFAULT_DEVELOPER_APIS[idx]) return DEFAULT_DEVELOPER_APIS[idx];
    }
    return null;
  }

  async function handleTestAdminApiBalance(request, response, input) {
    let callConfig;
    if (input.sourceType === 'template' || input.templateId) {
      const tpl = await resolveTemplateForRequest(input.templateId);
      if (!tpl) throw httpError('Selected API template was not found.', 404);
      const generated = applyTemplateCredentials(tpl, input.credentials || {}, input.name || tpl.name);
      callConfig = {
        url: generated.url,
        requestType: generated.requestType || 'GET',
        responseType: generated.responseType || 'JSON',
        parameters: generated.parameters || [],
        balanceKey: generated.balanceKey || 'balance',
      };
    } else {
      const targetUrl = String(input.url || '').trim();
      if (!targetUrl) throw httpError('Balance URL is required for testing.', 400);
      callConfig = {
        url: targetUrl,
        requestType: input.requestType || 'GET',
        responseType: input.responseType || 'JSON',
        parameters: Array.isArray(input.parameters) ? input.parameters : [],
        balanceKey: String(input.balanceKey || 'balance').trim(),
      };
    }

    await assertSafePublicUrl(callConfig.url);
    const result = await executeStockApiCall(callConfig);
    sendJson(response, 200, { ok: true, ...result });
  }

  async function handleSaveAdminApiConnection(request, response, input, admin) {
    await ensureApiTablesAndPresets();

    const name = String(input.name || '').trim().slice(0, 100);
    if (!name) throw httpError('API Name is required.', 400);

    const shortName = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase() || 'API';
    const callbackSlug = buildCallbackSlug(name);
    const requestHost = (request && request.headers && (request.headers['x-forwarded-host'] || request.headers.host)) || '127.0.0.1:3000';
    const requestProto = (request && request.headers && request.headers['x-forwarded-proto']) || 'http';
    const callbackUrl = String(input.callbackUrl || `${requestProto}://${requestHost}/CallBack/api/${callbackSlug}`).trim();

    const sourceType = input.sourceType === 'other' ? 'other' : 'template';
    const services = Array.isArray(input.services) ? input.services.map((s) => String(s).trim()).filter(Boolean) : [];
    const alertSettings = input.alertSettings && typeof input.alertSettings === 'object' ? input.alertSettings : {};
    const rawCbSecret = String(input.callbackSecret || '').trim();
    const callbackSecret = rawCbSecret && rawCbSecret.length >= 8 ? rawCbSecret.slice(0, 128) : crypto.randomBytes(16).toString('hex');
    const requireCallbackAuth = Boolean(input.requireCallbackAuth);
    const rawAllowedIps = Array.isArray(input.allowedCallbackIps)
      ? input.allowedCallbackIps
      : String(input.allowedCallbackIps || '').split(/[\r\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const allowedCallbackIps = [...new Set(rawAllowedIps)];
    for (const ip of allowedCallbackIps) {
      if (!net.isIP(ip)) throw httpError(`Invalid Callback IP address: ${ip}`, 400);
    }

    let templateId = null;
    let templateName = null;
    let finalConfig = {};
    let credentialsCiphertext = null;
    let balanceValue = String(input.lastBalanceValue || '').trim();
    let testStatus = String(input.lastTestStatus || 'untested').trim();

    if (sourceType === 'template') {
      const tpl = await resolveTemplateForRequest(input.templateId);
      if (!tpl) throw httpError('Selected preconfigured API template not found.', 404);
      const creds = input.credentials && typeof input.credentials === 'object' ? input.credentials : {};
      const reqs = Array.isArray(tpl.required_parameters) ? tpl.required_parameters : [];
      for (const p of reqs) {
        if (p.required && !String(creds[p.key] || '').trim()) {
          throw httpError(`Please enter required credential: ${p.label || p.key}.`, 400);
        }
      }
      const generated = applyTemplateCredentials(tpl, creds, name);
      templateId = UUID_REGEX.test(String(tpl.id || '')) ? tpl.id : null;
      templateName = tpl.name;
      credentialsCiphertext = encryptServiceConfig(creds);
      finalConfig = {
        balance: {
          url: generated.url,
          requestType: generated.requestType,
          responseType: generated.responseType,
          parameters: generated.parameters,
          balanceKey: generated.balanceKey,
        },
        recharge: generated.recharge,
        statusCheck: generated.statusCheck,
        dispute: generated.dispute,
        callback: generated.callback,
        callbackSecret,
        requireCallbackAuth,
        allowedCallbackIps,
        operatorCodes: generated.operatorCodes,
        circleCodes: generated.circleCodes,
      };

      if (!balanceValue) {
        try {
          await assertSafePublicUrl(generated.url);
          const testRes = await executeStockApiCall({
            url: generated.url,
            requestType: generated.requestType,
            responseType: generated.responseType,
            parameters: generated.parameters,
            balanceKey: generated.balanceKey,
          });
          if (testRes.extractedBalance !== null) {
            balanceValue = String(testRes.extractedBalance);
            testStatus = 'passed';
          }
        } catch (_) {}
      }
    } else {
      const manual = input.manualConfig && typeof input.manualConfig === 'object' ? input.manualConfig : {};
      const creds = input.credentials && typeof input.credentials === 'object' ? input.credentials : {};
      const balUrl = String(manual.balance?.url || '').trim();
      if (!balUrl) throw httpError('Balance URL is required when adding a custom/Other API.', 400);
      for (const epUrl of [balUrl, manual.recharge?.url, manual.statusCheck?.url, manual.dispute?.url]) {
        if (epUrl) await assertSafePublicUrl(epUrl);
      }
      credentialsCiphertext = Object.keys(creds).length > 0 ? encryptServiceConfig(creds) : null;
      finalConfig = {
        balance: manual.balance || {},
        recharge: manual.recharge || {},
        statusCheck: manual.statusCheck || {},
        dispute: manual.dispute || {},
        callbackSecret,
        requireCallbackAuth,
        allowedCallbackIps,
      };

      if (!balanceValue && balUrl) {
        try {
          const balRes = await executeStockApiCall({
            url: balUrl,
            requestType: manual.balance?.requestType || 'GET',
            responseType: manual.balance?.responseType || 'JSON',
            parameters: Array.isArray(manual.balance?.parameters) ? manual.balance.parameters : [],
            balanceKey: manual.balance?.balanceKey || 'balance',
          });
          if (balRes.extractedBalance !== null) {
            balanceValue = String(balRes.extractedBalance);
            testStatus = 'passed';
          }
        } catch (_) {}
      }
    }

    const dupCb = await db.query(
      'SELECT id FROM admin_api_connections WHERE lower(callback_slug) = lower($1) LIMIT 1',
      [callbackSlug],
    );
    if (dupCb.rowCount > 0) {
      throw httpError('An API with this API Name already exists. Please use a unique API Name.', 409);
    }

    const saved = await db.query(
      `INSERT INTO admin_api_connections (
         name, short_name, callback_slug, callback_url, source_type, template_id, template_name, services,
         credentials_ciphertext, config, alert_settings, last_balance_value,
         last_balance_at, last_test_status, is_active, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11::jsonb, $12, $13, $14, true, $15)
       RETURNING id, name, short_name, callback_slug, callback_url`,
      [
        name,
        shortName,
        callbackSlug,
        callbackUrl,
        sourceType,
        templateId,
        templateName,
        JSON.stringify(services),
        credentialsCiphertext,
        JSON.stringify(finalConfig),
        JSON.stringify(alertSettings),
        balanceValue,
        balanceValue ? new Date() : null,
        testStatus,
        admin.id,
      ],
    );

    sendJson(response, 201, {
      ok: true,
      id: saved.rows[0].id,
      name: saved.rows[0].name,
      callbackSlug: saved.rows[0].callback_slug,
      callbackUrl: saved.rows[0].callback_url,
      callbackSecret,
      requireCallbackAuth,
      allowedCallbackIps,
      balanceValue,
      message: 'API saved and configured successfully.',
    });
  }

  /**
   * GET/POST /CallBack/api/:slug - Dedicated per-API Supplier Callback Receiver
   * Reads incoming Balance, Recharge status, and Complain/Dispute replies and updates DB.
   */
  async function handleSupplierCallbackWebhook(request, response, slug, searchParams, bodyPayload = {}) {
    await ensureApiTablesAndPresets();
    const cleanSlug = buildCallbackSlug(slug);
    const apiRes = await db.query(
      'SELECT id, name, config, last_balance_value FROM admin_api_connections WHERE lower(callback_slug) = lower($1) AND is_active = true LIMIT 1',
      [cleanSlug],
    );
    if (!apiRes.rowCount) {
      throw httpError('Callback endpoint not found for this API.', 404);
    }

    const apiRow = apiRes.rows[0];
    const incoming = Object.assign({}, bodyPayload && typeof bodyPayload === 'object' ? bodyPayload : {});
    if (searchParams) {
      for (const [k, v] of searchParams.entries()) {
        if (incoming[k] === undefined) incoming[k] = v;
      }
    }

    // Dual-Mode Callback Authentication:
    // 1. Validate caller IP if allowedCallbackIps is configured.
    // 2. Validate secret/HMAC if requireCallbackAuth is enabled OR caller supplied a secret/signature.
    const cfg = apiRow.config && typeof apiRow.config === 'object' ? apiRow.config : {};
    const savedSecret = String(cfg.callbackSecret || '').trim();
    const requireAuth = Boolean(cfg.requireCallbackAuth);
    const allowedIps = Array.isArray(cfg.allowedCallbackIps) ? cfg.allowedCallbackIps.filter(Boolean) : [];
    const callerIp = getClientIp(request) || '';

    if (allowedIps.length > 0 && !verifyIpWhitelisted(callerIp, allowedIps)) {
      throw httpError('Callback IP is not authorized for this API.', 403);
    }

    const reqHeaders = (request && request.headers) || {};
    const suppliedSecret = String(
      reqHeaders['x-callback-secret'] ||
      reqHeaders['x-webhook-secret'] ||
      incoming.secret ||
      incoming.cb_secret ||
      incoming.callback_secret ||
      incoming.webhook_secret ||
      '',
    ).trim();
    const suppliedSigRaw = String(reqHeaders['x-signature'] || reqHeaders['x-hub-signature-256'] || '').trim();
    const suppliedSig = suppliedSigRaw.replace(/^sha256=/i, '').toLowerCase();

    let secretMatched = false;
    if (savedSecret && suppliedSecret) {
      secretMatched = timingSafeStrEqual(suppliedSecret, savedSecret);
    }
    if (!secretMatched && savedSecret && suppliedSig) {
      const hmacQuery = crypto.createHmac('sha256', savedSecret).update(`${cleanSlug}:${JSON.stringify(bodyPayload || {})}`).digest('hex');
      const hmacPayloadOnly = crypto.createHmac('sha256', savedSecret).update(JSON.stringify(bodyPayload || {})).digest('hex');
      secretMatched = timingSafeStrEqual(suppliedSig, hmacQuery) || timingSafeStrEqual(suppliedSig, hmacPayloadOnly);
    }

    if ((suppliedSecret || suppliedSig) && savedSecret && !secretMatched) {
      throw httpError('Invalid callback authentication secret or signature.', 401);
    }
    if (requireAuth) {
      const authorizedByIp = allowedIps.length > 0 && verifyIpWhitelisted(callerIp, allowedIps);
      if (!secretMatched && !authorizedByIp) {
        throw httpError('Callback authentication secret or signature is required.', 401);
      }
    }

    const pickVal = (keys) => {
      for (const k of keys) {
        const direct = incoming[k];
        if (direct !== undefined && String(direct).trim() !== '') return String(direct).trim();
        const foundKey = Object.keys(incoming).find((ik) => ik.toLowerCase() === k.toLowerCase());
        if (foundKey && String(incoming[foundKey]).trim() !== '') return String(incoming[foundKey]).trim();
      }
      return '';
    };

    const cbConfig = apiRow.config?.callback || {};
    const incomingBal = pickVal([cbConfig.balanceKey || '', 'balance', 'bal', 'rem_bal', 'closing_balance', 'SellerWalletBalance'].filter(Boolean));
    const incomingRef = pickVal([cbConfig.ourTxnIdKey || '', 'refId', 'agentid', 'member_req_id', 'our_id', 'ref_id', 'client_id', 'txnid', 'orderid'].filter(Boolean));
    const incomingOpId = pickVal([cbConfig.operatorTxnIdKey || '', 'operatorId', 'opid', 'opt_id', 'op_ref', 'OPTRANSID'].filter(Boolean));
    const incomingStatus = pickVal([cbConfig.statusKey || '', 'status', 'STATUS', 'state'].filter(Boolean));
    const complaintReply = pickVal(['complaint_reply', 'complain_reply', 'reply', 'dispute_reply', 'resolution_note', 'remark', 'message']);

    if (incomingBal) {
      await db.query(
        'UPDATE admin_api_connections SET last_balance_value = $1, last_balance_at = now(), updated_at = now() WHERE id = $2',
        [incomingBal, apiRow.id],
      ).catch(() => {});
    }

    let orderUpdated = false;
    let disputeUpdated = false;
    if (incomingRef) {
      const stUpper = incomingStatus.toUpperCase();
      let mappedStatus = null;
      if (/^(1|2|SUCCESS|SUCCESSFUL|OK|COMPLETED)$/.test(stUpper)) mappedStatus = 'successful';
      else if (/^(0|3|4|FAIL|FAILED|FAILURE|REFUND|REFUNDED|ERROR)$/.test(stUpper)) mappedStatus = 'failed';

      if (mappedStatus || incomingOpId) {
        if (typeof reconcileSupplierOrderCallback === 'function') {
          const rec = await reconcileSupplierOrderCallback({
            db,
            getGeneralSettings,
            dispatchBuyerCallback,
            orderLookupKey: incomingRef,
            mappedStatus,
            incomingOpId,
            incomingPayload: incoming,
            apiName: apiRow.name,
          }).catch(() => ({ orderUpdated: false }));
          orderUpdated = Boolean(rec && rec.orderUpdated);
        } else {
          const ordRes = await db.query(
            `UPDATE recharge_orders
             SET status = COALESCE($1, status),
                 provider_reference = COALESCE(NULLIF($2, ''), provider_reference),
                 callback_status = 'received',
                 callback_response = $3,
                 callback_last_sent_at = now(),
                 updated_at = now()
             WHERE (idempotency_key = $4 OR provider_reference = $4)
               AND status IN ('pending', 'processing')
               AND (seller_api_id IS NULL OR seller_api_id = $5)
             RETURNING id`,
            [mappedStatus, incomingOpId, JSON.stringify(incoming).slice(0, 1000), incomingRef, apiRow.id],
          ).catch(() => ({ rowCount: 0 }));
          orderUpdated = ordRes.rowCount > 0;
        }
      }

      if (complaintReply) {
        const dispRes = await db.query(
          `UPDATE recharge_disputes d
           SET resolution_note = $1, updated_at = now()
           FROM recharge_orders o
           WHERE d.order_id = o.id AND (o.idempotency_key = $2 OR o.provider_reference = $2)
           RETURNING d.id`,
          [complaintReply.slice(0, 500), incomingRef],
        ).catch(() => ({ rowCount: 0 }));
        disputeUpdated = dispRes.rowCount > 0;
      }
    }

    sendJson(response, 200, {
      ok: true,
      apiName: apiRow.name,
      callbackSlug: apiRow.callback_slug,
      updatedBalance: incomingBal || null,
      orderUpdated,
      disputeUpdated,
    });
  }

  return {
    sendAdminApiAddPage,
    handleParseApiDocument,
    handleTestAdminApiBalance,
    handleSaveAdminApiConnection,
    handleSupplierCallbackWebhook,
    buildCallbackSlug,
  };
};
