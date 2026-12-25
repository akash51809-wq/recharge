'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const SERVICE_TYPES = [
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

module.exports = function createAdminCreateOperatorPage() {
  async function sendAdminCreateOperatorPage(admin, response) {
    const extraCss = `
      .op-wrap { width: 100%; padding: 0; }
      .op-alert {
        display: none;
        padding: 7px 11px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 700;
        margin-bottom: 8px;
      }
      .op-alert.show { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .op-alert.err { background: #ffe4e6; border: 1px solid #fda4af; color: #be123c; }
      .op-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #065f46; }
      .op-grid-2 {
        display: grid;
        grid-template-columns: 1.08fr 0.92fr;
        gap: 10px;
        margin-bottom: 10px;
        align-items: stretch;
      }
      @media (max-width: 960px) {
        .op-grid-2 { grid-template-columns: 1fr; }
      }
      .op-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 14px;
        box-shadow: var(--card-shadow);
        padding: 9px 12px 11px;
        display: flex;
        flex-direction: column;
      }
      .op-sec-title {
        font-size: 12px;
        font-weight: 800;
        color: #0284c7;
        text-transform: uppercase;
        letter-spacing: 0.35px;
        margin: 0 0 8px;
        padding-bottom: 5px;
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .op-sec-title::before {
        content: "";
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        box-shadow: 0 0 0 2.5px rgba(14, 165, 233, 0.16);
      }
      .op-stack { display: flex; flex-direction: column; gap: 7px; flex: 1; }
      .op-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .op-row-code { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 8px; }
      .op-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-bottom: 2px;
      }
      .op-lbl .req { color: #e11d48; margin-left: 1px; }
      .op-input, .op-select {
        width: 100%;
        height: 29px;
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
      .op-input:focus, .op-select:focus {
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.18);
      }
      .op-switches-row {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 7px;
        padding: 6px 8px;
        border-radius: 9px;
        background: rgba(244, 249, 255, 0.85);
        border: 1px solid #d8e5f3;
      }
      .op-switch-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 11px;
        font-weight: 700;
        color: #0f2942;
        margin: 0;
        cursor: pointer;
      }
      .op-toggle-chk {
        width: 34px;
        height: 18px;
        appearance: none;
        background: #cbd5e1;
        border-radius: 99px;
        position: relative;
        cursor: pointer;
        transition: background 0.18s;
        flex-shrink: 0;
      }
      .op-toggle-chk::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 3px rgba(15, 41, 66, 0.25);
        transition: transform 0.18s;
      }
      .op-toggle-chk:checked { background: linear-gradient(145deg, #34d399, #059669); }
      .op-toggle-chk:checked::after { transform: translateX(16px); }
      .op-logo-box {
        display: flex;
        align-items: center;
        gap: 9px;
        background: rgba(244, 249, 255, 0.85);
        border: 1px dashed #b9d3ee;
        border-radius: 9px;
        padding: 6px 9px;
      }
      .op-logo-thumb {
        width: 44px;
        height: 44px;
        border-radius: 10px;
        background: #e2edf8;
        color: #51657a;
        font-size: 9.5px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        text-align: center;
        overflow: hidden;
        flex-shrink: 0;
        border: 1.5px solid #ffffff;
        box-shadow: 0 3px 8px rgba(24, 58, 102, 0.12);
      }
      .op-logo-thumb img { width: 100%; height: 100%; object-fit: contain; background: #fff; }
      .op-browse-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 7px;
        background: linear-gradient(145deg, #ffffff, #e9f2fc);
        border: 1px solid #cbdcf0;
        color: #0f2942;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        margin: 0;
      }
      .op-browse-btn:hover { background: #e0f2fe; color: #0284c7; }
      .op-footer-bar {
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
      .op-btn-save {
        height: 30px;
        padding: 0 20px;
        border: 1px solid rgba(5, 150, 105, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #34d399 0%, #059669 100%);
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 14px -3px rgba(5, 150, 105, 0.4), inset 0 1px 1px rgba(255, 255, 255, 0.55);
      }
      .op-btn-save:hover:not(:disabled) { transform: translateY(-1px); }
      .op-btn-save:disabled { opacity: 0.6; cursor: not-allowed; }
      .op-btn-reset {
        height: 30px;
        padding: 0 16px;
        border: 1px solid rgba(225, 29, 72, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #fb7185 0%, #e11d48 100%);
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 14px -3px rgba(225, 29, 72, 0.35), inset 0 1px 1px rgba(255, 255, 255, 0.5);
      }
      .op-btn-reset:hover { transform: translateY(-1px); }
    `;

    const bodyHtml = `
      <div class="op-wrap">
        <div id="operator-message" class="op-alert" role="status" aria-live="polite"></div>

        <form id="operator-form" autocomplete="off">
          <div class="op-grid-2">
            <!-- Left: Operator's Details & Logo -->
            <section class="op-card" aria-label="Operator Details">
              <h6 class="op-sec-title">Operator's Details</h6>
              <div class="op-stack">
                <div>
                  <label class="op-lbl" for="operator-name">Operator Name <span class="req">*</span></label>
                  <input id="operator-name" name="operatorName" class="op-input" maxlength="100" required placeholder="Operator Name">
                </div>
                <div class="op-row-code">
                  <div>
                    <label class="op-lbl" for="service-type">Service Type <span class="req">*</span></label>
                    <select id="service-type" name="serviceType" class="op-select" required>
                      <option value="">Select Service</option>
                      ${SERVICE_TYPES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="op-lbl" for="operator-code">Operator Code <span class="req">*</span></label>
                    <input id="operator-code" name="operatorCode" class="op-input text-uppercase" maxlength="40" required placeholder="e.g. AT">
                  </div>
                </div>

                <div class="op-switches-row">
                  <label class="op-switch-item" for="chkROffer">
                    <span>Check R-Offer</span>
                    <input id="chkROffer" name="checkROffer" type="checkbox" class="op-toggle-chk">
                  </label>
                  <label class="op-switch-item" for="chkHeavyRefresh">
                    <span>Heavy Refresh</span>
                    <input id="chkHeavyRefresh" name="heavyRefresh" type="checkbox" class="op-toggle-chk">
                  </label>
                  <label class="op-switch-item" for="chkEditAmount">
                    <span>Edit Amount</span>
                    <input id="chkEditAmount" name="editAmount" type="checkbox" class="op-toggle-chk">
                  </label>
                </div>

                <div>
                  <label class="op-lbl" for="operator-logo">Operator Logo</label>
                  <div class="op-logo-box">
                    <div class="op-logo-thumb" id="logo-preview-box">
                      <span id="logo-empty-txt">No Logo</span>
                      <img id="logo-preview-img" src="" alt="Operator Logo Preview" style="display:none;">
                    </div>
                    <div style="flex:1;min-width:0;">
                      <div id="logo-file-name" style="font-size:10.5px;font-weight:700;color:#475569;margin-bottom:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Upload PNG / JPG / WEBP / SVG (max 2 MB)</div>
                      <label class="op-browse-btn">
                        <i class="fa fa-upload"></i> Browse Logo
                        <input type="file" id="operator-logo" name="operatorLogo" class="d-none" accept="image/png,image/jpeg,image/webp,image/svg+xml">
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- Right: Operator Amount Validations -->
            <section class="op-card" aria-label="Operator Amount Validations">
              <h6 class="op-sec-title">Operator Amount Validations</h6>
              <div class="op-stack">
                <div class="op-row-2">
                  <div>
                    <label class="op-lbl" for="minimum-amount">Minimum Amount <span class="req">*</span></label>
                    <input id="minimum-amount" name="minimumAmount" type="number" class="op-input" min="0" max="100000000" step="0.01" required placeholder="Minimum Amount">
                  </div>
                  <div>
                    <label class="op-lbl" for="maximum-amount">Maximum Amount <span class="req">*</span></label>
                    <input id="maximum-amount" name="maximumAmount" type="number" class="op-input" min="0.01" max="100000000" step="0.01" required placeholder="Maximum Amount">
                  </div>
                </div>
                <div class="op-row-code">
                  <div>
                    <label class="op-lbl" for="stop-amounts">Stop Amounts</label>
                    <input id="stop-amounts" name="stopAmounts" class="op-input" placeholder="Comma separated, e.g. 101, 501">
                  </div>
                  <div>
                    <label class="op-lbl" for="operator-number-length">Operator Number Length</label>
                    <input id="operator-number-length" name="operatorNumberLength" type="number" class="op-input" min="1" max="30" placeholder="Operator Number Length">
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div class="op-footer-bar">
            <a href="/admin/operator/list" style="font-size:11.5px;font-weight:700;color:#0284c7;text-decoration:none;">
              <i class="fa fa-list mr-1"></i> View Operator List
            </a>
            <div style="display:flex;gap:7px;">
              <button id="save-operator" type="submit" class="op-btn-save"><i class="fa fa-check mr-1"></i> Save</button>
              <button id="reset-operator" type="reset" class="op-btn-reset"><i class="fa fa-refresh mr-1"></i> Reset</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var form = document.getElementById('operator-form');
          var msgBox = document.getElementById('operator-message');
          var logoInput = document.getElementById('operator-logo');
          var previewImg = document.getElementById('logo-preview-img');
          var emptyTxt = document.getElementById('logo-empty-txt');
          var fileLabel = document.getElementById('logo-file-name');
          var uploadedLogoB64 = null;
          var uploadedLogoMime = null;

          function clearLogo() {
            uploadedLogoB64 = null;
            uploadedLogoMime = null;
            if (previewImg) { previewImg.src = ''; previewImg.style.display = 'none'; }
            if (emptyTxt) emptyTxt.style.display = 'inline';
            if (fileLabel) fileLabel.textContent = 'Upload PNG / JPG / WEBP / SVG (max 2 MB)';
          }

          if (logoInput) {
            logoInput.addEventListener('change', function () {
              var file = logoInput.files && logoInput.files[0];
              if (!file) { clearLogo(); return; }
              if (file.size > 2 * 1024 * 1024) {
                window.alert('Operator logo must be under 2 MB.');
                logoInput.value = '';
                clearLogo();
                return;
              }
              uploadedLogoMime = file.type || 'image/png';
              if (fileLabel) fileLabel.textContent = file.name;
              var reader = new FileReader();
              reader.onload = function () {
                uploadedLogoB64 = String(reader.result).split(',')[1];
                if (previewImg) { previewImg.src = reader.result; previewImg.style.display = 'block'; }
                if (emptyTxt) emptyTxt.style.display = 'none';
              };
              reader.readAsDataURL(file);
            });
          }

          if (form) {
            form.addEventListener('reset', function () {
              setTimeout(function () {
                clearLogo();
                if (msgBox) { msgBox.className = 'op-alert'; msgBox.innerHTML = ''; }
              }, 0);
            });

            form.addEventListener('submit', async function (event) {
              event.preventDefault();
              var saveBtn = document.getElementById('save-operator');
              if (saveBtn) saveBtn.disabled = true;
              try {
                var payload = {
                  operatorName: form.operatorName.value,
                  serviceType: form.serviceType.value,
                  operatorCode: form.operatorCode.value,
                  minimumAmount: form.minimumAmount.value,
                  maximumAmount: form.maximumAmount.value,
                  stopAmounts: form.stopAmounts.value,
                  operatorNumberLength: form.operatorNumberLength.value,
                  checkROffer: Boolean(form.checkROffer && form.checkROffer.checked),
                  heavyRefresh: Boolean(form.heavyRefresh && form.heavyRefresh.checked),
                  editAmount: Boolean(form.editAmount && form.editAmount.checked),
                  parameters: [],
                  logoData: uploadedLogoB64,
                  logoMime: uploadedLogoMime,
                };

                var response = await fetch('/api/admin/operators', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                var result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Failed to save operator.');

                var esc = function (v) { return String(v || '').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
                msgBox.className = 'op-alert ok show';
                msgBox.innerHTML = '<span><i class="fa fa-check-circle mr-1"></i> Operator created: <strong>' + esc(result.operatorName) + ' (' + esc(result.operatorCode) + ')</strong></span><a href="/admin/operator/list" style="color:#0284c7;text-decoration:underline;">View in Operator List &rarr;</a>';
                form.reset();
                clearLogo();
              } catch (error) {
                msgBox.className = 'op-alert err show';
                msgBox.textContent = error.message;
              } finally {
                if (saveBtn) saveBtn.disabled = false;
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Add Operator - Admin Panel',
      activePath: '/admin/operator/add',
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

  return { sendAdminCreateOperatorPage };
};
