'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Admin Website Setting Page (`/admin/settings/website`).
 * Saves Company Contact, WhatsApp Group, Social Media Channels, and Address
 * into `website_settings` (id = 1) for front-end website consumption.
 */
module.exports = function createAdminWebsitePage({
  db,
  invalidateWebsiteSettingsCache,
  sendJson,
  httpError,
}) {
  async function ensureWebsiteColumns() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS website_settings (
        id INT PRIMARY KEY DEFAULT 1,
        website_name TEXT NOT NULL DEFAULT 'Easy Recharge Solution',
        website_tagline TEXT DEFAULT 'B2B Multi-Recharge API Platform',
        support_phone TEXT DEFAULT '',
        support_whatsapp TEXT DEFAULT '',
        support_email TEXT DEFAULT '',
        office_address TEXT DEFAULT '',
        social_telegram TEXT DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      INSERT INTO website_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS whatsapp_group_id TEXT DEFAULT '';
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS whatsapp_group_no TEXT DEFAULT '';
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_facebook TEXT DEFAULT '';
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_youtube TEXT DEFAULT '';
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_instagram TEXT DEFAULT '';
      ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_whatsapp_channel TEXT DEFAULT '';
    `);
  }

  async function loadWebsiteContactSettings() {
    await ensureWebsiteColumns().catch(() => {});
    try {
      const res = await db.query(
        `SELECT support_email, support_phone, support_whatsapp,
                COALESCE(whatsapp_group_id, '') AS whatsapp_group_id,
                COALESCE(whatsapp_group_no, '') AS whatsapp_group_no,
                COALESCE(social_facebook, '') AS social_facebook,
                COALESCE(social_youtube, '') AS social_youtube,
                COALESCE(social_telegram, '') AS social_telegram,
                COALESCE(social_instagram, '') AS social_instagram,
                COALESCE(social_whatsapp_channel, '') AS social_whatsapp_channel,
                COALESCE(office_address, '') AS office_address
         FROM website_settings
         WHERE id = 1
         LIMIT 1`,
      );
      if (res.rowCount > 0) return res.rows[0];
    } catch (_) {}

    return {
      support_email: '',
      support_phone: '',
      support_whatsapp: '',
      whatsapp_group_id: '',
      whatsapp_group_no: '',
      social_facebook: '',
      social_youtube: '',
      social_telegram: '',
      social_instagram: '',
      social_whatsapp_channel: '',
      office_address: '',
    };
  }

  function sanitizeLinkOrHandle(raw, label) {
    const val = String(raw || '').trim().slice(0, 300);
    if (!val) return '';
    if (/^(javascript|data|vbscript):/i.test(val)) {
      throw httpError(`${label} contains an unsafe URL scheme.`, 400);
    }
    return val;
  }

  async function sendAdminWebsitePage(admin, response) {
    const s = await loadWebsiteContactSettings();

    const extraCss = `
      .ws-wrap { width: 100%; padding: 0; }
      .ws-alert {
        display: none; padding: 8px 13px; border-radius: 10px;
        font-size: 12px; font-weight: 800; margin-bottom: 9px;
      }
      .ws-alert.show { display: flex; align-items: center; justify-content: space-between; }
      .ws-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .ws-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .ws-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 11px;
        align-items: start;
      }
      @media (max-width: 960px) { .ws-grid { grid-template-columns: 1fr; } }

      .ws-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .ws-card-head {
        padding: 8px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        font-size: 12.5px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .ws-body { padding: 11px 14px; display: grid; grid-template-columns: 1fr 1fr; gap: 9px 11px; }
      @media (max-width: 600px) { .ws-body { grid-template-columns: 1fr; } }
      .ws-full { grid-column: 1 / -1; }

      .ws-lbl {
        display: flex; align-items: center; gap: 6px;
        font-size: 11px; font-weight: 800; color: #264362;
        margin-bottom: 4px;
      }
      .ws-input, .ws-textarea {
        width: 100%; border-radius: 8px; border: 1px solid #cbd9e8;
        background: linear-gradient(180deg, #ffffff 0%, #f5f9fe 100%);
        color: #0f2942; font-size: 12.5px; font-weight: 600;
        padding: 6px 10px; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
      }
      .ws-input { height: 32px; }
      .ws-textarea { min-height: 66px; resize: vertical; }
      .ws-input:focus, .ws-textarea:focus {
        border-color: #0284c7;
        box-shadow: 0 0 0 2.5px rgba(2, 132, 199, 0.16);
      }

      .ws-footer {
        margin-top: 10px; padding: 9px 14px;
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .ws-btn-save {
        border: none; border-radius: 9px; padding: 8px 20px;
        background: linear-gradient(135deg, #059669, #047857);
        color: #fff; font-size: 12px; font-weight: 800; cursor: pointer;
        box-shadow: 0 6px 14px -6px rgba(5, 150, 105, 0.5);
      }
      .ws-btn-save:disabled { opacity: 0.65; cursor: not-allowed; }
      .ws-btn-reset {
        border: 1px solid #cbd9e8; border-radius: 9px; padding: 8px 16px;
        background: #eef5fc; color: #1e3a5f; font-size: 12px; font-weight: 800; cursor: pointer;
      }
    `;

    const bodyHtml = `
      <div class="ws-wrap">
        <div id="wsAlert" class="ws-alert" role="status" aria-live="polite"></div>

        <form id="websiteSettingsForm" autocomplete="off">
          <div class="ws-grid">
            <section class="ws-card" aria-label="Company Contact and WhatsApp Details">
              <div class="ws-card-head">
                <span><i class="fa fa-building mr-1"></i> Company Contact &amp; WhatsApp Details</span>
              </div>
              <div class="ws-body">
                <div class="ws-full">
                  <label class="ws-lbl" for="wsCompanyEmail"><i class="fa fa-envelope text-primary"></i> Company Email :</label>
                  <input id="wsCompanyEmail" name="companyEmail" type="email" class="ws-input" maxlength="160" placeholder="e.g. support@yourdomain.com" value="${escapeHtml(s.support_email || '')}">
                </div>

                <div>
                  <label class="ws-lbl" for="wsCompanyMobile"><i class="fa fa-phone text-primary"></i> Company Mobile No :</label>
                  <input id="wsCompanyMobile" name="companyMobile" type="text" class="ws-input" maxlength="30" placeholder="e.g. +91 9876543210" value="${escapeHtml(s.support_phone || '')}">
                </div>

                <div>
                  <label class="ws-lbl" for="wsCompanyWhatsapp"><i class="fa fa-whatsapp text-success"></i> Company WhatsApp No :</label>
                  <input id="wsCompanyWhatsapp" name="companyWhatsapp" type="text" class="ws-input" maxlength="30" placeholder="e.g. +91 9876543210" value="${escapeHtml(s.support_whatsapp || '')}">
                </div>

                <div>
                  <label class="ws-lbl" for="wsWhatsappGroupId"><i class="fa fa-users text-success"></i> Company WhatsApp GroupID :</label>
                  <input id="wsWhatsappGroupId" name="whatsappGroupId" type="text" class="ws-input" maxlength="120" placeholder="e.g. 12036304...@g.us" value="${escapeHtml(s.whatsapp_group_id || '')}">
                </div>

                <div>
                  <label class="ws-lbl" for="wsWhatsappGroupNo"><i class="fa fa-hashtag text-success"></i> Company WhatsApp Group No :</label>
                  <input id="wsWhatsappGroupNo" name="whatsappGroupNo" type="text" class="ws-input" maxlength="60" placeholder="e.g. Group contact number / link" value="${escapeHtml(s.whatsapp_group_no || '')}">
                </div>

                <div class="ws-full">
                  <label class="ws-lbl" for="wsContactAddress"><i class="fa fa-map-marker text-danger"></i> Contact Address :</label>
                  <textarea id="wsContactAddress" name="contactAddress" class="ws-textarea" maxlength="500" placeholder="Enter full registered office address">${escapeHtml(s.office_address || '')}</textarea>
                </div>
              </div>
            </section>

            <section class="ws-card" aria-label="Social Media and Channels">
              <div class="ws-card-head">
                <span><i class="fa fa-share-alt mr-1"></i> Social Media &amp; Official Channels</span>
              </div>
              <div class="ws-body">
                <div class="ws-full">
                  <label class="ws-lbl" for="wsFacebookPage"><i class="fa fa-facebook-square text-primary"></i> Facebook Page :</label>
                  <input id="wsFacebookPage" name="facebookPage" type="text" class="ws-input" maxlength="300" placeholder="https://facebook.com/yourpage" value="${escapeHtml(s.social_facebook || '')}">
                </div>

                <div class="ws-full">
                  <label class="ws-lbl" for="wsYoutubeChannel"><i class="fa fa-youtube-play text-danger"></i> Youtube Channel :</label>
                  <input id="wsYoutubeChannel" name="youtubeChannel" type="text" class="ws-input" maxlength="300" placeholder="https://youtube.com/@yourchannel" value="${escapeHtml(s.social_youtube || '')}">
                </div>

                <div class="ws-full">
                  <label class="ws-lbl" for="wsTelegramChannel"><i class="fa fa-telegram text-info"></i> Telegram Channel :</label>
                  <input id="wsTelegramChannel" name="telegramChannel" type="text" class="ws-input" maxlength="300" placeholder="https://t.me/yourchannel" value="${escapeHtml(s.social_telegram || '')}">
                </div>

                <div class="ws-full">
                  <label class="ws-lbl" for="wsInstagramChannel"><i class="fa fa-instagram text-danger"></i> Instagram Channel :</label>
                  <input id="wsInstagramChannel" name="instagramChannel" type="text" class="ws-input" maxlength="300" placeholder="https://instagram.com/yourhandle" value="${escapeHtml(s.social_instagram || '')}">
                </div>

                <div class="ws-full">
                  <label class="ws-lbl" for="wsWhatsappChannel"><i class="fa fa-whatsapp text-success"></i> Whatsapp Channel :</label>
                  <input id="wsWhatsappChannel" name="whatsappChannel" type="text" class="ws-input" maxlength="300" placeholder="https://whatsapp.com/channel/..." value="${escapeHtml(s.social_whatsapp_channel || '')}">
                </div>
              </div>
            </section>
          </div>

          <div class="ws-footer">
            <span style="font-size:11.5px;font-weight:700;color:#47627e;">
              All details saved here are stored in database and automatically synced with your front website.
            </span>
            <div style="display:flex;gap:8px;">
              <button type="reset" class="ws-btn-reset">Reset</button>
              <button type="submit" id="btnSaveWebsiteSettings" class="ws-btn-save">
                <i class="fa fa-check-circle mr-1"></i> Save Website Settings
              </button>
            </div>
          </div>
        </form>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var form = document.getElementById('websiteSettingsForm');
          var alertEl = document.getElementById('wsAlert');
          var saveBtn = document.getElementById('btnSaveWebsiteSettings');

          function showAlert(ok, msg) {
            alertEl.textContent = msg;
            alertEl.className = 'ws-alert show ' + (ok ? 'ok' : 'err');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            alertEl.className = 'ws-alert';
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';

            var payload = {
              companyEmail: document.getElementById('wsCompanyEmail').value.trim(),
              companyMobile: document.getElementById('wsCompanyMobile').value.trim(),
              companyWhatsapp: document.getElementById('wsCompanyWhatsapp').value.trim(),
              whatsappGroupId: document.getElementById('wsWhatsappGroupId').value.trim(),
              whatsappGroupNo: document.getElementById('wsWhatsappGroupNo').value.trim(),
              facebookPage: document.getElementById('wsFacebookPage').value.trim(),
              youtubeChannel: document.getElementById('wsYoutubeChannel').value.trim(),
              telegramChannel: document.getElementById('wsTelegramChannel').value.trim(),
              instagramChannel: document.getElementById('wsInstagramChannel').value.trim(),
              whatsappChannel: document.getElementById('wsWhatsappChannel').value.trim(),
              contactAddress: document.getElementById('wsContactAddress').value.trim()
            };

            try {
              var res = await fetch('/api/admin/settings/website-contact', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
              });
              var data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Failed to save website settings.');
              }
              showAlert(true, data.message || 'Website settings saved successfully.');
            } catch (err) {
              showAlert(false, err.message || 'Error saving website settings.');
            } finally {
              saveBtn.disabled = false;
              saveBtn.innerHTML = '<i class="fa fa-check-circle mr-1"></i> Save Website Settings';
            }
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Website Settings - Admin Panel',
      activePath: '/admin/settings/website',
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

  async function handleSaveWebsiteContactSettings(request, response, input = {}) {
    await ensureWebsiteColumns();

    const companyEmail = String(input.companyEmail || '').trim().slice(0, 160);
    if (companyEmail && !EMAIL_REGEX.test(companyEmail)) {
      throw httpError('Please enter a valid Company Email address.', 400);
    }

    const companyMobile = String(input.companyMobile || '').trim().slice(0, 30);
    const companyWhatsapp = String(input.companyWhatsapp || '').trim().slice(0, 30);
    const whatsappGroupId = String(input.whatsappGroupId || '').trim().slice(0, 120);
    const whatsappGroupNo = String(input.whatsappGroupNo || '').trim().slice(0, 60);
    const contactAddress = String(input.contactAddress || '').trim().slice(0, 500);

    const facebookPage = sanitizeLinkOrHandle(input.facebookPage, 'Facebook Page');
    const youtubeChannel = sanitizeLinkOrHandle(input.youtubeChannel, 'Youtube Channel');
    const telegramChannel = sanitizeLinkOrHandle(input.telegramChannel, 'Telegram Channel');
    const instagramChannel = sanitizeLinkOrHandle(input.instagramChannel, 'Instagram Channel');
    const whatsappChannel = sanitizeLinkOrHandle(input.whatsappChannel, 'Whatsapp Channel');

    await db.query(
      `UPDATE website_settings
       SET support_email = $1,
           support_phone = $2,
           support_whatsapp = $3,
           whatsapp_group_id = $4,
           whatsapp_group_no = $5,
           social_facebook = $6,
           social_youtube = $7,
           social_telegram = $8,
           social_instagram = $9,
           social_whatsapp_channel = $10,
           office_address = $11,
           updated_at = now()
       WHERE id = 1`,
      [
        companyEmail,
        companyMobile,
        companyWhatsapp,
        whatsappGroupId,
        whatsappGroupNo,
        facebookPage,
        youtubeChannel,
        telegramChannel,
        instagramChannel,
        whatsappChannel,
        contactAddress,
      ],
    );

    if (typeof invalidateWebsiteSettingsCache === 'function') {
      invalidateWebsiteSettingsCache(db);
    }

    sendJson(response, 200, {
      ok: true,
      message: 'Website settings saved successfully.',
      settings: {
        companyEmail,
        companyMobile,
        companyWhatsapp,
        whatsappGroupId,
        whatsappGroupNo,
        facebookPage,
        youtubeChannel,
        telegramChannel,
        instagramChannel,
        whatsappChannel,
        contactAddress,
      },
    });
  }

  return {
    sendAdminWebsitePage,
    handleSaveWebsiteContactSettings,
    loadWebsiteContactSettings,
  };
};
