'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');
const { getClientIp } = require('../lib/client-ip');
const { hashApiToken, maskApiToken, generateRawApiToken } = require('../lib/api-token-utils');

/**
 * User Panel API Configurations Page (`/extra/api-configurations`).
 * Allows API/Buyer users to configure:
 *   1. Response / Callback URL (SSRF-checked)
 *   2. Strict Whitelisted Server IPs (applied across recharge, complain, balance, status)
 *   3. Cryptographic API Token (regenerable on demand; saving invalidates previous token)
 */
module.exports = function createUserApiConfigurationsPage({
  db,
  assertSafePublicUrl,
  sendJson,
  httpError,
}) {
  function generateFreshApiToken() {
    return generateRawApiToken();
  }

  function normalizeAndValidateIps(rawList) {
    const arr = Array.isArray(rawList)
      ? rawList
      : String(rawList || '').split(/[\s,;]+/);
    const seen = new Set();
    const valid = [];
    for (const raw of arr) {
      const cleaned = String(raw || '').replace(/^::ffff:/i, '').trim();
      if (!cleaned) continue;
      if (!net.isIP(cleaned)) {
        throw httpError(`Invalid IP address: ${cleaned}. Only valid IPv4 or IPv6 addresses are allowed.`, 400);
      }
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        valid.push(cleaned);
      }
    }
    if (valid.length > 25) {
      throw httpError('Maximum 25 whitelisted IP addresses are allowed per account.', 400);
    }
    return valid;
  }

  async function sendUserApiConfigurationsPage(request, user, response) {
    const detectedIp = getClientIp(request) || '';

    const [userRes, ipsRes] = await Promise.all([
      db.query('SELECT id, username, name, callback_url, api_token, api_token_preview FROM users WHERE id = $1 LIMIT 1', [user.id]),
      db.query(
        "SELECT id, ip_address, status, created_at FROM user_whitelisted_ips WHERE user_id = $1 AND status IN ('approved', 'active') ORDER BY created_at ASC",
        [user.id],
      ).catch(() => ({ rows: [] })),
    ]);

    const uRow = userRes.rows[0] || {};
    const callbackUrl = uRow.callback_url || '';
    const apiTokenPreview = uRow.api_token_preview || (uRow.api_token ? maskApiToken(uRow.api_token) : '');
    const ips = (ipsRes.rows || []).map((r) => String(r.ip_address || '').trim()).filter(Boolean);

    const extraCss = `
      .ac-wrap { width: 100%; padding: 0; }
      .ac-header {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 10px; margin-bottom: 10px;
      }
      .ac-title-wrap { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
      .ac-title-wrap h4 { margin: 0; font-size: 16.5px; font-weight: 800; color: #0f2942; }
      .ac-sec-badge {
        padding: 3px 11px; border-radius: 99px; font-size: 11px; font-weight: 800;
      }
      .ac-sec-badge.strict { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
      .ac-sec-badge.open { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }

      .ac-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
        gap: 11px;
        align-items: start;
      }
      @media (max-width: 991px) { .ac-grid { grid-template-columns: 1fr; } }

      .ac-card {
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
        overflow: hidden;
        margin-bottom: 10px;
      }
      .ac-card-head {
        padding: 8px 13px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        display: flex; align-items: center; justify-content: space-between;
      }
      .ac-card-head h5 { margin: 0; font-size: 13px; font-weight: 800; color: #fff; }
      .ac-card-body { padding: 13px 14px; }

      .ac-field { margin-bottom: 14px; }
      .ac-lbl { display: block; margin: 0 0 4px; font-size: 11.5px; font-weight: 800; color: #0f2942; }
      .ac-sub { font-size: 10.5px; color: #64748b; margin-top: 3px; font-weight: 600; }
      .ac-input-group { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .ac-input {
        flex: 1; min-width: 190px; height: 34px; padding: 4px 10px;
        font-size: 12px; font-weight: 700; color: #0f2942;
        background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; outline: none;
      }
      .ac-input:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14); }
      .ac-input[readonly] { background: #f8fafc; color: #0369a1; }

      .ac-btn {
        height: 34px; padding: 0 14px; border: none; border-radius: 8px;
        font-size: 11.5px; font-weight: 800; cursor: pointer;
        display: inline-flex; align-items: center; gap: 6px;
      }
      .ac-btn-sky { background: linear-gradient(145deg, #38bdf8, #0284c7); color: #fff; box-shadow: 0 4px 10px -3px rgba(2, 132, 199, 0.35); }
      .ac-btn-amber { background: linear-gradient(145deg, #fbbf24, #d97706); color: #fff; }
      .ac-btn-slate { background: #e2e8f0; color: #1e293b; }
      .ac-btn-save {
        height: 36px; padding: 0 22px;
        background: linear-gradient(145deg, #34d399, #059669); color: #fff;
        box-shadow: 0 6px 14px -4px rgba(5, 150, 105, 0.45);
      }
      .ac-btn:disabled { opacity: 0.65; cursor: not-allowed; }

      .ac-ip-list {
        display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;
        min-height: 34px; padding: 6px 8px;
        background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px;
      }
      .ac-ip-chip {
        display: inline-flex; align-items: center; gap: 6px;
        padding: 3px 9px; border-radius: 99px;
        background: #e0f2fe; border: 1px solid #bae6fd; color: #0369a1;
        font-size: 11.5px; font-weight: 800; font-family: ui-monospace, monospace;
      }
      .ac-ip-del {
        border: none; background: none; color: #dc2626; cursor: pointer;
        font-weight: 800; font-size: 13px; line-height: 1; padding: 0;
      }
      .ac-token-notice {
        display: none; margin-top: 5px; padding: 5px 9px; border-radius: 7px;
        background: #fef3c7; border: 1px solid #fde68a; color: #92400e;
        font-size: 11px; font-weight: 700;
      }
      .ac-token-notice.show { display: block; }

      .ac-foot {
        padding-top: 10px; border-top: 1px solid #e2e8f0;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .ac-msg { font-size: 12px; font-weight: 800; min-height: 18px; }
      .ac-code-box {
        background: #0f172a; color: #e2e8f0; border-radius: 9px; padding: 10px 12px;
        font-size: 11px; font-family: ui-monospace, monospace; overflow-x: auto; margin: 0;
      }
      .font-monospace { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    `;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>API Configurations - API User Panel</title>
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
        <div class="ac-wrap">
          <div class="ac-header">
            <div class="ac-title-wrap">
              <h4>API Configurations</h4>
              <span id="acStrictBadge" class="ac-sec-badge ${ips.length > 0 ? 'strict' : 'open'}">
                ${ips.length > 0 ? `<i class="fa fa-lock mr-1"></i>Strict IP Protection (${ips.length} IP)` : '<i class="fa fa-exclamation-triangle mr-1"></i>No IP Locked (Add IP for Strict Security)'}
              </span>
            </div>
            <span style="font-size:11.5px;font-weight:700;color:#475569;">User ID: <code>${escapeHtml(uRow.username || user.username || '')}</code> &bull; Detected IP: <code>${escapeHtml(detectedIp)}</code></span>
          </div>

          <div class="ac-grid">
            <section class="ac-card" aria-label="API Credentials & Security Settings">
              <div class="ac-card-head">
                <h5><i class="fa fa-sliders mr-1"></i> API Security &amp; Webhook Configuration</h5>
              </div>
              <div class="ac-card-body">
                <form id="apiConfigForm" autocomplete="off">
                  <!-- 1. Callback / Response URL -->
                  <div class="ac-field">
                    <label class="ac-lbl" for="acCallbackUrl">Response / Callback URL</label>
                    <div class="ac-input-group">
                      <input id="acCallbackUrl" type="url" class="ac-input font-monospace" value="${escapeHtml(callbackUrl)}" placeholder="https://yourdomain.com/api/recharge-callback">
                    </div>
                    <div class="ac-sub">Every recharge response and async status update generated by the system will be dispatched to this URL.</div>
                  </div>

                  <!-- 2. Whitelisted IP Address -->
                  <div class="ac-field">
                    <label class="ac-lbl" for="acIpInput">Whitelisted Server IP(s)</label>
                    <div class="ac-input-group">
                      <input id="acIpInput" type="text" class="ac-input font-monospace" placeholder="Enter Server IPv4 or IPv6 (e.g. 103.15.22.45)">
                      <button type="button" id="btnAddIp" class="ac-btn ac-btn-sky"><i class="fa fa-plus"></i> Add IP</button>
                      ${detectedIp ? `<button type="button" id="btnUseMyIp" class="ac-btn ac-btn-slate" data-my-ip="${escapeHtml(detectedIp)}">Use Current IP</button>` : ''}
                    </div>
                    <div id="acIpList" class="ac-ip-list" aria-live="polite"></div>
                    <div class="ac-sub">Once any IP is saved here, Recharge, Complain, Balance &amp; Status API requests are accepted ONLY from these IP(s). Requests from any other IP receive <code>403 Invalid IP</code>.</div>
                  </div>

                  <!-- 3. Generate API Token -->
                  <div class="ac-field">
                    <label class="ac-lbl" for="acApiToken">API Token <span class="hint">(Hashed in DB — shown once upon generation)</span></label>
                    <div class="ac-input-group">
                      <input id="acApiToken" type="text" class="ac-input font-monospace" value="${escapeHtml(apiTokenPreview)}" data-token-regenerated="false" placeholder="Click Generate API Token to issue a token" readonly>
                      <button type="button" id="btnCopyToken" class="ac-btn ac-btn-slate" title="Copy Token"><i class="fa fa-copy"></i> Copy</button>
                      <button type="button" id="btnGenToken" class="ac-btn ac-btn-amber"><i class="fa fa-refresh"></i> Generate API Token</button>
                    </div>
                    <div id="acTokenNotice" class="ac-token-notice">
                      <i class="fa fa-info-circle mr-1"></i> New API Token generated! Copy it now and click <strong>Save</strong> to activate it (the full token is shown only once for security).
                    </div>
                    <div class="ac-sub">All API requests require this current token. Regenerating &amp; saving immediately rejects requests using the old token.</div>
                  </div>

                  <div class="ac-foot">
                    <div id="acStatusMsg" class="ac-msg text-danger" role="status" aria-live="polite"></div>
                    <button type="submit" id="btnSaveApiConfig" class="ac-btn ac-btn-save"><i class="fa fa-save"></i> Save</button>
                  </div>
                </form>
              </div>
            </section>

            <!-- Right Panel: Integration Quick Reference -->
            <section class="ac-card" aria-label="Callback & Auth Details">
              <div class="ac-card-head">
                <h5><i class="fa fa-code mr-1"></i> Callback &amp; Authentication Reference</h5>
              </div>
              <div class="ac-card-body">
                <p style="font-size:11.5px;color:#334155;font-weight:600;margin-bottom:8px;">
                  Pass your active <code>api_token</code> on every request to <code>/webservices/api/recharge</code>, <code>/webservices/api/balance</code>, and <code>/webservices/api/complain</code>.
                </p>
                <div style="font-size:11px;font-weight:800;color:#0f2942;margin-bottom:4px;">Sample Response Sent to Callback URL (JSON POST):</div>
                <pre class="ac-code-box">{
  "status": "SUCCESS",
  "recharge_id": "9b1deb4d-3b7d-...",
  "ref_id": "CLIENT_REF_101",
  "operator": "AT",
  "number": "9876543210",
  "amount": "199.00",
  "buyer_margin": "2.50",
  "opt_id": "AIRTEL998877",
  "balance": "1450.50",
  "statuscode": "0"
}</pre>
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  </div>
</div>
<script src="/auth-client.js"></script>
<script>
  (function () {
    var ips = ${JSON.stringify(ips)};
    var ipListEl = document.getElementById('acIpList');
    var ipInp = document.getElementById('acIpInput');
    var tokenInp = document.getElementById('acApiToken');
    var tokenNotice = document.getElementById('acTokenNotice');
    var msgEl = document.getElementById('acStatusMsg');
    var saveBtn = document.getElementById('btnSaveApiConfig');
    var form = document.getElementById('apiConfigForm');

    function esc(v) {
      return String(v || '').replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function renderIps() {
      if (!ips.length) {
        ipListEl.innerHTML = '<span style="font-size:11px;color:#64748b;font-weight:600;">No IP added yet. Add your server IP above and click Save.</span>';
        return;
      }
      ipListEl.innerHTML = ips.map(function (ip, idx) {
        return '<span class="ac-ip-chip"><span>' + esc(ip) + '</span><button type="button" class="ac-ip-del" data-del-idx="' + idx + '" title="Remove IP">&times;</button></span>';
      }).join('');
      ipListEl.querySelectorAll('[data-del-idx]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var i = parseInt(btn.dataset.delIdx, 10);
          if (!isNaN(i)) { ips.splice(i, 1); renderIps(); }
        });
      });
    }

    function addIpValue(raw) {
      msgEl.textContent = '';
      var parts = String(raw || '').split(/[\\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (!parts.length) return;
      parts.forEach(function (p) {
        if (ips.indexOf(p) === -1) ips.push(p);
      });
      if (ipInp) ipInp.value = '';
      renderIps();
    }

    renderIps();

    document.getElementById('btnAddIp').addEventListener('click', function () {
      addIpValue(ipInp.value);
    });

    if (ipInp) {
      ipInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          addIpValue(ipInp.value);
        }
      });
    }

    var myIpBtn = document.getElementById('btnUseMyIp');
    if (myIpBtn) {
      myIpBtn.addEventListener('click', function () {
        addIpValue(myIpBtn.dataset.myIp);
      });
    }

    document.getElementById('btnCopyToken').addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText && tokenInp.value) {
        navigator.clipboard.writeText(tokenInp.value).catch(function () {});
        var btn = document.getElementById('btnCopyToken');
        var orig = btn.innerHTML;
        btn.innerHTML = '<i class="fa fa-check text-success"></i> Copied';
        setTimeout(function () { btn.innerHTML = orig; }, 1100);
      }
    });

    document.getElementById('btnGenToken').addEventListener('click', async function () {
      var btn = document.getElementById('btnGenToken');
      btn.disabled = true;
      try {
        var res = await fetch('/api/user/api-configurations/generate-token', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || 'Failed to generate token.');
        tokenInp.value = data.token;
        tokenInp.dataset.tokenRegenerated = 'true';
        tokenNotice.classList.add('show');
      } catch (err) {
        msgEl.className = 'ac-msg text-danger';
        msgEl.textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (ipInp && ipInp.value.trim()) {
        addIpValue(ipInp.value);
      }
      msgEl.className = 'ac-msg text-info';
      msgEl.textContent = 'Saving API configuration...';
      saveBtn.disabled = true;

      try {
        var res = await fetch('/api/user/api-configurations', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            callbackUrl: document.getElementById('acCallbackUrl').value.trim(),
            whitelistedIps: ips,
            apiToken: tokenInp.dataset.tokenRegenerated === 'true' ? tokenInp.value.trim() : '',
          }),
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || 'Failed to save configuration.');
        msgEl.className = 'ac-msg text-success';
        msgEl.textContent = data.message || 'API configuration saved successfully!';
        tokenNotice.classList.remove('show');
        setTimeout(function () { location.reload(); }, 900);
      } catch (err) {
        msgEl.className = 'ac-msg text-danger';
        msgEl.textContent = err.message;
        saveBtn.disabled = false;
      }
    });
  })();
</script>
</body>
</html>`;

    const framedHtml = await addPanelChrome(html, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/extra/api-configurations',
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(framedHtml);
  }

  async function handleGenerateApiTokenEndpoint(request, response) {
    const token = generateFreshApiToken();
    sendJson(response, 200, { ok: true, token });
  }

  async function handleSaveUserApiConfigurations(request, response, user, input) {
    const callbackUrl = String(input.callbackUrl || '').trim();
    if (callbackUrl) {
      await assertSafePublicUrl(callbackUrl);
    }

    const whitelistedIps = normalizeAndValidateIps(input.whitelistedIps || []);

    const rawTokenInput = String(input.apiToken || '').trim();
    const isReplacingToken = Boolean(rawTokenInput && !rawTokenInput.includes('•'));
    if (isReplacingToken && !/^[A-Za-z0-9_-]{16,128}$/.test(rawTokenInput)) {
      throw httpError('Valid API Token (16-128 chars) is required.', 400);
    }

    const client = await db.connect();
    try {
      await client.query('BEGIN');

      let apiTokenPreview = '';
      if (isReplacingToken) {
        const tokenHash = hashApiToken(rawTokenInput);
        apiTokenPreview = maskApiToken(rawTokenInput);
        const dupCheck = await client.query(
          'SELECT id FROM users WHERE (api_token_hash = $1 OR api_token = $2) AND id <> $3 AND deleted_at IS NULL LIMIT 1',
          [tokenHash, rawTokenInput, user.id],
        );
        if (dupCheck.rowCount > 0) {
          throw httpError('Generated token collision; please click Generate API Token again.', 409);
        }

        await client.query(
          'UPDATE users SET callback_url = $1, api_token = NULL, api_token_hash = $2, api_token_preview = $3, updated_at = now() WHERE id = $4',
          [callbackUrl || null, tokenHash, apiTokenPreview, user.id],
        );
      } else {
        const upd = await client.query(
          'UPDATE users SET callback_url = $1, updated_at = now() WHERE id = $2 RETURNING api_token_preview',
          [callbackUrl || null, user.id],
        );
        apiTokenPreview = upd.rows?.[0]?.api_token_preview || '';
      }

      await client.query('DELETE FROM user_whitelisted_ips WHERE user_id = $1', [user.id]);
      for (const ip of whitelistedIps) {
        await client.query(
          "INSERT INTO user_whitelisted_ips (user_id, ip_address, status) VALUES ($1, $2, 'approved')",
          [user.id, ip],
        );
      }

      await client.query('COMMIT');
      sendJson(response, 200, {
        ok: true,
        callbackUrl: callbackUrl || '',
        whitelistedIps,
        apiTokenPreview,
        message: 'API configuration saved successfully!',
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    sendUserApiConfigurationsPage,
    handleGenerateApiTokenEndpoint,
    handleSaveUserApiConfigurations,
    generateFreshApiToken,
    normalizeAndValidateIps,
  };
};
