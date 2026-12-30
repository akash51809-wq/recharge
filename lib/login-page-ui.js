'use strict';

/**
 * 3D Frosted / Ice-Blue Split-Screen Login Page Renderer.
 * Matches the Dashboard 3D aesthetic: full-area Left Banner showcase
 * and vertically/horizontally centered Right 3D Login Card.
 */

const { escapeHtml } = require('./page-utils');

function sanitizeExternalUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val) || val.startsWith('/')) {
    return val;
  }
  return '';
}

function renderLeftBannerPane({ hasSideImage, websiteName }) {
  const safeName = escapeHtml(websiteName || 'Easy Recharge Solution');
  const imgTag = hasSideImage
    ? '<img src="/api/login-side-image" alt="Platform Banner" class="login-side-banner-img" onerror="this.style.display=\'none\';var fb=document.getElementById(\'loginBannerFallback\');if(fb)fb.style.display=\'flex\';">'
    : '';
  const fallbackStyle = hasSideImage ? 'display:none;' : 'display:flex;';

  return `
    <section class="login-left-banner-pane d-none d-md-flex" aria-label="Promotional Banner">
      <div class="login-banner-frame">
        ${imgTag}
        <div id="loginBannerFallback" class="login-banner-placeholder" style="${fallbackStyle}">
          <div class="banner-orb banner-orb-1"></div>
          <div class="banner-orb banner-orb-2"></div>
          <div class="banner-showcase-inner">
            <div class="banner-pill-badge">
              <span class="banner-live-dot"></span>
              <span>B2B MULTI-RECHARGE API PLATFORM</span>
            </div>
            <h2 class="banner-headline">${safeName}</h2>
            <p class="banner-subcopy">Fast automated recharge routing, real-time margin ledger, and 24x7 instant settlement across all major telecom &amp; utility operators.</p>
            <div class="banner-feature-grid">
              <div class="banner-mini-card">
                <span class="bm-icon bm-blue"><i class="fa fa-bolt"></i></span>
                <div>
                  <strong>Instant Execution</strong>
                  <small>High-speed API routing</small>
                </div>
              </div>
              <div class="banner-mini-card">
                <span class="bm-icon bm-green"><i class="fa fa-shield"></i></span>
                <div>
                  <strong>Atomic Wallet</strong>
                  <small>Protected ledger &amp; liens</small>
                </div>
              </div>
              <div class="banner-mini-card">
                <span class="bm-icon bm-amber"><i class="fa fa-line-chart"></i></span>
                <div>
                  <strong>Live Margin Stats</strong>
                  <small>Real-time daybook reports</small>
                </div>
              </div>
            </div>
            <div class="banner-slot-note">
              <i class="fa fa-picture-o"></i>
              <span>Banner Image Area &bull; Configurable from Admin Settings</span>
            </div>
          </div>
        </div>
      </div>
    </section>`;
}

function renderPopupModal(popup) {
  if (!popup || !popup.enabled || !popup.src) return '';
  const safeLink = sanitizeExternalUrl(popup.link);
  const linkOpen = safeLink
    ? `<a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer" style="display:block;cursor:pointer;">`
    : '';
  const linkClose = safeLink ? '</a>' : '';

  return `
    <div id="loginNoticeModal" style="display:flex;position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(15,23,42,0.78);z-index:999999;align-items:center;justify-content:center;padding:16px;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);">
      <div style="position:relative;background:#ffffff;border-radius:16px;max-width:540px;width:100%;box-shadow:0 25px 50px -12px rgba(0,0,0,0.5);overflow:hidden;">
        <button type="button" id="closeLoginNoticeModal" style="position:absolute;top:10px;right:10px;z-index:10;width:34px;height:34px;border-radius:50%;background:rgba(15,23,42,0.72);color:#fff;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:20px;line-height:1;" aria-label="Close">&times;</button>
        ${linkOpen}
          <img src="${escapeHtml(popup.src)}" alt="Notice" style="width:100%;height:auto;display:block;max-height:80vh;object-fit:contain;">
        ${linkClose}
      </div>
    </div>`;
}

function renderLoginStyles() {
  return `<style id="login-3d-layout">
    :root {
      --bg-canvas: radial-gradient(circle at 14% 12%, #f4f9ff 0%, #e4eff9 50%, #dce9f5 100%);
      --card-surface: linear-gradient(155deg, rgba(255, 255, 255, 0.96) 0%, rgba(242, 248, 254, 0.92) 100%);
      --card-shadow:
        0 22px 46px -14px rgba(21, 52, 92, 0.22),
        0 6px 16px -4px rgba(21, 52, 92, 0.08),
        inset 0 2px 2px rgba(255, 255, 255, 1),
        inset 0 -2px 4px rgba(176, 198, 224, 0.35);
      --ink-strong: #0b2545;
      --ink-muted: #5b7087;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body.login-3d-body {
      height: 100vh !important;
      max-height: 100vh !important;
      overflow: hidden !important;
      margin: 0 !important;
      padding: 0 !important;
      background: var(--bg-canvas) fixed !important;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif !important;
      color: var(--ink-strong);
    }

    .login-split-shell {
      display: flex;
      flex-direction: row;
      width: 100vw;
      height: 100vh;
      max-height: 100vh;
      overflow: hidden;
    }

    /* === LEFT FULL BANNER AREA === */
    .login-left-banner-pane {
      flex: 1 1 auto;
      min-width: 0;
      height: 100vh;
      padding: 14px 8px 14px 14px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .login-banner-frame {
      width: 100%;
      height: 100%;
      border-radius: 22px;
      overflow: hidden;
      background: linear-gradient(155deg, rgba(255,255,255,0.84) 0%, rgba(226,240,253,0.78) 100%);
      border: 1px solid rgba(255,255,255,0.96);
      box-shadow:
        0 18px 40px -12px rgba(24, 58, 102, 0.16),
        inset 0 2px 2px rgba(255,255,255,0.98);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
    }
    .login-side-banner-img {
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
      object-fit: cover;
      display: block;
    }

    .login-banner-placeholder {
      width: 100%;
      height: 100%;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 36px;
      overflow: hidden;
      background:
        radial-gradient(circle at 20% 25%, rgba(56, 189, 248, 0.22), transparent 52%),
        radial-gradient(circle at 82% 78%, rgba(37, 99, 235, 0.18), transparent 48%),
        linear-gradient(145deg, #f3f9ff 0%, #e1eefb 100%);
    }
    .banner-orb {
      position: absolute;
      border-radius: 50%;
      pointer-events: none;
      filter: blur(2px);
    }
    .banner-orb-1 {
      width: 260px;
      height: 260px;
      top: -60px;
      left: -60px;
      background: radial-gradient(circle, rgba(56,189,248,0.28), rgba(56,189,248,0));
    }
    .banner-orb-2 {
      width: 320px;
      height: 320px;
      bottom: -90px;
      right: -70px;
      background: radial-gradient(circle, rgba(37,99,235,0.22), rgba(37,99,235,0));
    }
    .banner-showcase-inner {
      position: relative;
      z-index: 2;
      max-width: 560px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    }
    .banner-pill-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 14px;
      border-radius: 999px;
      background: rgba(255,255,255,0.92);
      border: 1px solid rgba(255,255,255,1);
      box-shadow: 0 8px 18px -6px rgba(24, 58, 102, 0.15);
      font-size: 11px;
      font-weight: 800;
      color: #0369a1;
      letter-spacing: 0.4px;
    }
    .banner-live-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #10b981;
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.2);
    }
    .banner-headline {
      margin: 0;
      font-size: 32px;
      font-weight: 900;
      letter-spacing: -0.4px;
      color: #0b2545;
      line-height: 1.15;
    }
    .banner-subcopy {
      margin: 0;
      font-size: 14px;
      line-height: 1.55;
      color: #4b627b;
      max-width: 480px;
      font-weight: 500;
    }
    .banner-feature-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      width: 100%;
      margin-top: 8px;
    }
    .banner-mini-card {
      background: linear-gradient(155deg, rgba(255,255,255,0.94), rgba(240,247,255,0.88));
      border: 1px solid rgba(255,255,255,0.98);
      border-radius: 15px;
      padding: 12px 10px;
      box-shadow: 0 12px 24px -10px rgba(24, 58, 102, 0.16), inset 0 1px 1px #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 7px;
      text-align: center;
    }
    .banner-mini-card strong { display: block; font-size: 12px; font-weight: 800; color: #0f2942; }
    .banner-mini-card small { display: block; font-size: 10.5px; color: #5b7087; font-weight: 600; }
    .bm-icon {
      width: 36px;
      height: 36px;
      border-radius: 11px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      box-shadow: inset 0 1px 1px rgba(255,255,255,0.9);
    }
    .bm-blue { background: linear-gradient(145deg, #e0f2fe, #bae6fd); color: #0284c7; }
    .bm-green { background: linear-gradient(145deg, #dcfce7, #bbf7d0); color: #059669; }
    .bm-amber { background: linear-gradient(145deg, #fef3c7, #fde68a); color: #d97706; }

    .banner-slot-note {
      margin-top: 8px;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 11px;
      font-weight: 700;
      color: #64748b;
      background: rgba(255,255,255,0.68);
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px dashed rgba(148, 163, 184, 0.65);
    }

    /* === RIGHT CENTER 3D LOGIN CARD === */
    .login-right-pane {
      flex: 0 0 470px;
      width: 470px;
      max-width: 100%;
      height: 100vh;
      max-height: 100vh;
      overflow-y: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px 24px;
    }
    .login-right-pane.centered-only {
      flex: 1 1 100%;
      width: 100%;
    }

    .login-card-3d {
      width: 100%;
      max-width: 392px;
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.98);
      border-radius: 24px;
      box-shadow: var(--card-shadow);
      padding: 24px 26px 20px;
      display: flex;
      flex-direction: column;
      align-items: stretch;
    }

    .login-brand-head {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      margin-bottom: 14px;
    }
    .login-brand-title {
      margin: 0;
      font-size: 18px;
      font-weight: 900;
      letter-spacing: 0.3px;
      text-transform: uppercase;
      color: #0b2d70;
      line-height: 1.15;
    }

    .login-section-heading {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 4px 0 16px;
    }
    .login-section-heading::before,
    .login-section-heading::after {
      content: "";
      flex: 1;
      height: 1.5px;
      background: linear-gradient(90deg, transparent, rgba(59, 130, 246, 0.45), transparent);
    }
    .login-section-heading h2 {
      margin: 0;
      font-size: 14px;
      font-weight: 800;
      color: #102a4c;
      white-space: nowrap;
      letter-spacing: -0.1px;
    }

    /* === 3D Pill Input Fields === */
    .login-field-group {
      position: relative;
      display: flex;
      align-items: center;
      width: 100%;
      height: 46px;
      margin-bottom: 13px;
      border-radius: 13px;
      background: linear-gradient(180deg, #ffffff 0%, #f7fbff 100%);
      border: 1.5px solid #d7e5f4;
      box-shadow:
        inset 0 2px 4px rgba(20, 52, 92, 0.06),
        0 4px 10px -4px rgba(20, 52, 92, 0.08);
      transition: border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .login-field-group:focus-within {
      border-color: #0284c7;
      box-shadow:
        0 0 0 3px rgba(2, 132, 199, 0.14),
        0 6px 14px -4px rgba(2, 132, 199, 0.18);
    }
    .login-field-icon {
      width: 42px;
      height: 100%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #334155;
      font-size: 16px;
      flex-shrink: 0;
    }
    .login-field-input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: none !important;
      outline: none !important;
      background: transparent !important;
      font-size: 13.5px;
      font-weight: 600;
      color: #0f2942;
      padding: 0 12px 0 0;
      box-shadow: none !important;
    }
    .login-field-input::placeholder {
      color: #7a8ea3;
      font-weight: 500;
    }
    .login-eye-btn {
      width: 40px;
      height: 100%;
      border: none;
      background: transparent;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 15px;
      flex-shrink: 0;
      transition: color 0.15s;
    }
    .login-eye-btn:hover { color: #0284c7; }

    /* Dynamically injected OTP input from auth-client.js */
    #login-otp-group .form-control {
      height: 44px !important;
      border-radius: 12px !important;
      border: 1.5px solid #0284c7 !important;
      font-weight: 700;
      letter-spacing: 2px;
      text-align: center;
    }

    .login-options-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 2px 2px 15px;
      font-size: 12px;
    }
    .remember-label {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      margin: 0;
      cursor: pointer;
      font-weight: 700;
      color: #1e293b;
      user-select: none;
    }
    .remember-chk {
      width: 16px;
      height: 16px;
      accent-color: #0b46c8;
      border-radius: 4px;
      cursor: pointer;
    }
    .forgot-link {
      font-weight: 700;
      color: #0284c7 !important;
      text-decoration: none !important;
      transition: color 0.15s;
    }
    .forgot-link:hover {
      color: #0369a1 !important;
      text-decoration: underline !important;
    }

    /* === Primary 3D Login Button === */
    .btn-login-3d {
      width: 100%;
      height: 46px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.28);
      background: linear-gradient(135deg, #0b46c8 0%, #0284c7 100%);
      color: #ffffff;
      font-size: 15px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      cursor: pointer;
      box-shadow:
        0 12px 24px -6px rgba(11, 70, 200, 0.48),
        inset 0 1.5px 1px rgba(255, 255, 255, 0.45);
      transition: transform 0.16s ease, box-shadow 0.16s ease, filter 0.16s ease;
    }
    .btn-login-3d:hover:not(:disabled) {
      transform: translateY(-1px);
      filter: brightness(1.04);
      box-shadow:
        0 15px 28px -6px rgba(11, 70, 200, 0.56),
        inset 0 1.5px 1px rgba(255, 255, 255, 0.55);
    }
    .btn-login-3d:disabled { opacity: 0.72; cursor: wait; }

    #auth-message:empty { display: none; }
    #auth-message {
      font-size: 12px;
      font-weight: 600;
      border-radius: 11px;
      padding: 8px 12px;
      margin-bottom: 0;
    }

    /* === OR Divider & Secondary Action === */
    .or-divider {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 15px 0 13px;
    }
    .or-divider::before,
    .or-divider::after {
      content: "";
      flex: 1;
      height: 1px;
      background: #d8e3ef;
    }
    .or-badge {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: linear-gradient(145deg, #eef4fb, #dbe6f3);
      color: #334155;
      font-size: 10.5px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: inset 0 1px 1px #ffffff;
    }

    .btn-signup-3d {
      width: 100%;
      height: 44px;
      border-radius: 999px;
      border: 1.5px solid #0b46c8;
      background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
      color: #0b46c8 !important;
      font-size: 14px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-decoration: none !important;
      box-shadow: 0 6px 14px -6px rgba(11, 70, 200, 0.22);
      transition: transform 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
    }
    .btn-signup-3d:hover {
      transform: translateY(-1px);
      background: #eff6ff;
      box-shadow: 0 10px 18px -6px rgba(11, 70, 200, 0.28);
    }

    .login-security-footer {
      margin-top: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-size: 11.5px;
      font-weight: 700;
      color: #15803d;
    }
    .sec-shield-svg {
      width: 17px;
      height: 17px;
      flex-shrink: 0;
    }

    @media (max-width: 960px) {
      .login-left-banner-pane { display: none !important; }
      .login-right-pane {
        flex: 1 1 100% !important;
        width: 100% !important;
        padding: 16px !important;
      }
    }
    @media (max-height: 620px) {
      .login-right-pane { align-items: flex-start; padding-top: 14px; padding-bottom: 14px; }
    }
  </style>`;
}

function renderLoginPageHtml({
  isUserPortal,
  websiteName = 'Easy Recharge Solution',
  hasSideImage = false,
  sideImageEnabled = true,
  popup = null,
}) {
  const safeSiteName = escapeHtml(websiteName || 'Easy Recharge Solution');
  const portalTitle = isUserPortal ? `User Login - ${safeSiteName}` : `Admin Login - ${safeSiteName}`;
  const headingText = isUserPortal ? 'Login to Your Account' : 'Admin Login';
  const forgotHref = isUserPortal ? '/forgot-password' : '/admin/forgot-password';

  const leftBannerHtml = sideImageEnabled
    ? renderLeftBannerPane({ hasSideImage, websiteName })
    : '';

  const signupSectionHtml = isUserPortal
    ? `
      <div class="or-divider"><span class="or-badge">OR</span></div>
      <a href="/signup" class="btn-signup-3d">
        <i class="fa fa-whatsapp" aria-hidden="true"></i>
        <span>Sign Up via WhatsApp OTP (USER)</span>
      </a>`
    : '';

  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${portalTitle}</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  ${renderLoginStyles()}
</head>
<body class="h-100vh custom-page1 login-3d-body">
  <div class="login-split-shell">
    ${leftBannerHtml}

    <main class="login-right-pane${sideImageEnabled ? '' : ' centered-only'}">
      <div class="login-card-3d">
        <div class="login-brand-head">
          <h1 class="login-brand-title">${safeSiteName}</h1>
        </div>

        <div class="login-section-heading">
          <h2>${headingText}</h2>
        </div>

        <form id="login-form">
          <div class="login-field-group input-group">
            <span class="login-field-icon"><i class="fa fa-user" aria-hidden="true"></i></span>
            <input id="login-user-id" type="text" class="login-field-input" placeholder="Mobile Number / User ID" autocomplete="username" maxlength="80" required>
          </div>

          <div class="login-field-group input-group">
            <span class="login-field-icon"><i class="fa fa-lock" aria-hidden="true"></i></span>
            <input id="login-password" type="password" class="login-field-input" placeholder="Password" autocomplete="current-password" maxlength="256" required>
            <button type="button" id="toggle-login-password" class="login-eye-btn" aria-label="Show password" title="Show or hide password">
              <i class="fa fa-eye-slash" aria-hidden="true"></i>
            </button>
          </div>

          <div class="login-options-row">
            <label class="remember-label" for="login-remember-me">
              <input type="checkbox" id="login-remember-me" class="remember-chk">
              <span>Remember Me</span>
            </label>
            <a href="${forgotHref}" class="forgot-link">Forgot Password?</a>
          </div>

          <button type="submit" class="btn-login-3d">
            <i class="fa fa-sign-in" aria-hidden="true"></i>
            <span>Login</span>
          </button>

          <div id="auth-message" role="status" aria-live="polite"></div>
        </form>

        ${signupSectionHtml}

        <div class="login-security-footer">
          <svg class="sec-shield-svg" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#16a34a" d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z"/>
            <path fill="#ffffff" d="M10.5 15.2l-3.2-3.2 1.4-1.4 1.8 1.8 4.8-4.8 1.4 1.4-6.2 6.2z"/>
          </svg>
          <span>Your Data is 100% Secure</span>
        </div>
      </div>
    </main>
  </div>

  ${renderPopupModal(popup)}

  <script src="/assets/js/jquery-3.5.1.min.js"></script>
  <script src="/assets/plugins/bootstrap/js/bootstrap.bundle.min.js"></script>
  <script src="/auth-client.js"></script>
  <script>
    (function () {
      var passInput = document.getElementById('login-password');
      var toggleBtn = document.getElementById('toggle-login-password');
      if (passInput && toggleBtn) {
        toggleBtn.addEventListener('click', function () {
          var isPassword = passInput.type === 'password';
          passInput.type = isPassword ? 'text' : 'password';
          var icon = toggleBtn.querySelector('i');
          if (icon) {
            icon.className = isPassword ? 'fa fa-eye' : 'fa fa-eye-slash';
          }
          toggleBtn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
        });
      }

      var uidInput = document.getElementById('login-user-id');
      var rememberChk = document.getElementById('login-remember-me');
      var loginForm = document.getElementById('login-form');
      var storageKey = 'exchange_remember_uid_${isUserPortal ? 'user' : 'admin'}';

      if (uidInput && rememberChk) {
        try {
          var saved = localStorage.getItem(storageKey);
          if (saved && !uidInput.value) {
            uidInput.value = saved;
            rememberChk.checked = true;
          }
        } catch (_) {}

        if (loginForm) {
          loginForm.addEventListener('submit', function () {
            try {
              if (rememberChk.checked && uidInput.value.trim()) {
                localStorage.setItem(storageKey, uidInput.value.trim());
              } else {
                localStorage.removeItem(storageKey);
              }
            } catch (_) {}
          });
        }
      }

      var modal = document.getElementById('loginNoticeModal');
      var closeBtn = document.getElementById('closeLoginNoticeModal');
      if (modal && closeBtn) {
        closeBtn.addEventListener('click', function () { modal.style.display = 'none'; });
        modal.addEventListener('click', function (e) { if (e.target === modal) modal.style.display = 'none'; });
      }
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  renderLoginPageHtml,
};
