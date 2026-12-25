'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

/**
 * Admin Send Bulk Email Page (`/admin/extra/send-bulk-email`).
 * Compact 3D Frosted Ice-Blue UI with:
 *   - User status filter (All / Active / Inactive) + single/multiple user selector
 *   - Email Subject box
 *   - Rich Email Editor toolbar (fonts, sizes, colors, lists, alignment, link, preview, attachment)
 *   - Click-to-insert Keywords ([NAME] = Firm Name, [PERSON_NAME], [USERNAME], [EMAIL], [MOBILE], [BALANCE], [USER_TYPE], [DATE])
 *   - Dispatches via bulk SMTP BCC when non-personalized & SMTP enabled, or 1-by-1 fallback when personalized / required.
 */
module.exports = function createAdminSendBulkEmailPage({ db }) {
  async function sendAdminSendBulkEmailPage(admin, response) {
    const res = await db.query(
      `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
              u.email, u.status, COALESCE(u.user_type, 'API') AS user_type,
              COALESCE(w.balance_minor, 0)::text AS balance_minor
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
       WHERE u.role = 'user' AND u.deleted_at IS NULL
       ORDER BY COALESCE(NULLIF(u.business_name, ''), u.name, u.username) ASC
       LIMIT 2000`,
    ).catch(() => ({ rows: [] }));

    const users = (res.rows || []).map((u) => {
      const email = String(u.email || '').trim().toLowerCase();
      const firm = String(u.business_name || u.name || u.username || 'User').trim();
      return {
        id: u.id,
        username: u.username || '',
        name: u.name || u.username || 'User',
        firmName: firm,
        userType: u.user_type || 'API',
        status: String(u.status || 'active').toLowerCase() === 'active' ? 'active' : 'inactive',
        email,
        balance: (Number(BigInt(u.balance_minor || 0)) / 100).toFixed(2),
        hasEmail: Boolean(email && email.includes('@')),
      };
    });

    const safeUsersJson = JSON.stringify(users).replace(/</g, '\\u003c');

    const keywordsList = [
      { token: '[NAME]', desc: 'Firm Name' },
      { token: '[PERSON_NAME]', desc: 'Contact Person' },
      { token: '[USERNAME]', desc: 'User ID (Mobile)' },
      { token: '[EMAIL]', desc: 'Email Address' },
      { token: '[MOBILE]', desc: 'Mobile No' },
      { token: '[BALANCE]', desc: 'Wallet Balance' },
      { token: '[USER_TYPE]', desc: 'User Type' },
      { token: '[DATE]', desc: 'Today Date' },
    ];

    const extraCss = `
      .sbe-grid {
        display: grid;
        grid-template-columns: minmax(300px, 0.95fr) minmax(420px, 1.45fr);
        gap: 10px;
        align-items: start;
      }
      @media (max-width: 1024px) {
        .sbe-grid { grid-template-columns: 1fr; }
      }
      .sbe-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .sbe-card-head {
        padding: 8px 13px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; font-size: 12.5px; font-weight: 800;
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
      }
      .sbe-card-body { padding: 10px 12px; }
      .sbe-lbl {
        display: block; font-size: 11px; font-weight: 800; color: #1e3a5f; margin-bottom: 4px; text-transform: uppercase;
      }
      .sbe-input, .sbe-select {
        width: 100%; height: 33px; padding: 4px 10px; font-size: 12px; font-weight: 600;
        color: #0f2942; background: #fff; border: 1px solid #cbd9e8; border-radius: 8px; outline: none;
      }
      .sbe-input:focus, .sbe-select:focus { border-color: #0284c7; box-shadow: 0 0 0 2.5px rgba(2,132,199,0.16); }

      .sbe-pill-group { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
      .sbe-pill-btn {
        border: 1px solid #cbd9e8; background: #f8fbff; color: #334155;
        padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .sbe-pill-btn.active {
        background: linear-gradient(135deg, #0284c7, #0369a1); border-color: #0284c7; color: #fff;
      }

      .sbe-user-list {
        border: 1px solid #cbd9e8; border-radius: 9px; background: #f8fbff;
        max-height: 295px; overflow-y: auto; padding: 5px;
      }
      .sbe-user-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 5px 8px; border-radius: 7px; font-size: 11.5px; cursor: pointer;
        border-bottom: 1px solid #eef4fa;
      }
      .sbe-user-item:hover { background: #e0f2fe; }
      .sbe-user-item label {
        display: flex; align-items: center; gap: 7px; margin: 0; cursor: pointer; flex: 1; min-width: 0;
      }
      .sbe-chips {
        display: flex; flex-wrap: wrap; gap: 4px; max-height: 68px; overflow-y: auto; margin-top: 6px;
      }
      .sbe-chip {
        display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px;
        background: #dbeafe; color: #1e40af; border-radius: 999px; font-size: 10.5px; font-weight: 700;
      }
      .sbe-chip button {
        border: none; background: none; padding: 0; font-size: 12px; color: #1e3a8a; cursor: pointer; font-weight: 900;
      }

      .sbe-editor-toolbar {
        display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
        padding: 6px 8px; background: #f1f6fc; border: 1px solid #cbd9e8; border-bottom: none;
        border-radius: 9px 9px 0 0;
      }
      .sbe-tb-btn {
        height: 26px; min-width: 26px; padding: 0 7px; border: 1px solid #cbd5e1;
        background: #fff; color: #1e293b; border-radius: 5px; font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .sbe-tb-btn:hover { background: #e0f2fe; border-color: #38bdf8; color: #0369a1; }
      .sbe-tb-select {
        height: 26px; font-size: 11px; font-weight: 700; border: 1px solid #cbd5e1;
        border-radius: 5px; background: #fff; padding: 0 5px;
      }
      .sbe-editor-box {
        min-height: 185px; max-height: 310px; overflow-y: auto;
        padding: 10px 12px; font-size: 13px; line-height: 1.5; color: #0f172a;
        background: #fff; border: 1px solid #cbd9e8; border-radius: 0 0 9px 9px; outline: none;
      }
      .sbe-editor-box:focus { border-color: #0284c7; box-shadow: 0 0 0 2.5px rgba(2,132,199,0.14); }
      .sbe-editor-box:empty::before { content: attr(data-placeholder); color: #94a3b8; }

      .sbe-kw-wrap {
        display: flex; flex-wrap: wrap; gap: 5px; padding: 7px 9px;
        background: #f8fbff; border: 1px solid #dbe7f4; border-radius: 9px; margin-top: 8px;
      }
      .sbe-kw-chip {
        display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px;
        background: #e0f2fe; border: 1px solid #bae6fd; border-radius: 6px;
        font-size: 11px; font-weight: 700; color: #0369a1; cursor: pointer;
      }
      .sbe-kw-chip code { color: #0c4a6e; font-weight: 800; }
      .sbe-kw-chip:hover { background: #0284c7; color: #fff; border-color: #0284c7; }
      .sbe-kw-chip:hover code { color: #fff; }

      .sbe-alert {
        display: none; padding: 8px 12px; border-radius: 9px; font-size: 12px; font-weight: 700; margin-bottom: 8px;
      }
      .sbe-alert.show { display: block; }
      .sbe-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .sbe-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .sbe-footer {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
        margin-top: 9px; padding-top: 8px; border-top: 1px dashed #dbe7f4;
      }
      .sbe-btn-send {
        border: none; border-radius: 9px; padding: 8px 20px;
        background: linear-gradient(135deg, #059669, #047857); color: #fff;
        font-size: 12.5px; font-weight: 800; cursor: pointer;
        box-shadow: 0 5px 12px -4px rgba(5,150,105,0.45);
      }
      .sbe-btn-send:disabled { opacity: 0.6; cursor: not-allowed; }
    `;

    const bodyHtml = `
      <div id="sbeAlert" class="sbe-alert" role="status" aria-live="polite"></div>

      <div class="sbe-grid">
        <!-- Left Card: Choose Users + Status Filter -->
        <section class="sbe-card" aria-label="Choose Email Recipients">
          <div class="sbe-card-head">
            <span><i class="fa fa-users mr-1"></i> Choose Users</span>
            <span class="badge badge-light text-primary font-weight-bold" id="sbeTargetBadge">0 Selected</span>
          </div>
          <div class="sbe-card-body">
            <span class="sbe-lbl">Filter by User Status</span>
            <div class="sbe-pill-group" id="sbeStatusFilterGroup">
              <button type="button" class="sbe-pill-btn active" data-status-filter="all">All (Active &amp; Inactive)</button>
              <button type="button" class="sbe-pill-btn" data-status-filter="active">Active Only</button>
              <button type="button" class="sbe-pill-btn" data-status-filter="inactive">Inactive Only</button>
            </div>

            <div class="d-flex align-items-center justify-content-between mb-2" style="gap:6px;">
              <input type="text" id="sbeUserSearch" class="sbe-input" style="height:30px;" placeholder="Search firm, name, mobile or email...">
              <button type="button" id="btnSbeSelectAll" class="btn btn-xs btn-outline-primary font-weight-bold text-nowrap">Select All</button>
              <button type="button" id="btnSbeClearAll" class="btn btn-xs btn-outline-secondary font-weight-bold text-nowrap">Clear</button>
            </div>

            <div class="sbe-user-list" id="sbeUserList"></div>
            <div class="sbe-chips" id="sbeSelectedChips"></div>
          </div>
        </section>

        <!-- Right Card: Email Subject, Rich Editor, Keywords & Send -->
        <section class="sbe-card" aria-label="Compose Bulk Email">
          <div class="sbe-card-head">
            <span><i class="fa fa-envelope mr-1"></i> Compose Email</span>
            <a href="/admin/extra/message-logs" style="color:#e0f2fe;font-size:11px;text-decoration:underline;">View Message Logs</a>
          </div>
          <div class="sbe-card-body">
            <div class="mb-2">
              <label class="sbe-lbl" for="sbeSubject">Email Subject *</label>
              <input type="text" id="sbeSubject" class="sbe-input" placeholder="Enter email subject (supports keywords like [NAME])" maxlength="200">
            </div>

            <div class="mb-1">
              <div class="d-flex align-items-center justify-content-between mb-1">
                <label class="sbe-lbl mb-0">Type Message *</label>
                <div class="d-flex align-items-center" style="gap:8px;">
                  <label class="small font-weight-bold mb-0 text-primary" style="cursor:pointer;">
                    <i class="fa fa-paperclip"></i> Attach File
                    <input type="file" id="sbeAttachment" accept=".pdf,.png,.jpg,.jpeg,.webp" style="display:none;">
                  </label>
                  <span id="sbeAttachName" class="small text-muted"></span>
                </div>
              </div>

              <!-- Rich Email Toolbar -->
              <div class="sbe-editor-toolbar" id="sbeToolbar">
                <select class="sbe-tb-select" id="tbFontName" title="Font Family">
                  <option value="Arial">Arial</option>
                  <option value="Segoe UI">Segoe UI</option>
                  <option value="Georgia">Georgia</option>
                  <option value="Courier New">Monospace</option>
                </select>
                <select class="sbe-tb-select" id="tbFontSize" title="Font Size">
                  <option value="2">Small</option>
                  <option value="3" selected>Normal</option>
                  <option value="4">Medium</option>
                  <option value="5">Large</option>
                </select>
                <button type="button" class="sbe-tb-btn" data-cmd="bold" title="Bold"><b>B</b></button>
                <button type="button" class="sbe-tb-btn" data-cmd="italic" title="Italic"><i>I</i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="underline" title="Underline"><u>U</u></button>
                <button type="button" class="sbe-tb-btn" data-cmd="strikeThrough" title="Strikethrough"><s>S</s></button>
                <input type="color" id="tbForeColor" value="#0f172a" title="Text Color" style="width:24px;height:24px;border:1px solid #cbd5e1;border-radius:4px;padding:0;cursor:pointer;">
                <input type="color" id="tbHiliteColor" value="#fef08a" title="Highlight Color" style="width:24px;height:24px;border:1px solid #cbd5e1;border-radius:4px;padding:0;cursor:pointer;">
                <button type="button" class="sbe-tb-btn" data-cmd="justifyLeft" title="Align Left"><i class="fa fa-align-left"></i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="justifyCenter" title="Align Center"><i class="fa fa-align-center"></i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="justifyRight" title="Align Right"><i class="fa fa-align-right"></i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="insertUnorderedList" title="Bullet List"><i class="fa fa-list-ul"></i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="insertOrderedList" title="Numbered List"><i class="fa fa-list-ol"></i></button>
                <button type="button" class="sbe-tb-btn" id="btnTbLink" title="Insert Link"><i class="fa fa-link"></i></button>
                <button type="button" class="sbe-tb-btn" data-cmd="removeFormat" title="Clear Formatting"><i class="fa fa-eraser"></i></button>
              </div>
              <div id="sbeEditor" class="sbe-editor-box" contenteditable="true" data-placeholder="Compose your formatted email message here..."></div>
            </div>

            <!-- Clickable Keywords -->
            <div class="sbe-kw-wrap">
              <span class="small font-weight-bold text-dark mr-1 align-self-center">Keywords:</span>
              ${keywordsList.map((kw) => `
                <button type="button" class="sbe-kw-chip" data-keyword="${escapeHtml(kw.token)}" title="Click to insert ${escapeHtml(kw.token)}">
                  <code>${escapeHtml(kw.token)}</code> = ${escapeHtml(kw.desc)}
                </button>
              `).join('')}
            </div>

            <div class="sbe-footer">
              <span class="small text-muted font-weight-bold" id="sbeDeliveryNote">
                Non-personalized emails use bulk BCC batching when SMTP allows; personalized emails send 1-by-1 cleanly.
              </span>
              <button type="button" id="btnSendBulkEmail" class="sbe-btn-send">
                <i class="fa fa-paper-plane mr-1"></i> Send Bulk Email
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
          var attachedFile = null;

          var alertEl = document.getElementById('sbeAlert');
          var userListEl = document.getElementById('sbeUserList');
          var chipsEl = document.getElementById('sbeSelectedChips');
          var badgeEl = document.getElementById('sbeTargetBadge');
          var searchInp = document.getElementById('sbeUserSearch');
          var subjectInp = document.getElementById('sbeSubject');
          var editorEl = document.getElementById('sbeEditor');
          var sendBtn = document.getElementById('btnSendBulkEmail');

          function esc(v) {
            return String(v == null ? '' : v)
              .replace(/&/g, '&amp;').replace(/</g, '&lt;')
              .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          }

          function showAlert(ok, msg) {
            if (!alertEl) return;
            alertEl.textContent = msg;
            alertEl.className = 'sbe-alert show ' + (ok ? 'ok' : 'err');
          }

          function getFilteredUsers() {
            var q = String(searchInp.value || '').trim().toLowerCase();
            return ALL_USERS.filter(function (u) {
              if (statusFilter !== 'all' && u.status !== statusFilter) return false;
              if (q) {
                var hay = (u.firmName + ' ' + u.name + ' ' + u.username + ' ' + u.email).toLowerCase();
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
              span.className = 'sbe-chip';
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
              var emailNote = u.hasEmail ? esc(u.email) : '<span class="text-danger">No Email</span>';
              return '<div class="sbe-user-item">' +
                '<label><input type="checkbox" class="sbe-uchk" value="' + esc(u.id) + '"' + checked + '>' +
                '<div class="text-truncate"><strong>' + esc(u.firmName) + '</strong> <small class="text-muted">(' + esc(u.username) + ')</small>' +
                '<div class="small text-muted">' + emailNote + '</div></div></label>' +
                badge + '</div>';
            }).join('');

            userListEl.querySelectorAll('.sbe-uchk').forEach(function (chk) {
              chk.addEventListener('change', function () {
                if (chk.checked) selectedIds.add(chk.value);
                else selectedIds.delete(chk.value);
                renderChips();
                updateCountBadge();
              });
            });
          }

          document.querySelectorAll('[data-status-filter]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              document.querySelectorAll('[data-status-filter]').forEach(function (b) { b.classList.remove('active'); });
              btn.classList.add('active');
              statusFilter = btn.getAttribute('data-status-filter') || 'all';
              renderUserList();
            });
          });

          searchInp.addEventListener('input', renderUserList);

          document.getElementById('btnSbeSelectAll').addEventListener('click', function () {
            getFilteredUsers().forEach(function (u) {
              if (u.hasEmail) selectedIds.add(u.id);
            });
            renderUserList();
            renderChips();
            updateCountBadge();
          });

          document.getElementById('btnSbeClearAll').addEventListener('click', function () {
            selectedIds.clear();
            renderUserList();
            renderChips();
            updateCountBadge();
          });

          // Rich text toolbar bindings
          document.querySelectorAll('[data-cmd]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              editorEl.focus();
              document.execCommand(btn.getAttribute('data-cmd'), false, null);
            });
          });
          document.getElementById('tbFontName').addEventListener('change', function (e) {
            editorEl.focus();
            document.execCommand('fontName', false, e.target.value);
          });
          document.getElementById('tbFontSize').addEventListener('change', function (e) {
            editorEl.focus();
            document.execCommand('fontSize', false, e.target.value);
          });
          document.getElementById('tbForeColor').addEventListener('input', function (e) {
            editorEl.focus();
            document.execCommand('foreColor', false, e.target.value);
          });
          document.getElementById('tbHiliteColor').addEventListener('input', function (e) {
            editorEl.focus();
            document.execCommand('hiliteColor', false, e.target.value);
          });
          document.getElementById('btnTbLink').addEventListener('click', function () {
            var url = window.prompt('Enter hyperlink URL (https://...)');
            if (!url) return;
            editorEl.focus();
            document.execCommand('createLink', false, url);
          });

          // Clickable keyword insertion
          document.querySelectorAll('.sbe-kw-chip').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var kw = btn.getAttribute('data-keyword');
              editorEl.focus();
              document.execCommand('insertText', false, kw);
            });
          });

          // Attachment file reader
          document.getElementById('sbeAttachment').addEventListener('change', function (e) {
            var f = e.target.files && e.target.files[0];
            if (!f) { attachedFile = null; document.getElementById('sbeAttachName').textContent = ''; return; }
            if (f.size > 2 * 1024 * 1024) {
              showAlert(false, 'Attachment must be under 2 MB.');
              e.target.value = '';
              attachedFile = null;
              return;
            }
            var r = new FileReader();
            r.onload = function () {
              attachedFile = {
                filename: f.name,
                contentType: f.type || 'application/octet-stream',
                base64: String(r.result || '').split(',')[1] || '',
              };
              document.getElementById('sbeAttachName').textContent = f.name;
            };
            r.readAsDataURL(f);
          });

          sendBtn.addEventListener('click', async function () {
            if (alertEl) alertEl.className = 'sbe-alert';
            var subject = subjectInp.value.trim();
            var htmlBody = editorEl.innerHTML.trim();
            var textBody = (editorEl.innerText || editorEl.textContent || '').trim();

            if (selectedIds.size === 0) {
              return showAlert(false, 'Please choose at least one user from the user list.');
            }
            if (!subject) return showAlert(false, 'Please enter an email subject.');
            if (!textBody) return showAlert(false, 'Please type an email message.');

            sendBtn.disabled = true;
            sendBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Sending...';

            try {
              var res = await fetch('/api/admin/bulk-email/send', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  targetType: 'specific',
                  userStatus: statusFilter,
                  userIds: Array.from(selectedIds),
                  subject: subject,
                  message: textBody,
                  html: htmlBody,
                  attachment: attachedFile,
                }),
              });
              var data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to dispatch emails.');
              showAlert(true, data.message || ('Email dispatch initiated for ' + selectedIds.size + ' user(s). Check Message Logs for status.'));
            } catch (err) {
              showAlert(false, err.message);
            } finally {
              sendBtn.disabled = false;
              sendBtn.innerHTML = '<i class="fa fa-paper-plane mr-1"></i> Send Bulk Email';
            }
          });

          renderUserList();
          updateCountBadge();
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Send Bulk Email - Admin Panel',
      activePath: '/admin/extra/send-bulk-email',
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

  return { sendAdminSendBulkEmailPage };
};
