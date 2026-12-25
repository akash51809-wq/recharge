'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { extractTextFromDocumentBuffer } = require('../lib/api-doc-parser');
const {
  PLAN_SERVICE_DEFINITIONS,
  DEFAULT_EZYTM_API_URL,
  DEFAULT_EZYTM_API_USER_ID,
  DEFAULT_EZYTM_API_PASSWORD,
} = require('../lib/plan-api-service');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_DOC_BYTES = 5 * 1024 * 1024;

/**
 * Pure parser for Plan API documentation (PDF / TXT / JSON).
 * Extracts base domain, required credential fields (Domain, User ID, Password, Token with exact param names),
 * HTTP method, and maps discovered endpoint URLs to the 5 Plan API services:
 *   - operator_circle_fetch
 *   - mobile_plan
 *   - dth_customer_fetch
 *   - dth_plan_list
 *   - dth_heavy_refresh
 */
function parsePlanApiDocumentText(extractedText, fileName = '') {
  const text = String(extractedText || '');
  const lower = text.toLowerCase();

  // Extract all HTTP/HTTPS URLs (including bracket/brace placeholder URLs)
  const rawUrls = [];
  const urlMatches = text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  for (const raw of urlMatches) {
    const cleaned = raw.replace(/[),.;]+$/, '');
    if (cleaned && !rawUrls.includes(cleaned)) rawUrls.push(cleaned);
  }

  let baseDomain = '';
  for (const u of rawUrls) {
    try {
      const parsed = new URL(u.replace(/\[[^\]]+\]|\{[^}]+\}/g, 'sample'));
      baseDomain = `${parsed.protocol}//${parsed.host}`;
      break;
    } catch (_) {}
  }

  // Fallback domain extraction from lines like "Domain: api.example.com" or "Base URL: https://..."
  if (!baseDomain) {
    const domMatch = text.match(/(?:base\s*url|domain|host|endpoint)\s*[:=]\s*(https?:\/\/[^\s,;]+|[a-z0-9.-]+\.[a-z]{2,})/i);
    if (domMatch && domMatch[1]) {
      const d = domMatch[1].trim().replace(/\/+$/, '');
      baseDomain = d.startsWith('http') ? d : `https://${d}`;
    }
  }

  // Scan query parameters across URLs and parameter tables in doc
  const discoveredParamNames = new Set();
  for (const u of rawUrls) {
    const qIdx = u.indexOf('?');
    if (qIdx !== -1) {
      const qs = u.slice(qIdx + 1);
      for (const pair of qs.split('&')) {
        const key = decodeURIComponent(pair.split('=')[0] || '').trim();
        if (key) discoveredParamNames.add(key);
      }
    }
  }
  const paramMatches = text.matchAll(/\b(ApiUserID|apimember_id|user_?id|member_?id|client_?id|ApiPassword|api_?password|password|pwd|api_?token|token|api_?key|apikey|secret_?key|auth_?key)\b/gi);
  for (const m of paramMatches) {
    if (m[1]) discoveredParamNames.add(m[1]);
  }

  const findParam = (candidates) => {
    for (const cand of candidates) {
      for (const p of discoveredParamNames) {
        if (p.toLowerCase() === cand.toLowerCase()) return p;
      }
    }
    return null;
  };

  const userParam = findParam(['ApiUserID', 'apimember_id', 'member_id', 'user_id', 'userid', 'client_id', 'uid']);
  const passParam = findParam(['ApiPassword', 'api_password', 'password', 'pwd']);
  const tokenParam = findParam(['token', 'api_token', 'apikey', 'api_key', 'secret_key', 'auth_key']);

  const authFields = [];
  authFields.push({ key: 'domain', label: 'Domain / Base URL', paramName: 'domain', required: true });
  if (userParam || /\b(user\s*id|member\s*id|apiuserid|userid|apimember_id)\b/i.test(lower)) {
    authFields.push({ key: 'userId', label: 'User ID', paramName: userParam || 'ApiUserID', required: true });
  }
  if (passParam || /\b(password|apipassword|api_password)\b/i.test(lower)) {
    authFields.push({ key: 'password', label: 'Password', paramName: passParam || 'ApiPassword', required: true });
  }
  if (tokenParam || /\b(token|api\s*key|apikey|secret)\b/i.test(lower)) {
    authFields.push({ key: 'token', label: 'API Token / Key', paramName: tokenParam || 'token', required: true });
  }
  if (authFields.length === 1) {
    // Fallback if doc only gave URLs without parameter labels
    authFields.push({ key: 'userId', label: 'User ID', paramName: 'ApiUserID', required: false });
    authFields.push({ key: 'password', label: 'Password', paramName: 'ApiPassword', required: false });
    authFields.push({ key: 'token', label: 'API Token / Key', paramName: 'token', required: false });
  }

  // Detect service endpoints from URL paths or surrounding line context
  const endpoints = {
    operator_circle_fetch: { url: '', method: 'GET' },
    mobile_plan: { url: '', method: 'GET' },
    dth_customer_fetch: { url: '', method: 'GET' },
    dth_plan_list: { url: '', method: 'GET' },
    dth_heavy_refresh: { url: '', method: 'GET' },
  };

  const lines = text.split(/\r?\n/);
  const classifyEndpoint = (urlStr, contextStr) => {
    const hay = `${urlStr} ${contextStr}`.toLowerCase();
    if (/operator.?fetch|operator.?check|operator.?lookup|hlr|circle.?fetch|mnp/i.test(hay)) return 'operator_circle_fetch';
    if (/heavy.?refresh|dth.?refresh/i.test(hay)) return 'dth_heavy_refresh';
    if (/dth.?info|dth.?cust|dth.?customer|customer.?info|subscriber/i.test(hay)) return 'dth_customer_fetch';
    if (/dth.?plan|dth.?pack|dth.?offer/i.test(hay)) return 'dth_plan_list';
    if (/mobile.?plan|simple.?plan|recharge.?plan|browse.?plan|roffer|r-offer|plan.?check/i.test(hay)) return 'mobile_plan';
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineUrls = line.match(/https?:\/\/[^\s"'<>]+/gi) || [];
    for (const rawU of lineUrls) {
      const cleanU = rawU.replace(/[),.;]+$/, '');
      const svcKey = classifyEndpoint(cleanU, '') || classifyEndpoint(cleanU, line) || classifyEndpoint(cleanU, lines[i - 1] || '');
      const method = /\bPOST\b/i.test(`${lines[i - 1] || ''} ${line}`) ? 'POST' : 'GET';
      if (svcKey && !endpoints[svcKey].url) {
        endpoints[svcKey] = { url: cleanU, method };
      }
    }
    // Also handle relative paths on documented lines e.g. /api/Mobile/DthPlans
    if (baseDomain && lineUrls.length === 0) {
      const relMatch = line.match(/(\/[a-z0-9_./-]*plan[a-z0-9_./-]*|\/[a-z0-9_./-]*dth[a-z0-9_./-]*|\/[a-z0-9_./-]*operator[a-z0-9_./-]*|\/[a-z0-9_./-]*refresh[a-z0-9_./-]*|\/[a-z0-9_./-]*roffer[a-z0-9_./-]*)/i);
      if (relMatch && relMatch[1]) {
        const fullRel = `${baseDomain.replace(/\/+$/, '')}${relMatch[1]}`;
        const svcKey = classifyEndpoint(fullRel, '') || classifyEndpoint(fullRel, line) || classifyEndpoint(fullRel, lines[i - 1] || '');
        const method = /\bPOST\b/i.test(`${lines[i - 1] || ''} ${line}`) ? 'POST' : 'GET';
        if (svcKey && !endpoints[svcKey].url) {
          endpoints[svcKey] = { url: fullRel, method };
        }
      }
    }
  }

  // Fallback: if single URL found and none classified, attach it to operator_circle_fetch
  if (rawUrls.length > 0 && !Object.values(endpoints).some((e) => e.url)) {
    endpoints.operator_circle_fetch.url = rawUrls[0];
  }

  const hostSlug = baseDomain
    ? baseDomain.replace(/^https?:\/\//i, '').split('/')[0].replace(/^www\./i, '')
    : String(fileName || '').replace(/\.[^.]+$/, '');
  const requestType = /\bPOST\b/i.test(text) && !/\bGET\b/i.test(text) ? 'POST' : 'GET';

  return {
    suggestedName: hostSlug ? `${hostSlug} Plan API` : 'Custom Plan API',
    baseDomain,
    requestType,
    authFields,
    endpoints,
    detectedUrlCount: rawUrls.length,
  };
}

/**
 * Admin Plan API Page (`/admin/apis/plan-api`).
 * Supports "+ Add Plan API" with automatic PDF/text API document parsing,
 * dynamic required credential boxes (Domain, User ID, Password, Token),
 * and per-service Plan API switching for:
 *   - Operator / Circle Fetch
 *   - Mobile Plan
 *   - DTH Customer Fetch
 *   - DTH Plan List
 *   - DTH Heavy Refresh
 */
module.exports = function createAdminPlanApiPage({
  db,
  encryptServiceConfig,
  decryptServiceConfig,
  assertSafePublicUrl,
  sendJson,
  httpError,
}) {
  async function ensurePlanApiTablesAndSeed() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_plan_apis (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        base_domain TEXT NOT NULL DEFAULT '',
        request_type TEXT NOT NULL DEFAULT 'GET',
        auth_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
        credentials_ciphertext TEXT,
        endpoints JSONB NOT NULL DEFAULT '{}'::jsonb,
        raw_doc_preview TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_admin_plan_apis_created ON admin_plan_apis (created_at ASC);
    `);

    const countRes = await db.query('SELECT COUNT(*)::int AS cnt FROM admin_plan_apis').catch(() => ({ rows: [{ cnt: 0 }] }));
    if (Number(countRes.rows[0]?.cnt || 0) === 0) {
      // Seed from existing admin_service_settings service_key='plan_api' or default ezytm plan API
      let seedCreds = {
        domain: 'https://planapi.in',
        userId: DEFAULT_EZYTM_API_USER_ID || '5100',
        password: DEFAULT_EZYTM_API_PASSWORD || '',
        token: '',
      };
      try {
        const legacyRes = await db.query("SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'plan_api' LIMIT 1");
        if (legacyRes.rowCount > 0 && legacyRes.rows[0].config_ciphertext && typeof decryptServiceConfig === 'function') {
          const leg = decryptServiceConfig(legacyRes.rows[0].config_ciphertext) || {};
          if (leg.apiUrl) {
            try { seedCreds.domain = new URL(leg.apiUrl).origin; } catch (_) {}
          }
          if (leg.apiUserId) seedCreds.userId = String(leg.apiUserId);
          if (leg.apiPassword) seedCreds.password = String(leg.apiPassword);
        }
      } catch (_) {}

      const seedAuthFields = [
        { key: 'domain', label: 'Domain / Base URL', paramName: 'domain', required: true },
        { key: 'userId', label: 'User ID', paramName: 'ApiUserID', required: true },
        { key: 'password', label: 'Password', paramName: 'ApiPassword', required: true },
      ];
      const seedEndpoints = {
        operator_circle_fetch: { url: DEFAULT_EZYTM_API_URL || 'https://planapi.in/api/Mobile/OperatorFetchNew', method: 'GET' },
        mobile_plan: { url: 'https://planapi.in/api/Mobile/NewMobilePlans', method: 'GET' },
        dth_customer_fetch: { url: 'https://planapi.in/api/Mobile/DthInfo', method: 'GET' },
        dth_plan_list: { url: 'https://planapi.in/api/Mobile/DthPlans', method: 'GET' },
        dth_heavy_refresh: { url: 'https://planapi.in/api/Mobile/DthHeavyRefresh', method: 'GET' },
      };

      const seedCipher = typeof encryptServiceConfig === 'function' ? encryptServiceConfig(seedCreds) : JSON.stringify(seedCreds);
      const insRes = await db.query(
        `INSERT INTO admin_plan_apis (name, base_domain, request_type, auth_fields, credentials_ciphertext, endpoints, is_active)
         VALUES ($1, $2, 'GET', $3::jsonb, $4, $5::jsonb, true)
         RETURNING id`,
        ['ezytm plan API', seedCreds.domain, JSON.stringify(seedAuthFields), seedCipher, JSON.stringify(seedEndpoints)],
      ).catch(() => ({ rowCount: 0, rows: [] }));

      const seedId = insRes.rows?.[0]?.id;
      if (seedId) {
        const defaultSwitching = {
          operator_circle_fetch: seedId,
          mobile_plan: seedId,
          dth_customer_fetch: seedId,
          dth_plan_list: seedId,
          dth_heavy_refresh: seedId,
        };
        const swCipher = typeof encryptServiceConfig === 'function' ? encryptServiceConfig(defaultSwitching) : JSON.stringify(defaultSwitching);
        await db.query(
          `INSERT INTO admin_service_settings (service_key, is_enabled, config_ciphertext, updated_at)
           VALUES ('plan_api_switching', true, $1, now())
           ON CONFLICT (service_key) DO NOTHING`,
          [swCipher],
        ).catch(() => {});
      }
    }
  }

  async function loadSwitchingMap() {
    try {
      const res = await db.query("SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'plan_api_switching' LIMIT 1");
      if (res.rowCount > 0 && res.rows[0].config_ciphertext && typeof decryptServiceConfig === 'function') {
        return decryptServiceConfig(res.rows[0].config_ciphertext) || {};
      }
    } catch (_) {}
    return {};
  }

  async function sendAdminPlanApiPage(admin, response) {
    await ensurePlanApiTablesAndSeed();

    const [apisRes, switchingMap] = await Promise.all([
      db.query(
        `SELECT id, name, base_domain, request_type, auth_fields, credentials_ciphertext, endpoints, is_active, created_at
         FROM admin_plan_apis
         ORDER BY created_at ASC`,
      ),
      loadSwitchingMap(),
    ]);

    const planApis = (apisRes.rows || []).map((row) => {
      let creds = {};
      if (row.credentials_ciphertext && typeof decryptServiceConfig === 'function') {
        try { creds = decryptServiceConfig(row.credentials_ciphertext) || {}; } catch (_) {}
      }
      return {
        id: row.id,
        name: row.name,
        baseDomain: row.base_domain,
        requestType: row.request_type,
        authFields: Array.isArray(row.auth_fields) ? row.auth_fields : [],
        credentials: creds,
        endpoints: typeof row.endpoints === 'object' && row.endpoints !== null ? row.endpoints : {},
        isActive: Boolean(row.is_active),
      };
    });

    const planApisJsonSafe = JSON.stringify(planApis).replace(/</g, '\\u003c');

    const switchingRowsHtml = PLAN_SERVICE_DEFINITIONS.map((svc, idx) => {
      const assignedId = String(switchingMap[svc.key] || '');
      const assignedApi = planApis.find((a) => a.id === assignedId) || null;
      const epUrl = assignedApi && assignedApi.endpoints?.[svc.key]?.url
        ? assignedApi.endpoints[svc.key].url
        : '';

      const optionsHtml = planApis.map((api) => {
        const sel = assignedId === api.id ? ' selected' : '';
        return `<option value="${escapeHtml(api.id)}"${sel}>${escapeHtml(api.name)} (${escapeHtml(api.baseDomain || 'Configured')})</option>`;
      }).join('');

      return `
        <tr>
          <td class="text-center font-weight-bold text-muted" style="width:42px;">${idx + 1}</td>
          <td style="min-width:210px;">
            <strong class="text-dark d-block" style="font-size:12.5px;">${escapeHtml(svc.label)}</strong>
            <small class="text-muted font-monospace">${escapeHtml(svc.key)}</small>
          </td>
          <td style="min-width:260px;">
            <select class="pa-select pa-switch-select" name="switch_${escapeHtml(svc.key)}" data-service-key="${escapeHtml(svc.key)}">
              <option value="">-- Select Plan API --</option>
              ${optionsHtml}
            </select>
          </td>
          <td>
            <code class="small text-primary pa-ep-preview" id="epPreview_${escapeHtml(svc.key)}">${escapeHtml(epUrl || 'Not mapped')}</code>
          </td>
        </tr>
      `;
    }).join('');

    const apiListRowsHtml = planApis.length === 0
      ? '<tr><td colspan="6" class="text-center py-4 text-muted font-weight-bold">No Plan APIs configured yet. Click "+ Add Plan API" to upload an API document.</td></tr>'
      : planApis.map((api, idx) => {
          const authTags = api.authFields.map((f) => `<span class="badge badge-light border mr-1">${escapeHtml(f.label || f.key)}</span>`).join('');
          const configuredCount = PLAN_SERVICE_DEFINITIONS.filter((s) => api.endpoints?.[s.key]?.url).length;
          return `
            <tr>
              <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
              <td><strong class="text-dark">${escapeHtml(api.name)}</strong></td>
              <td><code class="text-primary">${escapeHtml(api.baseDomain || '-')}</code></td>
              <td>${authTags || '<span class="text-muted small">Default</span>'}</td>
              <td class="text-center"><span class="badge badge-info px-2 py-1">${configuredCount} / 5 Endpoints</span></td>
              <td class="text-center text-nowrap">
                <button type="button" class="btn btn-xs btn-outline-primary font-weight-bold mr-1 btn-edit-plan-api" data-api-id="${escapeHtml(api.id)}">
                  <i class="fa fa-pencil"></i> Edit
                </button>
                <button type="button" class="btn btn-xs btn-outline-danger font-weight-bold btn-delete-plan-api" data-api-id="${escapeHtml(api.id)}" data-api-name="${escapeHtml(api.name)}">
                  <i class="fa fa-trash"></i>
                </button>
              </td>
            </tr>
          `;
        }).join('');

    const extraCss = `
      .pa-topbar {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
        gap: 8px; margin-bottom: 9px;
      }
      .pa-title-wrap { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .pa-title-wrap h1 { font-size: 16px; font-weight: 800; color: #0f2942; margin: 0; }
      .pa-pill {
        padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 800;
        background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd;
      }
      .pa-btn-add {
        border: none; border-radius: 9px; padding: 7px 15px;
        background: linear-gradient(135deg, #059669, #047857); color: #fff;
        font-size: 12px; font-weight: 800; cursor: pointer;
        box-shadow: 0 5px 12px -4px rgba(5,150,105,0.45);
      }
      .pa-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 10px;
      }
      .pa-card-head {
        padding: 8px 13px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; font-size: 12.5px; font-weight: 800;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      }
      .pa-table th {
        background: #f1f6fc; color: #1e3a5f; font-size: 10.5px; font-weight: 800;
        text-transform: uppercase; padding: 7px 10px; border-top: none;
      }
      .pa-table td { padding: 7px 10px; font-size: 12px; vertical-align: middle; border-color: #edf2f7; }
      .pa-select, .pa-input {
        width: 100%; height: 32px; padding: 4px 9px; font-size: 12px; font-weight: 600;
        color: #0f2942; background: #fff; border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
      }
      .pa-select:focus, .pa-input:focus { border-color: #0284c7; box-shadow: 0 0 0 2.5px rgba(2,132,199,0.16); }
      .pa-footer {
        padding: 8px 13px; background: #f8fbff; border-top: 1px solid #d8e5f3;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      }
      .pa-btn-save {
        border: none; border-radius: 8px; padding: 7px 18px;
        background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff;
        font-size: 12px; font-weight: 800; cursor: pointer;
      }
      .pa-alert {
        display: none; padding: 8px 12px; border-radius: 9px; font-size: 12px; font-weight: 700; margin-bottom: 8px;
      }
      .pa-alert.show { display: block; }
      .pa-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .pa-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .pa-upload-zone {
        background: linear-gradient(135deg, #eff6ff 0%, #f0f9ff 100%);
        border: 1.5px dashed #38bdf8; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px;
      }
      .pa-dyn-grid {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px;
      }
      .pa-ep-grid {
        display: grid; grid-template-columns: 1fr; gap: 6px; margin-top: 6px;
      }
      .pa-field label {
        display: block; font-size: 11px; font-weight: 800; color: #1e3a5f; margin-bottom: 3px;
      }
    `;

    const bodyHtml = `
      <div class="pa-topbar">
        <div class="pa-title-wrap">
          <h1><i class="fa fa-sitemap text-primary mr-1"></i> Plan API Configuration &amp; Service Switching</h1>
          <span class="pa-pill">Configured Plan APIs: <b>${planApis.length}</b></span>
        </div>
        <button type="button" id="btnOpenAddPlanApi" class="pa-btn-add">
          <i class="fa fa-plus-circle mr-1"></i> Add Plan API
        </button>
      </div>

      <div id="paAlert" class="pa-alert" role="status" aria-live="polite"></div>

      <!-- Switching Table Card -->
      <section class="pa-card" aria-label="Plan API Service Switching">
        <div class="pa-card-head">
          <span><i class="fa fa-random mr-1"></i> Plan API Switching (Choose Active API Per Service)</span>
          <span style="font-size:11px;opacity:0.9;">Each service routes through its selected Plan API</span>
        </div>
        <form id="planSwitchingForm">
          <div class="table-responsive">
            <table class="table table-hover mb-0 pa-table">
              <thead>
                <tr>
                  <th class="text-center">#</th>
                  <th>Plan Service</th>
                  <th>Select Configured Plan API</th>
                  <th>Active Endpoint Preview</th>
                </tr>
              </thead>
              <tbody>
                ${switchingRowsHtml}
              </tbody>
            </table>
          </div>
          <div class="pa-footer">
            <span class="small text-muted font-weight-bold">
              Switching updates live Operator/Circle Fetch, Mobile Plan, DTH Customer Fetch, DTH Plan List, and DTH Heavy Refresh immediately.
            </span>
            <button type="submit" id="btnSaveSwitching" class="pa-btn-save">
              <i class="fa fa-save mr-1"></i> Save Switching Settings
            </button>
          </div>
        </form>
      </section>

      <!-- Configured Plan APIs Table -->
      <section class="pa-card" aria-label="Configured Plan APIs">
        <div class="pa-card-head">
          <span><i class="fa fa-plug mr-1"></i> Configured Plan APIs</span>
          <span style="font-size:11px;opacity:0.9;">PDF Auto-Parsed &amp; Manual APIs</span>
        </div>
        <div class="table-responsive">
          <table class="table table-hover mb-0 pa-table">
            <thead>
              <tr>
                <th class="text-center" style="width:42px;">#</th>
                <th>API Name</th>
                <th>Domain / Base URL</th>
                <th>Required Credentials</th>
                <th class="text-center">Services Mapped</th>
                <th class="text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              ${apiListRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <!-- Modal: Add / Edit Plan API with PDF Document Upload -->
      <div class="modal fade" id="planApiModal" tabindex="-1" role="dialog" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header bg-dark text-white py-2 px-3">
              <h5 class="modal-title font-weight-bold" id="planApiModalTitle" style="font-size:14px;">
                <i class="fa fa-file-pdf-o text-info mr-2"></i> Add Plan API (Upload PDF Document)
              </h5>
              <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">&times;</button>
            </div>
            <form id="planApiSaveForm" autocomplete="off">
              <div class="modal-body p-3">
                <input type="hidden" id="paEditId" value="">
                <div id="paModalAlert" class="pa-alert" role="status"></div>

                <div class="pa-upload-zone">
                  <div class="d-flex align-items-center justify-content-between flex-wrap" style="gap:8px;">
                    <div>
                      <strong class="text-primary d-block" style="font-size:12px;">
                        <i class="fa fa-cloud-upload mr-1"></i> Upload Plan API Document (PDF / TXT / JSON)
                      </strong>
                      <small class="text-muted">System auto-reads the PDF, configures service endpoints, and displays required Domain / User ID / Password / Token boxes.</small>
                    </div>
                    <input type="file" id="paDocFileInput" accept=".pdf,.txt,.json,.doc,.docx,.md" class="form-control-file" style="max-width:250px;font-size:11.5px;">
                  </div>
                  <div id="paDocParseStatus" class="small font-weight-bold text-primary mt-1"></div>
                </div>

                <div class="pa-dyn-grid mb-2">
                  <div class="pa-field">
                    <label for="paApiName">API Name *</label>
                    <input type="text" id="paApiName" class="pa-input" placeholder="e.g. Ezytm Plan API" required>
                  </div>
                  <div class="pa-field">
                    <label for="paRequestType">Request Method</label>
                    <select id="paRequestType" class="pa-select">
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                    </select>
                  </div>
                </div>

                <div class="mb-2">
                  <strong class="d-block text-dark mb-1" style="font-size:11.5px;text-transform:uppercase;">Required Credentials (Auto-detected from PDF)</strong>
                  <div class="pa-dyn-grid" id="paCredentialBoxes">
                    <div class="pa-field" data-cred-box="domain">
                      <label for="paCredDomain">Domain / Base URL *</label>
                      <input type="text" id="paCredDomain" class="pa-input" placeholder="https://planapi.in">
                    </div>
                    <div class="pa-field" data-cred-box="userId">
                      <label for="paCredUserId" id="lblCredUserId">User ID <span class="badge badge-light border">ApiUserID</span></label>
                      <input type="text" id="paCredUserId" class="pa-input" placeholder="Enter User ID">
                    </div>
                    <div class="pa-field" data-cred-box="password">
                      <label for="paCredPassword" id="lblCredPassword">Password <span class="badge badge-light border">ApiPassword</span></label>
                      <input type="text" id="paCredPassword" class="pa-input" placeholder="Enter Password">
                    </div>
                    <div class="pa-field" data-cred-box="token">
                      <label for="paCredToken" id="lblCredToken">API Token <span class="badge badge-light border">token</span></label>
                      <input type="text" id="paCredToken" class="pa-input" placeholder="Enter API Token (if required)">
                    </div>
                  </div>
                </div>

                <div>
                  <strong class="d-block text-dark mb-1" style="font-size:11.5px;text-transform:uppercase;">Service Endpoints (Auto-configured from Document)</strong>
                  <div class="pa-ep-grid">
                    ${PLAN_SERVICE_DEFINITIONS.map((svc) => `
                      <div class="pa-field">
                        <label for="paEp_${escapeHtml(svc.key)}">${escapeHtml(svc.label)}</label>
                        <input type="text" id="paEp_${escapeHtml(svc.key)}" class="pa-input pa-ep-input" data-ep-key="${escapeHtml(svc.key)}" placeholder="https://domain/api/...">
                      </div>
                    `).join('')}
                  </div>
                </div>
              </div>
              <div class="modal-footer py-2">
                <button type="button" class="btn btn-sm btn-secondary" data-dismiss="modal">Close</button>
                <button type="submit" id="btnSavePlanApi" class="pa-btn-add">
                  <i class="fa fa-check-circle mr-1"></i> Save Plan API
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var PLAN_APIS = ${planApisJsonSafe};
          var paAlert = document.getElementById('paAlert');
          var paModalAlert = document.getElementById('paModalAlert');
          var detectedAuthFields = [
            { key: 'domain', label: 'Domain / Base URL', paramName: 'domain', required: true },
            { key: 'userId', label: 'User ID', paramName: 'ApiUserID', required: false },
            { key: 'password', label: 'Password', paramName: 'ApiPassword', required: false },
            { key: 'token', label: 'API Token / Key', paramName: 'token', required: false }
          ];

          function esc(v) {
            return String(v == null ? '' : v)
              .replace(/&/g, '&amp;').replace(/</g, '&lt;')
              .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          }

          function showBanner(el, ok, msg) {
            if (!el) return;
            el.textContent = msg;
            el.className = 'pa-alert show ' + (ok ? 'ok' : 'err');
          }

          function applyVisibleAuthBoxes(fields) {
            detectedAuthFields = Array.isArray(fields) && fields.length ? fields : detectedAuthFields;
            var keysMap = {};
            detectedAuthFields.forEach(function (f) { keysMap[f.key] = f; });

            ['domain', 'userId', 'password', 'token'].forEach(function (k) {
              var box = document.querySelector('[data-cred-box="' + k + '"]');
              if (!box) return;
              if (keysMap[k] || k === 'domain') {
                box.style.display = 'block';
                var meta = keysMap[k] || { label: k, paramName: k };
                if (k === 'userId' && document.getElementById('lblCredUserId')) {
                  document.getElementById('lblCredUserId').innerHTML = 'User ID <span class="badge badge-light border">' + esc(meta.paramName || 'ApiUserID') + '</span>';
                }
                if (k === 'password' && document.getElementById('lblCredPassword')) {
                  document.getElementById('lblCredPassword').innerHTML = 'Password <span class="badge badge-light border">' + esc(meta.paramName || 'ApiPassword') + '</span>';
                }
                if (k === 'token' && document.getElementById('lblCredToken')) {
                  document.getElementById('lblCredToken').innerHTML = 'API Token <span class="badge badge-light border">' + esc(meta.paramName || 'token') + '</span>';
                }
              } else {
                box.style.display = 'none';
              }
            });
          }

          // Update endpoint preview when switching dropdown changes
          document.querySelectorAll('.pa-switch-select').forEach(function (sel) {
            sel.addEventListener('change', function () {
              var svcKey = sel.getAttribute('data-service-key');
              var apiObj = PLAN_APIS.find(function (a) { return a.id === sel.value; });
              var prevEl = document.getElementById('epPreview_' + svcKey);
              if (prevEl) {
                var epUrl = apiObj && apiObj.endpoints && apiObj.endpoints[svcKey] ? apiObj.endpoints[svcKey].url : '';
                prevEl.textContent = epUrl || 'Not mapped on selected API';
              }
            });
          });

          // Save switching settings
          var switchForm = document.getElementById('planSwitchingForm');
          if (switchForm) {
            switchForm.addEventListener('submit', async function (e) {
              e.preventDefault();
              var btn = document.getElementById('btnSaveSwitching');
              btn.disabled = true;
              var mapping = {};
              document.querySelectorAll('.pa-switch-select').forEach(function (sel) {
                mapping[sel.getAttribute('data-service-key')] = sel.value || '';
              });
              try {
                var res = await fetch('/api/admin/apis/plan-api/switching', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ switching: mapping })
                });
                var data = await res.json();
                if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save switching settings.');
                showBanner(paAlert, true, data.message || 'Plan API switching saved successfully.');
              } catch (err) {
                showBanner(paAlert, false, err.message);
              } finally {
                btn.disabled = false;
              }
            });
          }

          function resetModalForm() {
            document.getElementById('planApiSaveForm').reset();
            document.getElementById('paEditId').value = '';
            document.getElementById('planApiModalTitle').innerHTML = '<i class="fa fa-file-pdf-o text-info mr-2"></i> Add Plan API (Upload PDF Document)';
            document.getElementById('paDocParseStatus').textContent = '';
            if (paModalAlert) paModalAlert.className = 'pa-alert';
            applyVisibleAuthBoxes([
              { key: 'domain', label: 'Domain / Base URL', paramName: 'domain', required: true },
              { key: 'userId', label: 'User ID', paramName: 'ApiUserID', required: false },
              { key: 'password', label: 'Password', paramName: 'ApiPassword', required: false },
              { key: 'token', label: 'API Token / Key', paramName: 'token', required: false }
            ]);
          }

          document.getElementById('btnOpenAddPlanApi').addEventListener('click', function () {
            resetModalForm();
            $('#planApiModal').modal('show');
          });

          // Upload & parse API document PDF
          var docInp = document.getElementById('paDocFileInput');
          if (docInp) {
            docInp.addEventListener('change', async function () {
              var file = docInp.files && docInp.files[0];
              if (!file) return;
              var statusEl = document.getElementById('paDocParseStatus');
              statusEl.textContent = 'Reading and configuring from ' + file.name + '...';
              if (paModalAlert) paModalAlert.className = 'pa-alert';

              try {
                var b64 = await new Promise(function (res, rej) {
                  var r = new FileReader();
                  r.onload = function () { res(String(r.result || '').split(',')[1] || ''); };
                  r.onerror = rej;
                  r.readAsDataURL(file);
                });
                var res = await fetch('/api/admin/apis/plan-api/parse-document', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ fileName: file.name, mimeType: file.type, base64Data: b64 })
                });
                var data = await res.json();
                if (!res.ok || !data.ok) throw new Error(data.error || 'Could not parse document.');

                var cfg = data.parsedConfig || {};
                if (!document.getElementById('paApiName').value.trim()) {
                  document.getElementById('paApiName').value = cfg.suggestedName || '';
                }
                if (cfg.requestType) document.getElementById('paRequestType').value = cfg.requestType;
                if (cfg.baseDomain) document.getElementById('paCredDomain').value = cfg.baseDomain;
                applyVisibleAuthBoxes(cfg.authFields || []);

                var eps = cfg.endpoints || {};
                document.querySelectorAll('.pa-ep-input').forEach(function (inp) {
                  var k = inp.getAttribute('data-ep-key');
                  if (eps[k] && eps[k].url) inp.value = eps[k].url;
                });

                statusEl.textContent = 'PDF parsed successfully (' + (cfg.detectedUrlCount || 0) + ' URLs found). Fill required credentials and click Save.';
              } catch (err) {
                statusEl.textContent = '';
                showBanner(paModalAlert, false, err.message);
              }
            });
          }

          // Edit existing Plan API
          document.querySelectorAll('.btn-edit-plan-api').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var id = btn.getAttribute('data-api-id');
              var apiObj = PLAN_APIS.find(function (a) { return a.id === id; });
              if (!apiObj) return;
              resetModalForm();
              document.getElementById('paEditId').value = apiObj.id;
              document.getElementById('planApiModalTitle').innerHTML = '<i class="fa fa-pencil text-info mr-2"></i> Edit Plan API';
              document.getElementById('paApiName').value = apiObj.name || '';
              document.getElementById('paRequestType').value = apiObj.requestType || 'GET';
              document.getElementById('paCredDomain').value = apiObj.credentials.domain || apiObj.baseDomain || '';
              document.getElementById('paCredUserId').value = apiObj.credentials.userId || '';
              document.getElementById('paCredPassword').value = apiObj.credentials.password || '';
              document.getElementById('paCredToken').value = apiObj.credentials.token || '';
              applyVisibleAuthBoxes(apiObj.authFields || []);
              document.querySelectorAll('.pa-ep-input').forEach(function (inp) {
                var k = inp.getAttribute('data-ep-key');
                inp.value = (apiObj.endpoints && apiObj.endpoints[k] && apiObj.endpoints[k].url) || '';
              });
              $('#planApiModal').modal('show');
            });
          });

          // Save Plan API
          document.getElementById('planApiSaveForm').addEventListener('submit', async function (e) {
            e.preventDefault();
            var btn = document.getElementById('btnSavePlanApi');
            btn.disabled = true;
            var endpointsPayload = {};
            var reqMethod = document.getElementById('paRequestType').value || 'GET';
            document.querySelectorAll('.pa-ep-input').forEach(function (inp) {
              var k = inp.getAttribute('data-ep-key');
              var v = inp.value.trim();
              if (v) endpointsPayload[k] = { url: v, method: reqMethod };
            });

            var payload = {
              id: document.getElementById('paEditId').value.trim() || undefined,
              name: document.getElementById('paApiName').value.trim(),
              baseDomain: document.getElementById('paCredDomain').value.trim(),
              requestType: reqMethod,
              authFields: detectedAuthFields,
              credentials: {
                domain: document.getElementById('paCredDomain').value.trim(),
                userId: document.getElementById('paCredUserId').value.trim(),
                password: document.getElementById('paCredPassword').value.trim(),
                token: document.getElementById('paCredToken').value.trim(),
              },
              endpoints: endpointsPayload,
            };

            try {
              var res = await fetch('/api/admin/apis/plan-api/add', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
              });
              var data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save Plan API.');
              location.reload();
            } catch (err) {
              showBanner(paModalAlert, false, err.message);
              btn.disabled = false;
            }
          });

          // Delete Plan API
          document.querySelectorAll('.btn-delete-plan-api').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.getAttribute('data-api-id');
              var name = btn.getAttribute('data-api-name') || 'this Plan API';
              if (!window.confirm('Delete "' + name + '"?')) return;
              try {
                var res = await fetch('/api/admin/apis/plan-api/' + encodeURIComponent(id) + '/delete', {
                  method: 'POST',
                  credentials: 'same-origin',
                });
                var data = await res.json();
                if (!res.ok || !data.ok) throw new Error(data.error || 'Delete failed.');
                location.reload();
              } catch (err) {
                showBanner(paAlert, false, err.message);
              }
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Plan API - Admin Panel',
      activePath: '/admin/apis/plan-api',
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
    });
    response.end(html);
  }

  async function handleParsePlanApiDocument(request, response, input = {}) {
    await ensurePlanApiTablesAndSeed();
    const fileName = String(input.fileName || '').trim().slice(0, 150);
    const mimeType = String(input.mimeType || '').trim().slice(0, 120);
    let extractedText = String(input.rawText || '').trim();

    if (!extractedText) {
      const b64 = String(input.base64Data || '').trim();
      if (!b64) throw httpError('Please upload a Plan API PDF or text document.', 400);
      const buffer = Buffer.from(b64, 'base64');
      if (buffer.length > MAX_DOC_BYTES) {
        throw httpError('Uploaded Plan API document must be under 5 MB.', 400);
      }
      extractedText = extractTextFromDocumentBuffer(buffer, fileName, mimeType);
    }

    const parsedConfig = parsePlanApiDocumentText(extractedText, fileName);

    const urlsToCheck = [
      parsedConfig.baseDomain,
      ...Object.values(parsedConfig.endpoints || {}).map((e) => e && e.url).filter(Boolean),
    ].filter(Boolean);

    for (const u of urlsToCheck) {
      if (typeof assertSafePublicUrl === 'function') {
        try {
          await assertSafePublicUrl(u.replace(/\[[^\]]+\]|\{[^}]+\}/g, 'sample'));
        } catch (err) {
          throw httpError(`Detected unsafe URL in document (${u}): ${err.message}`, 400);
        }
      }
    }

    sendJson(response, 200, {
      ok: true,
      parsedConfig,
      extractedPreview: extractedText.slice(0, 600),
    });
  }

  async function handleSavePlanApi(request, response, input = {}) {
    await ensurePlanApiTablesAndSeed();
    const editId = String(input.id || '').trim();
    const name = String(input.name || '').trim().slice(0, 120);
    const baseDomain = String(input.baseDomain || input.credentials?.domain || '').trim().slice(0, 200);
    const requestType = String(input.requestType || 'GET').trim().toUpperCase() === 'POST' ? 'POST' : 'GET';

    if (!name) throw httpError('API Name is required.', 400);
    if (!baseDomain) throw httpError('Domain / Base URL is required.', 400);

    if (typeof assertSafePublicUrl === 'function') {
      await assertSafePublicUrl(baseDomain.startsWith('http') ? baseDomain : `https://${baseDomain}`);
    }

    const authFields = Array.isArray(input.authFields) ? input.authFields : [];
    const creds = {
      domain: baseDomain,
      userId: String(input.credentials?.userId || '').trim(),
      password: String(input.credentials?.password || '').trim(),
      token: String(input.credentials?.token || '').trim(),
    };
    const rawEndpoints = typeof input.endpoints === 'object' && input.endpoints !== null ? input.endpoints : {};
    const sanitizedEndpoints = {};
    for (const def of PLAN_SERVICE_DEFINITIONS) {
      const ep = rawEndpoints[def.key];
      const epUrl = String(typeof ep === 'string' ? ep : (ep?.url || '')).trim();
      if (epUrl) {
        if (typeof assertSafePublicUrl === 'function') {
          const checkUrl = epUrl.startsWith('http') ? epUrl : `${baseDomain.replace(/\/+$/, '')}/${epUrl.replace(/^\/+/, '')}`;
          await assertSafePublicUrl(checkUrl.replace(/\[[^\]]+\]|\{[^}]+\}/g, 'sample'));
        }
        sanitizedEndpoints[def.key] = { url: epUrl, method: requestType };
      }
    }

    const credsCipher = typeof encryptServiceConfig === 'function' ? encryptServiceConfig(creds) : JSON.stringify(creds);

    if (editId && UUID_REGEX.test(editId)) {
      const upd = await db.query(
        `UPDATE admin_plan_apis
         SET name = $1, base_domain = $2, request_type = $3, auth_fields = $4::jsonb,
             credentials_ciphertext = $5, endpoints = $6::jsonb, updated_at = now()
         WHERE id = $7
         RETURNING id, name`,
        [name, baseDomain, requestType, JSON.stringify(authFields), credsCipher, JSON.stringify(sanitizedEndpoints), editId],
      );
      if (!upd.rowCount) throw httpError('Plan API not found.', 404);
      sendJson(response, 200, { ok: true, id: upd.rows[0].id, name: upd.rows[0].name, message: 'Plan API updated successfully.' });
      return;
    }

    const ins = await db.query(
      `INSERT INTO admin_plan_apis (name, base_domain, request_type, auth_fields, credentials_ciphertext, endpoints, is_active)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, true)
       RETURNING id, name`,
      [name, baseDomain, requestType, JSON.stringify(authFields), credsCipher, JSON.stringify(sanitizedEndpoints)],
    );
    sendJson(response, 201, { ok: true, id: ins.rows[0].id, name: ins.rows[0].name, message: 'Plan API added successfully.' });
  }

  async function handleSavePlanApiSwitching(request, response, input = {}) {
    await ensurePlanApiTablesAndSeed();
    const rawMap = typeof input.switching === 'object' && input.switching !== null ? input.switching : {};
    const cleaned = {};
    for (const def of PLAN_SERVICE_DEFINITIONS) {
      const apiId = String(rawMap[def.key] || '').trim();
      if (apiId) {
        if (!UUID_REGEX.test(apiId)) throw httpError(`Invalid API selected for ${def.label}.`, 400);
        const check = await db.query('SELECT id FROM admin_plan_apis WHERE id = $1 LIMIT 1', [apiId]);
        if (!check.rowCount) throw httpError(`Selected Plan API for ${def.label} does not exist.`, 404);
      }
      cleaned[def.key] = apiId;
    }

    const cipher = typeof encryptServiceConfig === 'function' ? encryptServiceConfig(cleaned) : JSON.stringify(cleaned);
    await db.query(
      `INSERT INTO admin_service_settings (service_key, is_enabled, config_ciphertext, updated_at)
       VALUES ('plan_api_switching', true, $1, now())
       ON CONFLICT (service_key) DO UPDATE
       SET is_enabled = true, config_ciphertext = EXCLUDED.config_ciphertext, updated_at = now()`,
      [cipher],
    );

    sendJson(response, 200, { ok: true, switching: cleaned, message: 'Plan API service switching saved successfully.' });
  }

  async function handleDeletePlanApi(request, response, apiId) {
    if (!UUID_REGEX.test(String(apiId || ''))) throw httpError('Invalid Plan API ID.', 400);
    await db.query('DELETE FROM admin_plan_apis WHERE id = $1', [apiId]);
    sendJson(response, 200, { ok: true, message: 'Plan API deleted.' });
  }

  return {
    sendAdminPlanApiPage,
    handleParsePlanApiDocument,
    handleSavePlanApi,
    handleSavePlanApiSwitching,
    handleDeletePlanApi,
    parsePlanApiDocumentText,
  };
};
