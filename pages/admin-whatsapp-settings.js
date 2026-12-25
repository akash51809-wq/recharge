'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const baileysWhatsappService = require('../lib/baileys-whatsapp-service');

module.exports = function createAdminWhatsappSettingsPage({ db }) {
  async function sendAdminWhatsappSettingsPage(admin, response) {
    if (db && typeof baileysWhatsappService.setDb === 'function') {
      baileysWhatsappService.setDb(db);
    }

    let status = baileysWhatsappService.getStatus();
    if (!status.isConnected && status.status === 'disconnected') {
      void baileysWhatsappService.connect().catch(() => {});
      status = baileysWhatsappService.getStatus();
    } else if (status.isConnected && !status.profilePicUrl) {
      await Promise.race([
        baileysWhatsappService.fetchProfilePicture().catch(() => null),
        new Promise((r) => setTimeout(r, 900)),
      ]);
      status = baileysWhatsappService.getStatus();
    }

    const svcRes = await db.query(
      "SELECT is_enabled FROM service_configurations WHERE service_name = 'whatsapp' LIMIT 1",
    ).catch(() => ({ rows: [] }));
    const isServiceEnabled = svcRes.rows[0] ? svcRes.rows[0].is_enabled !== false : true;

    const connectedTime = status.connectedAt
      ? new Date(status.connectedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
      : '-';

    const extraCss = `
      .wa-wrap { width: 100%; padding: 0; }
      .wa-grid {
        display: grid;
        grid-template-columns: 1.15fr 0.85fr;
        gap: 10px;
        align-items: start;
      }
      @media (max-width: 960px) {
        .wa-grid { grid-template-columns: 1fr; }
      }
      .wa-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 14px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .wa-card.wa-green-top { border-top-color: #10b981; }
      .wa-head {
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        padding: 7px 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .wa-title {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: 12px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        color: #0f2942;
        margin: 0;
      }
      .wa-title-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: linear-gradient(145deg, #34d399, #059669);
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
      }
      .wa-body { padding: 11px 13px; }
      .wa-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 10px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
      }
      .wa-badge.connected { background: #dcfce7; color: #047857; border: 1px solid #86efac; }
      .wa-badge.qr_ready { background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; }
      .wa-badge.connecting { background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; }
      .wa-badge.disconnected { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }

      .wa-stage {
        border-radius: 12px;
        background: linear-gradient(155deg, rgba(255,255,255,0.92), rgba(240,248,255,0.88));
        border: 1px solid #d8e5f3;
        padding: 14px 12px;
        text-align: center;
        box-shadow: inset 0 1px 2px rgba(255,255,255,0.95);
      }
      .wa-qr-frame {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 224px;
        height: 224px;
        border-radius: 14px;
        background: #ffffff;
        padding: 10px;
        border: 1.5px solid #bae6fd;
        box-shadow: 0 10px 24px -8px rgba(2, 132, 199, 0.25);
        margin: 6px auto 8px;
      }
      .wa-qr-frame img { width: 204px; height: 204px; object-fit: contain; }
      .wa-qr-steps {
        display: flex;
        justify-content: center;
        gap: 10px;
        flex-wrap: wrap;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-top: 6px;
      }
      .wa-qr-steps span {
        background: #e9f2fc;
        padding: 3px 9px;
        border-radius: 99px;
        color: #0f2942;
      }

      .wa-dp-shell {
        width: 104px;
        height: 104px;
        border-radius: 50%;
        padding: 4px;
        margin: 4px auto 10px;
        background: linear-gradient(145deg, #34d399, #059669);
        box-shadow: 0 10px 22px -6px rgba(5, 150, 105, 0.42);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        position: relative;
      }
      .wa-dp-img {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        object-fit: cover;
        background: #ecfdf5;
        border: 2.5px solid #ffffff;
      }
      .wa-dp-fallback {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        background: linear-gradient(145deg, #ecfdf5, #a7f3d0);
        border: 2.5px solid #ffffff;
        color: #047857;
        font-size: 30px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .wa-acc-name { font-size: 16px; font-weight: 800; color: #0f2942; margin: 0 0 2px; }
      .wa-acc-num {
        font-size: 13px;
        font-weight: 800;
        color: #059669;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        margin-bottom: 6px;
      }
      .wa-acc-meta {
        font-size: 11px;
        font-weight: 600;
        color: #51657a;
        margin-bottom: 10px;
      }
      .wa-info-strip {
        background: linear-gradient(145deg, #f0fdf4, #dcfce7);
        border: 1px solid #86efac;
        color: #065f46;
        border-radius: 9px;
        padding: 6px 10px;
        font-size: 11px;
        font-weight: 700;
        margin-bottom: 10px;
      }
      .wa-btn-row { display: flex; justify-content: center; gap: 7px; flex-wrap: wrap; }
      .wa-btn {
        height: 29px;
        padding: 0 13px;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 700;
        border: none;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .wa-btn-cyan {
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff;
        box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.35);
      }
      .wa-btn-emerald {
        background: linear-gradient(145deg, #34d399, #059669);
        color: #fff;
        box-shadow: 0 5px 12px -3px rgba(5, 150, 105, 0.35);
      }
      .wa-btn-rose {
        background: linear-gradient(145deg, #fb7185, #e11d48);
        color: #fff;
        box-shadow: 0 5px 12px -3px rgba(225, 29, 72, 0.35);
      }
      .wa-btn-ghost {
        background: #ffffff;
        border: 1px solid #d4e3f3;
        color: #0f2942;
      }
      .wa-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-bottom: 2px;
      }
      .wa-input, .wa-textarea {
        width: 100%;
        padding: 5px 9px;
        font-size: 11.5px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 8px;
        outline: none;
      }
      .wa-input { height: 29px; }
      .wa-textarea { min-height: 68px; resize: vertical; }
      .wa-input:focus, .wa-textarea:focus {
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.16);
      }
      .wa-toggle-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        background: rgba(244, 249, 255, 0.85);
        border: 1px solid #d8e5f3;
        border-radius: 10px;
        padding: 8px 10px;
        margin-bottom: 10px;
      }
      .wa-feedback {
        display: none;
        margin-top: 8px;
        padding: 6px 9px;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 700;
      }
      .wa-feedback.show { display: block; }
      .wa-feedback.ok { background: #dcfce7; color: #065f46; border: 1px solid #86efac; }
      .wa-feedback.err { background: #ffe4e6; color: #be123c; border: 1px solid #fda4af; }
    `;

    const initialBadgeMap = {
      connected: '<span class="wa-badge connected"><i class="fa fa-check-circle"></i> Connected &amp; Active</span>',
      qr_ready: '<span class="wa-badge qr_ready"><i class="fa fa-qrcode"></i> Scan QR Code</span>',
      connecting: '<span class="wa-badge connecting"><i class="fa fa-spinner fa-spin"></i> Generating QR...</span>',
      disconnected: '<span class="wa-badge disconnected"><i class="fa fa-plug"></i> Initializing WhatsApp...</span>',
    };

    const bodyHtml = `
      <div class="wa-wrap" id="whatsappSettingsRoot">
        <div class="wa-grid">
          <!-- Left Card: Baileys QR / Connected Account DP -->
          <section class="wa-card wa-green-top" aria-label="WhatsApp Gateway Link">
            <div class="wa-head">
              <h6 class="wa-title"><span class="wa-title-dot"></span> WhatsApp Plugin (Baileys Web)</h6>
              <div style="display:flex;align-items:center;gap:6px;">
                <span id="waStatusBadgeWrap">${initialBadgeMap[status.status] || initialBadgeMap.disconnected}</span>
                <button type="button" id="btnWaRefresh" class="wa-btn wa-btn-ghost" style="height:25px;padding:0 9px;font-size:10.5px;" title="Refresh Status">
                  <i class="fa fa-refresh"></i>
                </button>
              </div>
            </div>
            <div class="wa-body">
              <!-- QR Stage (Shown automatically when NOT connected) -->
              <div class="wa-stage" id="waQrSection" style="display:${status.isConnected ? 'none' : 'block'};">
                <div style="font-size:12.5px;font-weight:800;color:#0f2942;">
                  <i class="fa fa-whatsapp text-success mr-1"></i> Scan QR with WhatsApp to Activate System Messaging
                </div>
                <div class="wa-qr-frame">
                  <div id="waQrLoading" style="display:${status.qrCodeDataUrl ? 'none' : 'block'};">
                    <i class="fa fa-spinner fa-spin fa-2x" style="color:#0284c7;"></i>
                    <div style="font-size:11px;font-weight:700;color:#51657a;margin-top:6px;">Generating QR Code...</div>
                  </div>
                  <img id="waQrImg" src="${escapeHtml(status.qrCodeDataUrl || '')}" alt="WhatsApp QR Code" style="display:${status.qrCodeDataUrl ? 'block' : 'none'};">
                </div>
                <div class="wa-btn-row" style="margin-top:4px;">
                  <button type="button" id="btnWaRegenQr" class="wa-btn wa-btn-cyan">
                    <i class="fa fa-qrcode"></i> Refresh QR
                  </button>
                </div>
                <div class="wa-qr-steps">
                  <span>1. Open WhatsApp</span>
                  <span>2. Linked Devices</span>
                  <span>3. Point Camera at QR</span>
                </div>
                <div id="waLastErrBox" class="wa-feedback err${status.lastError ? ' show' : ''}" style="margin-top:8px;">
                  ${escapeHtml(status.lastError || '')}
                </div>
              </div>

              <!-- Connected DP Stage (Shown automatically after QR scan) -->
              <div class="wa-stage" id="waConnectedSection" style="display:${status.isConnected ? 'block' : 'none'};background:linear-gradient(155deg,#f3fdf7,#ffffff);">
                <div class="wa-dp-shell">
                  <img id="waDpImg" class="wa-dp-img" src="${escapeHtml(status.profilePicUrl || '')}" alt="WhatsApp Profile DP" style="display:${status.profilePicUrl ? 'block' : 'none'};">
                  <div id="waDpFallback" class="wa-dp-fallback" style="display:${status.profilePicUrl ? 'none' : 'flex'};">
                    <i class="fa fa-whatsapp"></i>
                  </div>
                </div>
                <h5 class="wa-acc-name" id="waAccName">${escapeHtml(status.connectedName || 'WhatsApp Linked')}</h5>
                <div class="wa-acc-num" id="waAccNum">${status.connectedNumber ? '+' + escapeHtml(status.connectedNumber) : '-'}</div>
                <div class="wa-acc-meta">Connected Since: <strong id="waAccTime">${escapeHtml(connectedTime)}</strong></div>
                <div class="wa-info-strip">
                  <i class="fa fa-check-circle mr-1"></i> Active System Gateway: All OTPs, alerts &amp; notifications send from this WhatsApp account.
                </div>
                <div class="wa-btn-row">
                  <button type="button" id="btnWaLogout" class="wa-btn wa-btn-rose">
                    <i class="fa fa-sign-out"></i> Disconnect &amp; Switch Number
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Right Card: Gateway Toggle & Quick Test Send -->
          <section class="wa-card" aria-label="WhatsApp Gateway Controls">
            <div class="wa-head">
              <h6 class="wa-title"><span class="wa-title-dot" style="background:linear-gradient(145deg,#38bdf8,#0284c7);"></span> Gateway Controls &amp; Test Message</h6>
            </div>
            <div class="wa-body">
              <div class="wa-toggle-bar">
                <div>
                  <div style="font-size:12px;font-weight:800;color:#0f2942;">System WhatsApp Delivery</div>
                  <div style="font-size:10.5px;font-weight:600;color:#51657a;">Use linked Baileys account for all portal messages</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <label style="margin:0;display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;color:#059669;cursor:pointer;">
                    <input type="checkbox" id="chkWaServiceEnabled" ${isServiceEnabled ? 'checked' : ''} style="width:15px;height:15px;accent-color:#059669;">
                    <span id="lblWaServiceState">${isServiceEnabled ? 'Active' : 'Paused'}</span>
                  </label>
                  <button type="button" id="btnSaveWaConfig" class="wa-btn wa-btn-cyan" style="height:26px;padding:0 10px;font-size:11px;">
                    Save
                  </button>
                </div>
              </div>

              <form id="waTestForm">
                <div style="margin-bottom:7px;">
                  <label class="wa-lbl" for="waTestMobile">Test Recipient Mobile (10-digit Indian No.)</label>
                  <input id="waTestMobile" type="text" inputmode="numeric" maxlength="12" class="wa-input" placeholder="e.g. 9876543210" required>
                </div>
                <div style="margin-bottom:9px;">
                  <label class="wa-lbl" for="waTestMessage">Test Message</label>
                  <textarea id="waTestMessage" class="wa-textarea" maxlength="500" required>Hello! Test message from Easy Recharge WhatsApp Gateway.</textarea>
                </div>
                <button type="submit" id="btnSendTestWa" class="wa-btn wa-btn-emerald">
                  <i class="fa fa-paper-plane"></i> Send Test WhatsApp
                </button>
              </form>
              <div id="waControlFeedback" class="wa-feedback"></div>
            </div>
          </section>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var badgeWrap = document.getElementById('waStatusBadgeWrap');
          var qrSec = document.getElementById('waQrSection');
          var connSec = document.getElementById('waConnectedSection');
          var qrImg = document.getElementById('waQrImg');
          var qrLoad = document.getElementById('waQrLoading');
          var errBox = document.getElementById('waLastErrBox');
          var dpImg = document.getElementById('waDpImg');
          var dpFallback = document.getElementById('waDpFallback');
          var accName = document.getElementById('waAccName');
          var accNum = document.getElementById('waAccNum');
          var accTime = document.getElementById('waAccTime');
          var autoTriggeredConnect = false;

          function renderBadge(st) {
            if (!badgeWrap) return;
            if (st === 'connected') {
              badgeWrap.innerHTML = '<span class="wa-badge connected"><i class="fa fa-check-circle"></i> Connected &amp; Active</span>';
            } else if (st === 'qr_ready') {
              badgeWrap.innerHTML = '<span class="wa-badge qr_ready"><i class="fa fa-qrcode"></i> Scan QR Code</span>';
            } else if (st === 'connecting') {
              badgeWrap.innerHTML = '<span class="wa-badge connecting"><i class="fa fa-spinner fa-spin"></i> Generating QR...</span>';
            } else {
              badgeWrap.innerHTML = '<span class="wa-badge disconnected"><i class="fa fa-plug"></i> Initializing QR...</span>';
            }
          }

          function applyStatus(data) {
            if (!data) return;
            renderBadge(data.status);

            if (data.isConnected) {
              if (qrSec) qrSec.style.display = 'none';
              if (connSec) connSec.style.display = 'block';
              if (accName) accName.textContent = data.connectedName || 'WhatsApp Linked';
              if (accNum) accNum.textContent = data.connectedNumber ? ('+' + data.connectedNumber) : '-';
              if (accTime) {
                accTime.textContent = data.connectedAt
                  ? new Date(data.connectedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                  : '-';
              }
              if (data.profilePicUrl && dpImg && dpFallback) {
                dpImg.src = data.profilePicUrl;
                dpImg.style.display = 'block';
                dpFallback.style.display = 'none';
              } else if (dpImg && dpFallback) {
                dpImg.style.display = 'none';
                dpFallback.style.display = 'flex';
              }
            } else {
              if (connSec) connSec.style.display = 'none';
              if (qrSec) qrSec.style.display = 'block';
              if (data.qrCodeDataUrl && qrImg && qrLoad) {
                qrImg.src = data.qrCodeDataUrl;
                qrImg.style.display = 'block';
                qrLoad.style.display = 'none';
              } else if (qrImg && qrLoad) {
                qrImg.style.display = 'none';
                qrLoad.style.display = 'block';
              }
              if (errBox) {
                if (data.lastError) {
                  errBox.textContent = data.lastError;
                  errBox.className = 'wa-feedback err show';
                } else {
                  errBox.textContent = '';
                  errBox.className = 'wa-feedback err';
                }
              }
              if (data.status === 'disconnected' && !autoTriggeredConnect) {
                autoTriggeredConnect = true;
                triggerConnect();
              }
            }
          }

          async function fetchStatus() {
            try {
              var res = await fetch('/api/admin/baileys/status', { credentials: 'same-origin', cache: 'no-store' });
              if (res.ok) applyStatus(await res.json());
            } catch (_) {}
          }

          async function triggerConnect() {
            try {
              var res = await fetch('/api/admin/baileys/connect', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              });
              if (res.ok) applyStatus(await res.json());
            } catch (_) {}
          }

          if (dpImg) {
            dpImg.addEventListener('error', function () {
              dpImg.style.display = 'none';
              if (dpFallback) dpFallback.style.display = 'flex';
            });
          }

          var btnRegen = document.getElementById('btnWaRegenQr');
          if (btnRegen) btnRegen.addEventListener('click', triggerConnect);

          var btnRefresh = document.getElementById('btnWaRefresh');
          if (btnRefresh) btnRefresh.addEventListener('click', fetchStatus);

          var btnLogout = document.getElementById('btnWaLogout');
          if (btnLogout) {
            btnLogout.addEventListener('click', async function () {
              btnLogout.disabled = true;
              try {
                await fetch('/api/admin/baileys/logout', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                });
                autoTriggeredConnect = false;
                await triggerConnect();
              } finally {
                btnLogout.disabled = false;
              }
            });
          }

          var chkEnabled = document.getElementById('chkWaServiceEnabled');
          var lblState = document.getElementById('lblWaServiceState');
          if (chkEnabled && lblState) {
            chkEnabled.addEventListener('change', function () {
              lblState.textContent = chkEnabled.checked ? 'Active' : 'Paused';
            });
          }

          var ctrlFeedback = document.getElementById('waControlFeedback');
          function showCtrlMsg(ok, msg) {
            if (!ctrlFeedback) return;
            ctrlFeedback.textContent = msg;
            ctrlFeedback.className = 'wa-feedback show ' + (ok ? 'ok' : 'err');
          }

          var btnSaveCfg = document.getElementById('btnSaveWaConfig');
          if (btnSaveCfg && chkEnabled) {
            btnSaveCfg.addEventListener('click', async function () {
              btnSaveCfg.disabled = true;
              try {
                var res = await fetch('/api/admin/settings/services/whatsapp', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ isEnabled: chkEnabled.checked }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Save failed');
                showCtrlMsg(true, data.message || 'WhatsApp gateway setting saved.');
              } catch (e) {
                showCtrlMsg(false, e.message);
              } finally {
                btnSaveCfg.disabled = false;
              }
            });
          }

          var testForm = document.getElementById('waTestForm');
          var btnSendTest = document.getElementById('btnSendTestWa');
          if (testForm) {
            testForm.addEventListener('submit', async function (e) {
              e.preventDefault();
              if (btnSendTest) btnSendTest.disabled = true;
              try {
                var res = await fetch('/api/admin/settings/services/whatsapp/test', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    toNumber: document.getElementById('waTestMobile').value,
                    message: document.getElementById('waTestMessage').value,
                  }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to send test WhatsApp.');
                showCtrlMsg(true, data.message || 'Test message sent via Baileys!');
              } catch (err) {
                showCtrlMsg(false, err.message);
              } finally {
                if (btnSendTest) btnSendTest.disabled = false;
              }
            });
          }

          fetchStatus();
          setInterval(fetchStatus, 2500);
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'WhatsApp Settings - Admin Panel',
      activePath: '/admin/settings/whatsapp',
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

  return { sendAdminWhatsappSettingsPage };
};
