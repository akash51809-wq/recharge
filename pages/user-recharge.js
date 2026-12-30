'use strict';

/**
 * Consumer ("USER") Recharge Option page (/recharge).
 * Deliberately renders only the clean shell and placeholder option layout
 * with no transaction processing logic yet.
 */

const { escapeHtml } = require('../lib/page-utils');

function formatRupees(minorValue) {
  const minor = BigInt(minorValue || 0);
  const absMinor = minor < 0n ? -minor : minor;
  const prefix = minor < 0n ? '-' : '';
  return `${prefix}${(absMinor / 100n).toString()}.${String(absMinor % 100n).padStart(2, '0')}`;
}

module.exports = function createUserRechargePage({ db }) {
  async function sendUserRechargePage(session, response) {
    let websiteName = 'Easy Recharge Solution';
    let balanceFormatted = '0.00';

    try {
      const [wsRes, walletRes] = await Promise.all([
        db.query('SELECT website_name FROM website_settings WHERE id = 1 LIMIT 1'),
        db.query("SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1", [session.id]),
      ]);
      if (wsRes.rows[0]?.website_name) {
        websiteName = String(wsRes.rows[0].website_name).trim();
      }
      if (walletRes.rows[0]) {
        balanceFormatted = formatRupees(walletRes.rows[0].balance_minor || 0);
      }
    } catch (_) {}

    const safeSite = escapeHtml(websiteName);
    const safeUserId = escapeHtml(session.username || '');
    const safeName = escapeHtml(session.name || `User ${session.username || ''}`);

    const impersonationBanner = session.impersonated_by
      ? `<a href="/admin/switch-back" class="ur-back-admin"><i class="fa fa-sign-out"></i> Back to Admin</a>`
      : '';

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Recharge - ${safeSite}</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root {
      --bg-canvas: radial-gradient(circle at 14% 12%, #f4f9ff 0%, #e4eff9 52%, #dce9f5 100%);
      --card-surface: linear-gradient(155deg, rgba(255, 255, 255, 0.97) 0%, rgba(242, 248, 254, 0.93) 100%);
      --card-shadow:
        0 18px 40px -14px rgba(21, 52, 92, 0.2),
        0 4px 12px -4px rgba(21, 52, 92, 0.08),
        inset 0 2px 2px rgba(255, 255, 255, 1);
      --ink-strong: #0b2545;
      --ink-muted: #5b7087;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg-canvas) fixed;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
      color: var(--ink-strong);
    }
    .ur-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 18px;
      background: rgba(255, 255, 255, 0.9);
      border-bottom: 1px solid #d8e6f4;
      box-shadow: 0 4px 16px rgba(15, 41, 66, 0.06);
      position: sticky;
      top: 0;
      z-index: 50;
      flex-wrap: wrap;
    }
    .ur-brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      text-decoration: none !important;
      color: var(--ink-strong);
    }
    .ur-brand img {
      height: 34px;
      max-width: 140px;
      object-fit: contain;
    }
    .ur-brand-name {
      font-size: 16px;
      font-weight: 800;
      color: #0b2545;
    }
    .ur-role-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 10px;
      border-radius: 999px;
      background: linear-gradient(145deg, #e0f2fe, #bae6fd);
      color: #0369a1;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.4px;
      border: 1px solid #7dd3fc;
    }
    .ur-top-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .ur-wallet-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 10px;
      background: linear-gradient(145deg, #ecfdf5, #d1fae5);
      border: 1px solid #86efac;
      color: #065f46;
      font-size: 12.5px;
      font-weight: 800;
    }
    .ur-user-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 10px;
      background: #f1f7fd;
      border: 1px solid #d4e3f3;
      color: #0f2942;
      font-size: 12.5px;
      font-weight: 700;
    }
    .ur-logout-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 13px;
      border-radius: 10px;
      background: linear-gradient(145deg, #fb7185, #e11d48);
      color: #fff !important;
      font-size: 12px;
      font-weight: 700;
      text-decoration: none !important;
      box-shadow: 0 4px 10px rgba(225, 29, 72, 0.25);
    }
    .ur-back-admin {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 12px;
      border-radius: 10px;
      background: #f59e0b;
      color: #111827 !important;
      font-size: 12px;
      font-weight: 800;
      text-decoration: none !important;
    }
    .ur-main {
      max-width: 1120px;
      margin: 22px auto;
      padding: 0 16px;
    }
    .ur-card {
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.96);
      border-top: 3px solid #0284c7;
      border-radius: 18px;
      box-shadow: var(--card-shadow);
      padding: 22px;
    }
    .ur-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 14px;
      border-bottom: 1px solid #d8e5f3;
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .ur-title {
      margin: 0;
      font-size: 20px;
      font-weight: 800;
      color: #0b2545;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .ur-subtitle {
      margin: 3px 0 0;
      font-size: 12.5px;
      color: var(--ink-muted);
      font-weight: 600;
    }
    .ur-service-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
      gap: 14px;
    }
    .ur-service-tile {
      background: linear-gradient(160deg, #ffffff 0%, #eff6ff 100%);
      border: 1px solid #d5e5f7;
      border-radius: 14px;
      padding: 18px 14px;
      text-align: center;
      box-shadow: 0 8px 20px -10px rgba(21, 52, 92, 0.16);
    }
    .ur-tile-icon {
      width: 48px;
      height: 48px;
      border-radius: 14px;
      margin: 0 auto 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(145deg, #38bdf8, #0284c7);
      color: #ffffff;
      font-size: 20px;
      box-shadow: 0 6px 14px rgba(2, 132, 199, 0.28);
    }
    .ur-tile-name {
      font-size: 14px;
      font-weight: 800;
      color: #0f2942;
      margin-bottom: 4px;
    }
    .ur-tile-status {
      font-size: 11px;
      font-weight: 700;
      color: #0284c7;
    }
    .ur-info-banner {
      margin-top: 18px;
      padding: 12px 16px;
      border-radius: 12px;
      background: #f0f9ff;
      border: 1px dashed #7dd3fc;
      color: #0369a1;
      font-size: 12.5px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
    }
  </style>
</head>
<body>
  <header class="ur-topbar">
    <a href="/recharge" class="ur-brand">
      <img src="/api/logo" alt="${safeSite}" onerror="this.style.display='none';">
      <span class="ur-brand-name">${safeSite}</span>
      <span class="ur-role-pill"><i class="fa fa-user"></i> USER</span>
    </a>
    <div class="ur-top-actions">
      ${impersonationBanner}
      <span class="ur-wallet-chip"><i class="fa fa-google-wallet"></i> Wallet: &#8377;${escapeHtml(balanceFormatted)}</span>
      <span class="ur-user-chip" title="${safeName}"><i class="fa fa-mobile"></i> ${safeUserId}</span>
      <a href="/logout" class="ur-logout-btn"><i class="fa fa-power-off"></i> Logout</a>
    </div>
  </header>

  <main class="ur-main">
    <section class="ur-card" aria-label="Recharge Options">
      <div class="ur-head">
        <div>
          <h1 class="ur-title"><i class="fa fa-bolt text-primary"></i> Recharge Option</h1>
          <p class="ur-subtitle">Welcome, ${safeName}. Select a recharge service below.</p>
        </div>
        <span class="ur-role-pill">CATEGORY: USER</span>
      </div>

      <div class="ur-service-grid">
        <div class="ur-service-tile">
          <div class="ur-tile-icon"><i class="fa fa-mobile"></i></div>
          <div class="ur-tile-name">Mobile Recharge</div>
          <div class="ur-tile-status">Prepaid &amp; 5G Packs</div>
        </div>
        <div class="ur-service-tile">
          <div class="ur-tile-icon"><i class="fa fa-television"></i></div>
          <div class="ur-tile-name">DTH Recharge</div>
          <div class="ur-tile-status">All Major DTH Operators</div>
        </div>
        <div class="ur-service-tile">
          <div class="ur-tile-icon"><i class="fa fa-bolt"></i></div>
          <div class="ur-tile-name">Bill Payments</div>
          <div class="ur-tile-status">Electricity, Gas &amp; Water</div>
        </div>
        <div class="ur-service-tile">
          <div class="ur-tile-icon"><i class="fa fa-car"></i></div>
          <div class="ur-tile-name">FASTag</div>
          <div class="ur-tile-status">Instant Tag Top-Up</div>
        </div>
      </div>

      <div class="ur-info-banner">
        <i class="fa fa-check-circle"></i>
        <span>Your USER account is verified and active. Recharge execution interface will be activated in the next step.</span>
      </div>
    </section>
  </main>

  <script src="/auth-client.js"></script>
</body>
</html>`;

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    response.end(html);
  }

  return { sendUserRechargePage };
};
