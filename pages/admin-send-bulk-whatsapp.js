'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const baileysWhatsappService = require('../lib/baileys-whatsapp-service');

/**
 * Admin Send Bulk WhatsApp Page (`/admin/extra/send-bulk-whatsapp`).
 * Compact 3D Frosted Ice-Blue UI with:
 *   - Live Baileys WhatsApp connection badge
 *   - User status filter (All / Active / Inactive) + single/multiple user selector
 *   - Message box with Emoji Picker, WhatsApp formatting (*Bold*, _Italic_, ~Strike~, ```Mono```),
 *     Media attachment (Image/PDF via Baileys), and Live Bubble Preview
 *   - Click-to-insert Keywords ([NAME] = Firm Name, [PERSON_NAME], [USERNAME], [MOBILE], [WHATSAPP], [BALANCE], [USER_TYPE], [DATE])
 *   - Dispatches via Baileys respecting priority: WhatsApp Group -> WhatsApp Number -> Registered Mobile
 */
module.exports = function createAdminSendBulkWhatsappPage({ db, decryptMobile }) {
  async function sendAdminSendBulkWhatsappPage(admin, response) {
    const waStatus = baileysWhatsappService.getStatus();

    const res = await db.query(
      `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
              u.phone_ciphertext, COALESCE(u.whatsapp_number, '') AS whatsapp_number,
              COALESCE(u.whatsapp_group_name, '') AS whatsapp_group_name,
              u.status, COALESCE(u.user_type, 'API') AS user_type,
              COALESCE(w.balance_minor, 0)::text AS balance_minor
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
       WHERE u.role = 'user' AND u.deleted_at IS NULL
       ORDER BY COALESCE(NULLIF(u.business_name, ''), u.name, u.username) ASC
       LIMIT 2000`,
    ).catch(() => ({ rows: [] }));

    const users = (res.rows || []).map((u) => {
      let mobile = '';
      if (u.phone_ciphertext && typeof decryptMobile === 'function') {
        try { mobile = String(decryptMobile(u.phone_ciphertext) || '').trim(); } catch (_) {}
      }
      const waNum = String(u.whatsapp_number || '').replace(/\D/g, '');
      const waGroup = String(u.whatsapp_group_name || '').trim();
      const firm = String(u.business_name || u.name || u.username || 'User').trim();

      let routeLabel = 'No Target';
      if (waGroup) routeLabel = `Group: ${waGroup}`;
      else if (waNum.length >= 10) routeLabel = `WA: ${waNum}`;
      else if (mobile.length >= 10) routeLabel = `Mob: ${mobile}`;

      return {
        id: u.id,
        username: u.username || '',
        name: u.name || u.username || 'User',
        firmName: firm,
        userType: u.user_type || 'API',
        status: String(u.status || 'active').toLowerCase() === 'active' ? 'active' : 'inactive',
        mobile,
        waNum,
        waGroup,
        routeLabel,
        balance: (Number(BigInt(u.balance_minor || 0)) / 100).toFixed(2),
        hasTarget: Boolean(waGroup || waNum.length >= 10 || mobile.length >= 10),
      };
    });

    const safeUsersJson = JSON.stringify(users).replace(/</g, '\\u003c');

    const keywordsList = [
      { token: '[NAME]', desc: 'Firm Name' },
      { token: '[PERSON_NAME]', desc: 'Contact Person' },
      { token: '[USERNAME]', desc: 'User ID (Mobile)' },
      { token: '[MOBILE]', desc: 'Mobile No' },
      { token: '[WHATSAPP]', desc: 'WhatsApp No' },
      { token: '[BALANCE]', desc: 'Wallet Balance' },
      { token: '[USER_TYPE]', desc: 'User Type' },
      { token: '[DATE]', desc: 'Today Date' },
    ];

    const emojiTray = [
      '😀', '😊', '🙏', '👋', '👍', '🤝', '🎉', '🔥',
      '✅', '⚠️', '❌', '📢', '🔔', '💰', '💳', '🏦',
      '📱', '⚡', '🚀', '📈', '🕒', '📌', '❤️', '✨',
    ];

    const extraCss = `
      .sbw-grid {
        display: grid;
        grid-template-columns: minmax(300px, 0.95fr) minmax(420px, 1.45fr);
        gap: 10px;
        align-items: start;
      }
      @media (max-width: 1024px) {
        .sbw-grid { grid-template-columns: 1fr; }
      }
      .sbw-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #16a34a;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .sbw-card-head {
        padding: 8px 13px;
        background: linear-gradient(135deg, #16a34a, #15803d);
        color: #fff; font-size: 12.5px; font-weight: 800;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
      }
      .sbw-card-body { padding: 10px 12px; }
      .sbw-lbl {
        display: block; font-size: 11px; font-weight: 800; color: #1e3a5f; margin-bottom: 4px; text-transform: uppercase;
      }
      .sbw-input {
        width: 100%; height: 32px; padding: 4px 10px; font-size: 12px; font-weight: 600;
        color: #0f2942; background: #fff; border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
      }
      .sbw-input:focus { border-color: #16a34a; box-shadow: 0 0 0 2.5px rgba(22,163,74,0.16); }

      .sbw-pill-group { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
      .sbw-pill-btn {
        border: 1px solid #cbd9e8; background: #f8fbff; color: #334155;
        padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .sbw-pill-btn.active {
        background: linear-gradient(135deg, #16a34a, #15803d); border-color: #16a34a; color: #fff;
      }

      .sbw-user-list {
        border: 1px solid #cbd9e8; border-radius: 9px; background: #f8fbff;
        max-height: 295px; overflow-y: auto; padding: 5px;
      }
      .sbw-user-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 5px 8px; border-radius: 7px; font-size: 11.5px; cursor: pointer;
        border-bottom: 1px solid #eef4fa;
      }
      .sbw-user-item:hover { background: #dcfce7; }
      .sbw-user-item label {
        display: flex; align-items: center; gap: 7px; margin: 0; cursor: pointer; flex: 1; min-width: 0;
      }
      .sbw-chips {
        display: flex; flex-wrap: wrap; gap: 4px; max-height: 68px; overflow-y: auto; margin-top: 6px;
      }
      .sbw-chip {
        display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px;
        background: #dcfce7; color: #166534; border-radius: 999px; font-size: 10.5px; font-weight: 700;
      }
      .sbw-chip button {
        border: none; background: none; padding: 0; font-size: 12px; color: #14532d; cursor: pointer; font-weight: 900;
      }

      .sbw-toolbar {
        display: flex; flex-wrap: wrap; align-items: center; gap: 5px;
        padding: 6px 8px; background: #f1f8f4; border: 1px solid #cbd9e8; border-bottom: none;
        border-radius: 9px 9px 0 0; position: relative;
      }
      .sbw-tb-btn {
        height: 26px; padding: 0 8px; border: 1px solid #cbd5e1;
        background: #fff; color: #1e293b; border-radius: 5px; font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .sbw-tb-btn:hover { background: #dcfce7; border-color: #22c55e; color: #166534; }
      .sbw-emoji-popover {
        display: none; position: absolute; left: 8px; top: 38px; z-index: 50;
        background: #fff; border: 1px solid #cbd9e8; border-radius: 10px;
        padding: 7px; box-shadow: 0 10px 24px rgba(15,41,66,0.16);
        width: 265px; grid-template-columns: repeat(8, 1fr); gap: 4px;
      }
      .sbw-emoji-popover.open { display: grid; }
      .sbw-emoji-btn {
        border: none; background: #f8fafc; border-radius: 6px; padding: 4px; font-size: 16px; cursor: pointer;
      }
      .sbw-emoji-btn:hover { background: #dcfce7; transform: scale(1.1); }

      .sbw-textarea {
        width: 100%; min-height: 155px; padding: 9px 11px; font-size: 13px; line-height: 1.5;
        color: #0f172a; background: #fff; border: 1px solid #cbd9e8; border-radius: 0 0 9px 9px; outline: none;
      }
      .sbw-textarea:focus { border-color: #16a34a; box-shadow: 0 0 0 2.5px rgba(22,163,74,0.14); }

      .sbw-preview-box {
        margin-top: 7px; padding: 8px 11px; border-radius: 9px;
        background: #e5ddd5; border: 1px solid #d1d5db;
      }
      .sbw-bubble {
        display: inline-block; max-width: 100%; background: #d9fdd3; color: #111b21;
        padding: 7px 11px; border-radius: 8px; font-size: 12px; line-height: 1.45;
        box-shadow: 0 1px 2px rgba(0,0,0,0.12); white-space: pre-wrap; word-break: break-word;
      }

      .sbw-kw-wrap {
        display: flex; flex-wrap: wrap; gap: 5px; padding: 7px 9px;
        background: #f8fbff; border: 1px solid #dbe7f4; border-radius: 9px; margin-top: 8px;
      }
      .sbw-kw-chip {
        display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px;
        background: #e0f2fe; border: 1px solid #bae6fd; border-radius: 6px;
        font-size: 11px; font-weight: 700; color: #0369a1; cursor: pointer;
      }
      .sbw-kw-chip code { color: #0c4a6e; font-weight: 800; }
      .sbw-kw-chip:hover { background: #16a34a; color: #fff; border-color: #16a34a; }
      .sbw-kw-chip:hover code { color: #fff; }

      .sbw-alert {
        display: none; padding: 8px 12px; border-radius: 9px; font-size: 12px; font-weight: 700; margin-bottom: 8px;
      }
      .sbw-alert.show { display: block; }
      .sbw-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .sbw-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .sbw-status-bar {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        padding: 6px 12px; margin-bottom: 8px; border-radius: 10px;
        background: var(--card-surface); border: 1px solid rgba(255,255,255,0.95); box-shadow: var(--card-shadow);
        font-size: 12px; font-weight: 700;
      }
      .sbw-footer {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        margin-top: 9px; padding-top: 8px; border-top: 1px dashed #dbe7f4;
      }
      .sbw-btn-send {
        border: none; border-radius: 9px; padding: 8px 20px;
        background: linear-gradient(135deg, #16a34a, #15803d); color: #fff;
        font-size: 12.5px; font-weight: 800; cursor: pointer;
        box-shadow: 0 5px 12px -4px rgba(22,163,74,0.45);
      }
      .sbw-btn-send:disabled { opacity: 0.6; cursor: not-allowed; }
    `;

    const bodyHtml = `
      <div class="sbw-status-bar">
        <div>
          <i class="fa fa-whatsapp text-success mr-1"></i>
          Baileys WhatsApp Engine:
          ${waStatus.isConnected
            ? `<span class="badge badge-success px-2 py-1 ml-1">Connected (+${escapeHtml(waStatus.connectedNumber || '')} · ${escapeHtml(waStatus.connectedName || 'Active')})</span>`
            : `<span class="badge badge-danger px-2 py-1 ml-1">Disconnected</span> <a href="/admin/settings/whatsapp" class="ml-2 text-primary small">Scan QR Code &rarr;</a>`}
        </div>
        <span class="small text-muted">Priority Routing: WhatsApp Group &rarr; WhatsApp No &rarr; Registered Mobile</span>
      </div>

      <div id="sbwAlert" class="sbw-alert" role="status" aria-live="polite"></div>

      <div class="sbw-grid">
        <!-- Left Card: Choose Users + Active/Inactive Filter -->
        <section class="sbw-card" aria-label="Choose WhatsApp Recipients">
          <div class="sbw-card-head">
            <span><i class="fa fa-users mr-1"></i> Choose Users</span>
            <span class="badge badge-light text-success font-weight-bold" id="sbwTargetBadge">0 Selected</span>
          </div>
          <div class="sbw-card-body">
            <span class="sbw-lbl">Filter by User Status</span>
            <div class="sbw-pill-group">
              <button type="button" class="sbw-pill-btn active" data-wa-status-filter="all">All (Active &amp; Inactive)</button>
              <button type="button" class="sbw-pill-btn" data-wa-status-filter="active">Active Only</button>
              <button type="button" class="sbw-pill-btn" data-wa-status-filter="inactive">Inactive Only</button>
            </div>

            <div class="d-flex align-items-center justify-content-between mb-2" style="gap:6px;">
              <input type="text" id="sbwUserSearch" class="sbw-input" style="height:30px;" placeholder="Search firm, name, mobile, WA or group...">
              <button type="button" id="btnSbwSelectAll" class="btn btn-xs btn-outline-success font-weight-bold text-nowrap">Select All</button>
              <button type="button" id="btnSbwClearAll" class="btn btn-xs btn-outline-secondary font-weight-bold text-nowrap">Clear</button>
            </div>

            <div class="sbw-user-list" id="sbwUserList"></div>
            <div class="sbw-chips" id="sbwSelectedChips"></div>
          </div>
        </section>

        <!-- Right Card: Message Composer, Emoji Picker, Formatting, Media & Keywords -->
        <section class="sbw-card" aria-label="Compose Bulk WhatsApp">
          <div class="sbw-card-head">
            <span><i class="fa fa-whatsapp mr-1"></i> Compose WhatsApp Message</span>
            <a href="/admin/extra/message-logs" style="color:#dcfce7;font-size:11px;text-decoration:underline;">View Message Logs</a>
          </div>
          <div class="sbw-card-body">
            <div class="d-flex align-items-center justify-content-between mb-1">
              <label class="sbw-lbl mb-0" for="sbwMessage">Type Message *</label>
              <div class="d-flex align-items-center" style="gap:8px;">
                <label class="small font-weight-bold mb-0 text-success" style="cursor:pointer;">
                  <i class="fa fa-image"></i> Attach Image / PDF
                  <input type="file" id="sbwMediaInput" accept="image/png,image/jpeg,image/webp,.pdf" style="display:none;">
                </label>
                <span id="sbwMediaName" class="small text-muted"></span>
              </div>
            </div>

            <div class="sbw-toolbar">
              <button type="button" class="sbw-tb-btn" id="btnSbwEmojiToggle" title="Insert Emoji">😀 Emoji</button>
              <button type="button" class="sbw-tb-btn" data-wa-wrap="*" title="Bold (*text*)"><b>*Bold*</b></button>
              <button type="button" class="sbw-tb-btn" data-wa-wrap="_" title="Italic (_text_)"><i>_Italic_</i></button>
              <button type="button" class="sbw-tb-btn" data-wa-wrap="~" title="Strikethrough (~text~)"><s>~Strike~</s></button>
              <button type="button" class="sbw-tb-btn" data-wa-wrap="\`\`\`" title="Monospace"><code>Mono</code></button>

              <div class="sbw-emoji-popover" id="sbwEmojiPopover">
                ${emojiTray.map((em) => `<button type="button" class="sbw-emoji-btn" data-emoji="${em}">${em}</button>`).join('')}
              </div>
            </div>

            <textarea id="sbwMessage" class="sbw-textarea" placeholder="Type WhatsApp message here... Use emojis, WhatsApp formatting (*bold*, _italic_), and keywords below."></textarea>

            <div class="sbw-preview-box">
              <div class="small font-weight-bold text-muted mb-1">Live WhatsApp Preview</div>
              <div class="sbw-bubble" id="sbwPreviewBubble">Your formatted WhatsApp message preview will appear here...</div>
            </div>

            <div class="sbw-kw-wrap">
              <span class="small font-weight-bold text-dark mr-1 align-self-center">Keywords:</span>
              ${keywordsList.map((kw) => `
                <button type="button" class="sbw-kw-chip" data-wa-keyword="${escapeHtml(kw.token)}" title="Insert ${escapeHtml(kw.token)}">
                  <code>${escapeHtml(kw.token)}</code> = ${escapeHtml(kw.desc)}
                </button>
              `).join('')}
            </div>

            <div class="sbw-footer">
              <span class="small text-muted font-weight-bold" id="sbwMsgStats">0 characters | 0 words</span>
              <button type="button" id="btnSendBulkWhatsapp" class="sbw-btn-send">
                <i class="fa fa-paper-plane mr-1"></i> Send Bulk WhatsApp
              </button>
            </div>
          </div>
        </section>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var ALL_USERS = ${safeUsersJson};
          var statusFilter = 'all';
          var selectedIds = new Set();
          var attachedMedia = null;

          var alertEl = document.getElementById('sbwAlert');
          var userListEl = document.getElementById('sbwUserList');
          var chipsEl = document.getElementById('sbwSelectedChips');
          var badgeEl = document.getElementById('sbwTargetBadge');
          var searchInp = document.getElementById('sbwUserSearch');
          var msgArea = document.getElementById('sbwMessage');
          var previewEl = document.getElementById('sbwPreviewBubble');
          var statsEl = document.getElementById('sbwMsgStats');
          var emojiPopover = document.getElementById('sbwEmojiPopover');
          var emojiToggle = document.getElementById('btnSbwEmojiToggle');
          var sendBtn = document.getElementById('btnSendBulkWhatsapp');

          function esc(v) {
            return String(v == null ? '' : v)
              .replace(/&/g, '&amp;').replace(/</g, '&lt;')
              .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          }

          function showAlert(ok, msg) {
            if (!alertEl) return;
            alertEl.textContent = msg;
            alertEl.className = 'sbw-alert show ' + (ok ? 'ok' : 'err');
          }

          function getFilteredUsers() {
            var q = String(searchInp.value || '').trim().toLowerCase();
            return ALL_USERS.filter(function (u) {
              if (statusFilter !== 'all' && u.status !== statusFilter) return false;
              if (q) {
                var hay = (u.firmName + ' ' + u.name + ' ' + u.username + ' ' + u.mobile + ' ' + u.waNum + ' ' + u.waGroup).toLowerCase();
                if (hay.indexOf(q) === -1) return false;
              }
              return true;
            });
          }

          function updateCountBadge() {
            badgeEl.textContent = selectedIds.size + ' Selected';
          }

          function renderChips() {
            chipsEl.innerHTML = '';
            ALL_USERS.forEach(function (u) {
              if (!selectedIds.has(u.id)) return;
              var span = document.createElement('span');
              span.className = 'sbw-chip';
              span.innerHTML = esc(u.firmName) + ' <button type="button" data-rm="' + esc(u.id) + '">&times;</button>';
              chipsEl.appendChild(span);
            });
            chipsEl.querySelectorAll('[data-rm]').forEach(function (b) {
              b.addEventListener('click', function () {
                selectedIds.delete(b.getAttribute('data-rm'));
                renderUserList();
                renderChips();
                updateCountBadge();
              });
            });
          }

          function renderUserList() {
            var list = getFilteredUsers();
            if (list.length === 0) {
              userListEl.innerHTML = '<div class="text-center py-3 small text-muted">No users match this filter.</div>';
              return;
            }
            userListEl.innerHTML = list.map(function (u) {
              var checked = selectedIds.has(u.id) ? ' checked' : '';
              var badge = u.status === 'active'
                ? '<span class="badge badge-success py-0 px-1">Active</span>'
                : '<span class="badge badge-secondary py-0 px-1">Inactive</span>';
              return '<div class="sbw-user-item">' +
                '<label><input type="checkbox" class="sbw-uchk" value="' + esc(u.id) + '"' + checked + '>' +
                '<div class="text-truncate"><strong>' + esc(u.firmName) + '</strong> <small class="text-muted">(' + esc(u.username) + ')</small>' +
                '<div class="small text-muted">' + esc(u.routeLabel) + '</div></div></label>' +
                badge + '</div>';
            }).join('');

            userListEl.querySelectorAll('.sbw-uchk').forEach(function (chk) {
              chk.addEventListener('change', function () {
                if (chk.checked) selectedIds.add(chk.value);
                else selectedIds.delete(chk.value);
                renderChips();
                updateCountBadge();
              });
            });
          }

          document.querySelectorAll('[data-wa-status-filter]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              document.querySelectorAll('[data-wa-status-filter]').forEach(function (b) { b.classList.remove('active'); });
              btn.classList.add('active');
              statusFilter = btn.getAttribute('data-wa-status-filter') || 'all';
              renderUserList();
            });
          });

          searchInp.addEventListener('input', renderUserList);

          document.getElementById('btnSbwSelectAll').addEventListener('click', function () {
            getFilteredUsers().forEach(function (u) {
              if (u.hasTarget) selectedIds.add(u.id);
            });
            renderUserList();
            renderChips();
            updateCountBadge();
          });

          document.getElementById('btnSbwClearAll').addEventListener('click', function () {
            selectedIds.clear();
            renderUserList();
            renderChips();
            updateCountBadge();
          });

          function insertAtCursor(str) {
            var start = msgArea.selectionStart || 0;
            var end = msgArea.selectionEnd || 0;
            var val = msgArea.value || '';
            msgArea.value = val.slice(0, start) + str + val.slice(end);
            msgArea.focus();
            msgArea.selectionStart = msgArea.selectionEnd = start + str.length;
            updatePreviewAndStats();
          }

          function wrapSelection(marker) {
            var start = msgArea.selectionStart || 0;
            var end = msgArea.selectionEnd || 0;
            var val = msgArea.value || '';
            var selected = val.slice(start, end) || 'text';
            var wrapped = marker + selected + marker;
            msgArea.value = val.slice(0, start) + wrapped + val.slice(end);
            msgArea.focus();
            msgArea.selectionStart = start + marker.length;
            msgArea.selectionEnd = start + marker.length + selected.length;
            updatePreviewAndStats();
          }

          emojiToggle.addEventListener('click', function (e) {
            e.stopPropagation();
            emojiPopover.classList.toggle('open');
          });
          document.addEventListener('click', function (e) {
            if (!emojiPopover.contains(e.target) && e.target !== emojiToggle) {
              emojiPopover.classList.remove('open');
            }
          });
          document.querySelectorAll('.sbw-emoji-btn').forEach(function (b) {
            b.addEventListener('click', function () {
              insertAtCursor(b.getAttribute('data-emoji') || '');
              emojiPopover.classList.remove('open');
            });
          });
          document.querySelectorAll('[data-wa-wrap]').forEach(function (b) {
            b.addEventListener('click', function () {
              wrapSelection(b.getAttribute('data-wa-wrap') || '*');
            });
          });
          document.querySelectorAll('.sbw-kw-chip').forEach(function (b) {
            b.addEventListener('click', function () {
              insertAtCursor(b.getAttribute('data-wa-keyword') || '[NAME]');
            });
          });

          function updatePreviewAndStats() {
            var txt = msgArea.value || '';
            var words = txt.trim() ? txt.trim().split(/\\s+/).length : 0;
            statsEl.textContent = txt.length + ' characters | ' + words + ' words';
            if (!txt.trim()) {
              previewEl.textContent = 'Your formatted WhatsApp message preview will appear here...';
              return;
            }
            var htmlPrev = esc(txt)
              .replace(/\\*([^*]+)\\*/g, '<b>$1</b>')
              .replace(/_([^_]+)_/g, '<i>$1</i>')
              .replace(/~([^~]+)~/g, '<s>$1</s>');
            previewEl.innerHTML = htmlPrev;
          }
          msgArea.addEventListener('input', updatePreviewAndStats);

          document.getElementById('sbwMediaInput').addEventListener('change', function (e) {
            var f = e.target.files && e.target.files[0];
            if (!f) { attachedMedia = null; document.getElementById('sbwMediaName').textContent = ''; return; }
            if (f.size > 2 * 1024 * 1024) {
              showAlert(false, 'Media attachment must be under 2 MB.');
              e.target.value = '';
              attachedMedia = null;
              return;
            }
            var r = new FileReader();
            r.onload = function () {
              attachedMedia = {
                fileName: f.name,
                mimeType: f.type || 'image/png',
                base64: String(r.result || '').split(',')[1] || '',
              };
              document.getElementById('sbwMediaName').textContent = f.name;
            };
            r.readAsDataURL(f);
          });

          sendBtn.addEventListener('click', async function () {
            if (alertEl) alertEl.className = 'sbw-alert';
            var msg = msgArea.value.trim();
            if (selectedIds.size === 0) return showAlert(false, 'Please choose at least one user.');
            if (!msg && !attachedMedia) return showAlert(false, 'Please enter a WhatsApp message or attach media.');

            sendBtn.disabled = true;
            sendBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Sending...';

            try {
              var res = await fetch('/api/admin/bulk-whatsapp/send', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  targetType: 'specific',
                  userStatus: statusFilter,
                  userIds: Array.from(selectedIds),
                  message: msg,
                  media: attachedMedia,
                }),
              });
              var data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to dispatch WhatsApp messages.');
              showAlert(true, data.message || ('WhatsApp dispatch initiated for ' + selectedIds.size + ' user(s). Check Message Logs for status.'));
            } catch (err) {
              showAlert(false, err.message);
            } finally {
              sendBtn.disabled = false;
              sendBtn.innerHTML = '<i class="fa fa-paper-plane mr-1"></i> Send Bulk WhatsApp';
            }
          });

          renderUserList();
          updateCountBadge();
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Send Bulk WhatsApp - Admin Panel',
      activePath: '/admin/extra/send-bulk-whatsapp',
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

  return { sendAdminSendBulkWhatsappPage };
};
