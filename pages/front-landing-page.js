'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { getCachedSetting } = require('../lib/website-settings-cache');
const { listPublicShoppingProducts } = require('../lib/shopping-product-service');

module.exports = function createFrontLandingPage({ db, sendJson }) {
  function stripLapu(text) {
    if (!text) return '';
    return String(text)
      .replace(/\bLAPU\s+Stock\b/gi, 'Recharge Stock')
      .replace(/\bLAPU\b/gi, 'Recharge')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /**
   * Helper: Get current website settings from database
   */
  async function getWebsiteSettings() {
    return getCachedSetting(db, 'front_landing_settings', async () => {
      try {
        const res = await db.query(
          `SELECT website_name, website_tagline, support_phone, support_whatsapp,
                  support_email, office_address, working_hours, footer_about,
                  social_telegram, meta_title, meta_description,
                  whatsapp_group_id, whatsapp_group_no,
                  social_facebook, social_youtube, social_instagram, social_whatsapp_channel,
                  news_ticker, news_ticker_enabled,
                  login_popup_enabled, login_popup_link,
                  dashboard_popup_enabled, dashboard_popup_link,
                  updated_at,
                  (login_popup_image_data IS NOT NULL) AS has_login_popup,
                  (dashboard_popup_image_data IS NOT NULL) AS has_dashboard_popup
           FROM website_settings WHERE id = 1`
        );
        if (res.rows[0]) {
          const r = res.rows[0];
          const hasLoginPopup = Boolean(r.has_login_popup || r.login_popup_image_data);
          const hasDashPopup = Boolean(r.has_dashboard_popup || r.dashboard_popup_image_data);
          return {
            websiteName: stripLapu(r.website_name) || 'Easy Recharge Solution',
            websiteTagline: stripLapu(r.website_tagline) || "India's Leading B2B Multi-Recharge API Platform",
            logoUrl: '/api/logo',
            faviconUrl: '/api/favicon',
            supportPhone: r.support_phone || '+91 93358 19686',
            supportWhatsapp: r.support_whatsapp || '+91 93358 19686',
            supportEmail: r.support_email || 'easyrechargesolution@gmail.com',
            officeAddress: r.office_address || 'Meerapur, Prayagraj, Uttar Pradesh, India',
            workingHours: r.working_hours || '24x7 Customer & API Support',
            footerAbout: stripLapu(r.footer_about) || 'Empowering telecom retailers and API partners across India with lightning-fast multi-recharge services, unified prepaid wallet, and bank-grade APIs.',
            whatsappGroupId: r.whatsapp_group_id || '',
            whatsappGroupNo: r.whatsapp_group_no || '',
            socialFacebook: r.social_facebook || '',
            socialYoutube: r.social_youtube || '',
            socialTelegram: r.social_telegram || '',
            socialInstagram: r.social_instagram || '',
            socialWhatsappChannel: r.social_whatsapp_channel || '',
            metaTitle: stripLapu(r.meta_title) || 'Easy Recharge Solution | B2B Multi-Recharge API Platform',
            metaDescription: stripLapu(r.meta_description) || 'Instant Mobile, DTH & Utility Recharge API Platform with 99.99% uptime.',
            newsTicker: stripLapu(r.news_ticker) || 'Welcome to Easy Recharge Solution - India\'s premier B2B multi-recharge trading platform.',
            newsTickerEnabled: r.news_ticker_enabled !== false,
            hasPopup: Boolean(hasLoginPopup || hasDashPopup),
            popupEnabled: Boolean((hasLoginPopup || hasDashPopup) && (r.login_popup_enabled === true || r.dashboard_popup_enabled === true || (r.login_popup_enabled !== false && r.dashboard_popup_enabled !== false))),
            popupLink: r.login_popup_link || r.dashboard_popup_link || '',
            popupSrc: hasLoginPopup ? '/api/login-popup-image' : '/api/dashboard-popup-image',
            popupUpdatedAt: r.updated_at ? String(r.updated_at) : String(Date.now()),
          };
        }
      } catch (_) {}
      return {
        websiteName: 'Easy Recharge Solution',
        websiteTagline: "India's Leading B2B Multi-Recharge API Platform",
        logoUrl: '/api/logo',
        faviconUrl: '/api/favicon',
        supportPhone: '+91 93358 19686',
        supportWhatsapp: '+91 93358 19686',
        supportEmail: 'easyrechargesolution@gmail.com',
        officeAddress: 'Meerapur, Prayagraj, Uttar Pradesh, India',
        workingHours: '24x7 Customer & API Support',
        footerAbout: 'Empowering telecom retailers and API partners across India with lightning-fast multi-recharge services, unified prepaid wallet, and bank-grade APIs.',
        socialTelegram: '',
        metaTitle: 'Easy Recharge Solution | B2B Multi-Recharge API Platform',
        metaDescription: 'Instant Mobile, DTH & Utility Recharge API Platform with 99.99% uptime.',
        newsTicker: 'Welcome to Easy Recharge Solution - India\'s premier B2B multi-recharge trading platform.',
        newsTickerEnabled: true,
        hasPopup: false,
        popupEnabled: false,
        popupLink: '',
        popupSrc: '/api/login-popup-image',
        popupUpdatedAt: String(Date.now()),
      };
    }, 30_000);
  }

  /**
   * Render HTML Front Landing Page with Aurora Luxe 3D Theme, Top Service Dock,
   * Inline Recharge Workspace (for logged-in USER), and E-Commerce Storefront.
   */
  async function sendFrontLandingPage(request, response, initialPage = 'home', session = null, searchParams = null) {
    const s = await getWebsiteSettings();
    const cleanWhatsapp = s.supportWhatsapp.replace(/\D/g, '');
    const cleanPhone = s.supportPhone.replace(/\D/g, '');
    const validInitial = ['home', 'about', 'contact', 'terms'].includes(initialPage) ? initialPage : 'home';

    const isUserLoggedIn = Boolean(session && session.id && session.role === 'user');
    const requestedService = searchParams
      ? String(searchParams.get('service') || '').trim().toLowerCase()
      : '';

    let walletMinor = 0n;
    let dbOperators = [];
    const storeProducts = await listPublicShoppingProducts(db).catch(() => []);
    const storeCatsMap = new Map();
    const storeTypesSet = new Set();
    for (const prod of storeProducts) {
      if (!storeCatsMap.has(prod.categoryKey)) {
        storeCatsMap.set(prod.categoryKey, prod.category);
      }
      const subT = String(prod.subCategory || prod.category || '').trim();
      if (subT) storeTypesSet.add(subT);
    }
    const storeCategoryTabsHtml = Array.from(storeCatsMap.entries()).map(([k, lbl]) => (
      `<button type="button" class="ecom-cat-btn" data-cat="${escapeHtml(k)}">${escapeHtml(lbl)}</button>`
    )).join('');
    const storeTypeOptsHtml = Array.from(storeTypesSet).sort().map((t) => (
      `<option value="${escapeHtml(t.toLowerCase())}">${escapeHtml(t)}</option>`
    )).join('');

    const storeProductsHtml = storeProducts.length === 0
      ? `<div style="grid-column:1 / -1;text-align:center;padding:34px 18px;background:#ffffff;border:1.5px dashed #cbd5e1;border-radius:16px;">
           <i class="fa fa-shopping-bag" style="font-size:30px;color:#0284c7;margin-bottom:8px;"></i>
           <h3 style="margin:0 0 4px;font-size:16px;color:#0f172a;">Store Products Coming Soon</h3>
           <p style="margin:0;font-size:12.5px;color:#64748b;font-weight:600;">No products published yet. Admin can add products from <strong>Shopping &rarr; Add product</strong>.</p>
         </div>`
      : storeProducts.map((p) => {
          const detailJson = escapeHtml(JSON.stringify(p));
          const cbLabel = Number(p.cashbackFormatted || 0) > 0
            ? `<span class="ecom-cb-badge">+&#8377;${escapeHtml(p.cashbackFormatted)} Cashback</span>`
            : '';
          const offLabel = p.discountPercent > 0
            ? `<span class="ecom-off-badge">${p.discountPercent}% OFF</span>`
            : '';
          const promoLabel = p.badgeText
            ? `<span style="position:absolute;bottom:8px;left:10px;background:rgba(15,23,42,0.85);color:#fff;font-size:10px;font-weight:800;padding:2px 8px;border-radius:999px;">${escapeHtml(p.badgeText)}</span>`
            : '';
          const mediaHtml = p.imageSrc
            ? `<img src="${escapeHtml(p.imageSrc)}" alt="${escapeHtml(p.name)}" style="width:100%;height:100%;object-fit:cover;display:block;transition:transform 0.35s ease;">`
            : `<svg width="78" height="78" viewBox="0 0 64 64" fill="none"><rect x="12" y="14" width="40" height="36" rx="8" fill="#E0F2FE" stroke="#0284C7" stroke-width="3"/><path d="M22 30H42M32 22V38" stroke="#0284C7" stroke-width="3" stroke-linecap="round"/></svg>`;
          const stockNote = p.stockQty > 0
            ? `<span style="color:#059669;font-size:10.5px;font-weight:800;">${p.isFreeDelivery ? 'Free Delivery' : `Delivery &#8377;${escapeHtml(p.deliveryChargeFormatted)}`}</span>`
            : `<span style="color:#DC2626;font-size:10.5px;font-weight:800;">Out of Stock</span>`;
          return `
            <article class="ecom-card"
                     data-cat="${escapeHtml(p.categoryKey)}"
                     data-type="${escapeHtml(String(p.subCategory || p.category || '').toLowerCase())}"
                     data-price="${Number(p.salePriceRupees || 0)}"
                     data-discount="${Number(p.discountPercent || 0)}"
                     data-rating="${Number(p.rating || 0)}"
                     data-free-del="${p.isFreeDelivery ? '1' : '0'}"
                     data-cb="${Number(p.cashbackFormatted || 0) > 0 ? '1' : '0'}"
                     data-search="${escapeHtml(`${p.name} ${p.brand} ${p.category} ${p.subCategory} ${p.badgeText}`.toLowerCase())}">
              <div class="ecom-media" style="background:linear-gradient(145deg,#F8FAFC,#EEF2FF);cursor:pointer;" data-view-product="${detailJson}">
                ${offLabel}
                ${cbLabel}
                ${promoLabel}
                ${mediaHtml}
              </div>
              <div class="ecom-body">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <span class="ecom-cat-tag">${escapeHtml(p.category)}${p.brand ? ` &bull; ${escapeHtml(p.brand)}` : ''}</span>
                  ${stockNote}
                </div>
                <h3 class="ecom-title" style="cursor:pointer;" data-view-product="${detailJson}">${escapeHtml(p.name)}</h3>
                <div class="ecom-rating"><i class="fa fa-star"></i> ${escapeHtml(p.rating)} (${Number(p.reviewCount || 0)} Reviews)</div>
                <div class="ecom-price-row">
                  <span class="ecom-price">&#8377;${escapeHtml(p.salePriceFormatted)}</span>
                  ${p.mrpRupees > p.salePriceRupees ? `<span class="ecom-mrp">&#8377;${escapeHtml(p.mrpFormatted)}</span>` : ''}
                </div>
                <div class="ecom-actions">
                  <button type="button" class="ecom-buy-btn" data-buy="${escapeHtml(p.name)}"${p.stockQty <= 0 ? ' disabled style="opacity:0.55;cursor:not-allowed;"' : ''}>${p.stockQty > 0 ? 'Buy Now' : 'Sold Out'}</button>
                  <button type="button" class="ecom-cart-btn" data-view-product="${detailJson}" title="View Full Details" aria-label="View Details"><i class="fa fa-eye"></i></button>
                  <button type="button" class="ecom-cart-btn" data-add-cart="${escapeHtml(p.name)}" aria-label="Add to Cart"${p.stockQty <= 0 ? ' disabled' : ''}><i class="fa fa-cart-plus"></i></button>
                </div>
              </div>
            </article>`;
        }).join('');
    if (isUserLoggedIn) {
      try {
        const [walRes, opRes] = await Promise.all([
          db.query("SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1", [session.id]),
          db.query(
            `SELECT operator_name, operator_code, service_type
             FROM operator_definitions
             WHERE deleted_at IS NULL AND status = 'active'
             ORDER BY operator_name ASC`,
          ),
        ]);
        walletMinor = BigInt(walRes.rows[0]?.balance_minor || 0);
        dbOperators = opRes.rows || [];
      } catch (_) {}
    }
    const walletRupees = `${(walletMinor / 100n).toString()}.${String((walletMinor < 0n ? -walletMinor : walletMinor) % 100n).padStart(2, '0')}`;
    const userSessionMeta = isUserLoggedIn
      ? {
          loggedIn: true,
          userId: session.username || '',
          name: session.name || `User ${session.username || ''}`,
          userType: session.userType || 'USER',
          walletFormatted: walletRupees,
          initialService: requestedService,
          operators: dbOperators.map((o) => ({
            name: o.operator_name,
            code: o.operator_code,
            serviceType: o.service_type,
          })),
        }
      : { loggedIn: false, initialService: requestedService, operators: [] };

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(s.metaTitle)}</title>
  <meta name="description" content="${escapeHtml(s.metaDescription)}">
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=Outfit:wght@600;700;800;900&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <link rel="stylesheet" href="/assets/plugins/web-fonts/icons.css">
  <link rel="stylesheet" href="/assets/plugins/web-fonts/font-awesome/font-awesome.min.css">
  <style>
    :root {
      /* Aurora Prism Luxe Theme: Midnight Obsidian-Plum + Luminous Aqua-Cyan + Royal Violet-Rose */
      --saffron-main: #06B6D4;
      --saffron-dark: #0284C7;
      --saffron-light: #22D3EE;
      --saffron-subtle: #E0F7FA;
      --saffron-glow: rgba(6, 182, 212, 0.34);

      --brand-indigo: #7C3AED;
      --brand-indigo-dark: #5B21B6;
      --brand-coral: #EC4899;
      --brand-coral-dark: #DB2777;
      --brand-gold: #F59E0B;

      --navy-dark: #090D1A;
      --navy-card: #12102C;
      --navy-surface: #1E1648;
      --navy-light: #312E81;

      --text-heading: #090D1A;
      --text-body: #334155;
      --text-muted: #64748B;
      --text-light: #F8FAFC;

      --bg-page: #EEF3FB;
      --bg-white: #FFFFFF;
      --border-light: rgba(124, 58, 237, 0.16);
      --border-card: #DCE6F4;

      --gold-accent: #F59E0B;
      --green-accent: #10B981;

      --shadow-soft: 0 14px 32px -12px rgba(14, 24, 62, 0.14), 0 4px 12px rgba(6, 182, 212, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.9);
      --shadow-hover: 0 26px 50px -14px rgba(124, 58, 237, 0.25), 0 12px 24px -8px rgba(6, 182, 212, 0.22);
      --radius-sm: 10px;
      --radius-md: 15px;
      --radius-lg: 22px;
      --radius-pill: 9999px;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      background-color: var(--bg-page);
      color: var(--text-body);
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      overflow-x: hidden;
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }

    h1, h2, h3, h4, h5, h6 {
      font-family: 'Outfit', 'Plus Jakarta Sans', sans-serif;
      color: var(--text-heading);
      font-weight: 800;
      letter-spacing: -0.025em;
      line-height: 1.25;
    }

    a {
      text-decoration: none;
      color: inherit;
      transition: all 0.25s ease;
    }

    /* Top Utility Bar (No Live News Ticker — Clean Support + Stylish 3D Digital Clock) */
    .topbar {
      background: linear-gradient(90deg, #070B14 0%, #151034 55%, #0A2E46 100%);
      color: #FFFFFF;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 0;
      position: relative;
      z-index: 1001;
      border-bottom: 1px solid rgba(34, 211, 238, 0.22);
      box-shadow: 0 4px 14px rgba(7, 11, 20, 0.35);
    }
    .topbar-container {
      max-width: 1360px;
      margin: 0 auto;
      padding: 0 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }
    .topbar-support-row {
      display: flex;
      align-items: center;
      gap: 16px;
      white-space: nowrap;
    }
    .topbar-right {
      display: flex;
      align-items: center;
      gap: 12px;
      white-space: nowrap;
      margin-left: auto;
    }
    .topbar-clock-wrap {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: linear-gradient(145deg, rgba(9, 13, 26, 0.94) 0%, rgba(30, 27, 75, 0.92) 100%);
      border: 1px solid rgba(34, 211, 238, 0.55);
      padding: 4px 12px;
      border-radius: 999px;
      font-family: 'Outfit', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      box-shadow:
        0 0 18px -4px rgba(6, 182, 212, 0.45),
        inset 0 1px 1px rgba(255, 255, 255, 0.22),
        inset 0 -2px 5px rgba(0, 0, 0, 0.45);
    }
    .clock-live-pulse {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #22D3EE;
      box-shadow: 0 0 10px #22D3EE;
      animation: pulseGreen 1.4s infinite;
      flex-shrink: 0;
    }
    .clock-digits {
      font-size: 13.5px;
      font-weight: 900;
      letter-spacing: 0.9px;
      background: linear-gradient(90deg, #FFFFFF 0%, #67E8F9 60%, #F472B6 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      text-shadow: 0 0 12px rgba(34, 211, 238, 0.25);
    }
    .clock-tz-pill {
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.4px;
      padding: 2px 7px;
      border-radius: 999px;
      background: linear-gradient(135deg, rgba(6, 182, 212, 0.24), rgba(124, 58, 237, 0.34));
      border: 1px solid rgba(103, 232, 249, 0.35);
      color: #A5F3FC;
    }
    .topbar-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #E2E8F0;
      opacity: 0.95;
    }
    .topbar-link:hover {
      opacity: 1;
      text-decoration: underline;
    }

    /* Main Navigation Header */
    .navbar {
      position: sticky;
      top: 0;
      z-index: 1000;
      background: rgba(255, 255, 255, 0.95);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border-light);
      padding: 10px 0;
      transition: all 0.3s ease;
    }
    .navbar.scrolled {
      padding: 8px 0;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
    }
    .nav-container {
      max-width: 1300px;
      margin: 0 auto;
      padding: 0 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }
    .nav-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 900;
      font-size: 20px;
      color: var(--navy-dark);
      letter-spacing: -0.02em;
    }
    .nav-logo-img {
      height: 58px;
      max-height: 64px;
      max-width: 260px;
      object-fit: contain;
      border-radius: 8px;
      display: block;
      transition: transform 0.25s ease;
    }
    .nav-logo-img:hover {
      transform: scale(1.02);
    }
    .nav-logo-badge {
      width: 40px;
      height: 40px;
      background: linear-gradient(135deg, var(--saffron-main), var(--saffron-dark));
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #FFFFFF;
      font-size: 20px;
      box-shadow: 0 4px 12px var(--saffron-glow);
    }
    .nav-brand-text {
      display: flex;
      flex-direction: column;
    }
    .nav-brand-title {
      font-weight: 900;
      font-size: 21px;
      color: var(--navy-dark);
      line-height: 1.1;
    }
    .nav-brand-sub {
      font-size: 11px;
      font-weight: 700;
      color: var(--saffron-main);
      text-transform: uppercase;
      letter-spacing: 0.8px;
    }

    /* Nav Links (Tabs) */
    .nav-menu {
      display: flex;
      align-items: center;
      gap: 8px;
      list-style: none;
    }
    .nav-item {
      position: relative;
    }
    .nav-link {
      padding: 8px 18px;
      font-size: 14.5px;
      font-weight: 700;
      color: var(--navy-dark);
      border-radius: var(--radius-pill);
      transition: all 0.25s ease;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .nav-link:hover {
      color: var(--saffron-main);
      background-color: var(--saffron-subtle);
    }
    .nav-link.active {
      background: linear-gradient(135deg, var(--saffron-main), var(--saffron-dark));
      color: #FFFFFF !important;
      box-shadow: 0 4px 16px var(--saffron-glow);
    }

    .nav-actions {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 9px;
      font-size: 14.5px;
      font-weight: 800;
      border-radius: var(--radius-pill);
      padding: 10px 24px;
      cursor: pointer;
      border: none;
      outline: none;
      transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
      letter-spacing: -0.01em;
      white-space: nowrap;
    }
    .btn-saffron {
      background: linear-gradient(135deg, #06B6D4 0%, #0284C7 55%, #4F46E5 100%);
      color: #FFFFFF;
      box-shadow: 0 8px 22px -4px rgba(6, 182, 212, 0.42), inset 0 1px 1px rgba(255, 255, 255, 0.45);
    }
    .btn-saffron:hover {
      background: linear-gradient(135deg, #22D3EE 0%, #0EA5E9 55%, #6366F1 100%);
      transform: translateY(-2px) scale(1.015);
      box-shadow: 0 14px 28px -4px rgba(6, 182, 212, 0.52);
      color: #FFFFFF;
    }
    .btn-coral {
      background: linear-gradient(135deg, #EC4899 0%, #7C3AED 100%);
      color: #FFFFFF;
      box-shadow: 0 8px 22px -4px rgba(236, 72, 153, 0.42), inset 0 1px 1px rgba(255, 255, 255, 0.4);
    }
    .btn-coral:hover {
      background: linear-gradient(135deg, #F472B6 0%, #8B5CF6 100%);
      transform: translateY(-2px) scale(1.015);
      color: #FFFFFF;
    }
    .btn-indigo {
      background: linear-gradient(135deg, #7C3AED 0%, #4F46E5 100%);
      color: #FFFFFF;
      box-shadow: 0 8px 20px -4px rgba(124, 58, 237, 0.36);
    }
    .btn-indigo:hover {
      background: linear-gradient(135deg, #8B5CF6 0%, #6366F1 100%);
      transform: translateY(-2px);
      color: #FFFFFF;
    }
    .btn-navy {
      background: var(--navy-dark);
      color: #FFFFFF;
      box-shadow: 0 6px 20px rgba(11, 19, 43, 0.2);
    }
    .btn-navy:hover {
      background: #17224D;
      transform: translateY(-2px);
      box-shadow: 0 10px 25px rgba(11, 19, 43, 0.3);
      color: #FFFFFF;
    }
    .btn-outline-saffron {
      background: transparent;
      color: var(--saffron-main);
      border: 2px solid var(--saffron-main);
    }
    .btn-outline-saffron:hover {
      background: var(--saffron-main);
      color: #FFFFFF;
      transform: translateY(-2px);
    }
    .btn-sm {
      padding: 8px 18px;
      font-size: 13.5px;
    }
    .btn-lg {
      padding: 14px 34px;
      font-size: 16px;
    }

    /* Mobile Hamburger */
    .mobile-toggle {
      display: none;
      background: none;
      border: none;
      font-size: 22px;
      color: var(--navy-dark);
      cursor: pointer;
      padding: 6px;
    }

    /* Main Container & View Sections (Visible by default via server active-view) */
    .main-wrapper {
      min-height: 80vh;
      display: block;
      width: 100%;
    }
    .page-view {
      display: none;
      width: 100%;
    }
    .page-view.active-view {
      display: block !important;
      opacity: 1 !important;
      visibility: visible !important;
    }

    /* ========================================================
       3D KEYFRAME ANIMATIONS & AURORA LUXE HOME STYLES
       ======================================================== */
    @keyframes auroraFloatA {
      0% { transform: translate3d(0, 0, 0) scale(1); }
      50% { transform: translate3d(40px, -18px, 0) scale(1.12); }
      100% { transform: translate3d(-20px, 14px, 0) scale(0.96); }
    }
    @keyframes auroraFloatB {
      0% { transform: translate3d(0, 0, 0) scale(1); }
      50% { transform: translate3d(-35px, 20px, 0) scale(1.15); }
      100% { transform: translate3d(25px, -10px, 0) scale(0.95); }
    }
    @keyframes productFloat {
      0%, 100% { transform: translateY(0px) scale(1); }
      50% { transform: translateY(-6px) scale(1.04); }
    }
    @keyframes sheenSweep {
      0% { transform: translateX(-140%) skewX(-22deg); }
      100% { transform: translateX(240%) skewX(-22deg); }
    }
    @keyframes activeGlowPulse {
      0%, 100% { box-shadow: 0 12px 24px -6px rgba(6, 182, 212, 0.55), 0 0 0 0 rgba(34, 211, 238, 0.45); }
      50% { box-shadow: 0 16px 30px -6px rgba(124, 58, 237, 0.55), 0 0 0 5px rgba(34, 211, 238, 0); }
    }
    @keyframes cartPop {
      0% { transform: scale(1); }
      45% { transform: scale(1.25); }
      100% { transform: scale(1); }
    }

    .top-services-band {
      background: linear-gradient(135deg, #090D1A 0%, #17123B 50%, #0B3556 100%);
      padding: 13px 0 16px;
      border-bottom: 2px solid rgba(34, 211, 238, 0.55);
      box-shadow: 0 16px 36px -14px rgba(9, 13, 26, 0.55);
      position: relative;
      overflow: hidden;
      perspective: 1100px;
    }
    .top-services-band::before,
    .top-services-band::after {
      content: '';
      position: absolute;
      border-radius: 50%;
      filter: blur(42px);
      pointer-events: none;
      opacity: 0.42;
    }
    .top-services-band::before {
      width: 280px;
      height: 280px;
      top: -120px;
      left: 6%;
      background: radial-gradient(circle, #06B6D4, transparent 70%);
      animation: auroraFloatA 11s ease-in-out infinite alternate;
    }
    .top-services-band::after {
      width: 320px;
      height: 320px;
      bottom: -150px;
      right: 8%;
      background: radial-gradient(circle, #EC4899, #7C3AED 55%, transparent 72%);
      animation: auroraFloatB 13s ease-in-out infinite alternate;
    }
    .top-services-inner {
      max-width: 1360px;
      margin: 0 auto;
      padding: 0 16px;
      position: relative;
      z-index: 2;
    }
    .top-services-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .top-services-kicker {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: #67E8F9;
      font-size: 11.5px;
      font-weight: 800;
      letter-spacing: 0.7px;
      text-transform: uppercase;
    }
    .top-services-note {
      color: #E2E8F0;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .bill-items-dock {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 8px;
      transform-style: preserve-3d;
    }
    .bill-service-btn {
      position: relative;
      overflow: hidden;
      background: linear-gradient(160deg, var(--svc-tint, rgba(255, 255, 255, 0.14)) 0%, rgba(15, 23, 42, 0.58) 100%);
      border: 1px solid var(--svc-border, rgba(255, 255, 255, 0.25));
      border-top-color: rgba(255, 255, 255, 0.45);
      border-radius: 15px;
      padding: 10px 5px 8px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      color: #FFFFFF;
      cursor: pointer;
      transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.28s ease, border-color 0.28s ease, background 0.28s ease;
      text-align: center;
      backdrop-filter: blur(10px);
      box-shadow: 0 10px 20px -10px rgba(0, 0, 0, 0.65), 0 0 14px -6px var(--svc-glow, rgba(34, 211, 238, 0.35)), inset 0 1px 0 rgba(255, 255, 255, 0.32);
    }
    .bill-service-btn::after {
      content: '';
      position: absolute;
      inset: 0;
      width: 45%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.38), transparent);
      transform: translateX(-160%) skewX(-22deg);
      pointer-events: none;
    }
    .bill-service-btn:hover::after {
      animation: sheenSweep 0.75s ease forwards;
    }
    .bill-service-btn:hover {
      background: linear-gradient(155deg, var(--svc-tint, rgba(34, 211, 238, 0.35)) 0%, rgba(15, 23, 42, 0.42) 100%);
      border-color: #FFFFFF;
      transform: translateY(-6px) rotateX(8deg) scale(1.04);
      box-shadow: 0 16px 28px -8px var(--svc-glow, rgba(6, 182, 212, 0.55)), inset 0 1px 1px rgba(255, 255, 255, 0.5);
      color: #FFFFFF;
    }
    .bill-service-btn.active {
      background: var(--svc-grad, linear-gradient(145deg, #06B6D4 0%, #4F46E5 100%));
      border-color: rgba(255, 255, 255, 0.85);
      color: #FFFFFF;
      transform: translateY(-5px) scale(1.03);
      box-shadow: 0 16px 30px -6px var(--svc-glow, rgba(6, 182, 212, 0.65)), inset 0 1px 1px rgba(255, 255, 255, 0.55);
    }
    .bill-service-ico {
      width: 38px;
      height: 38px;
      border-radius: 12px;
      background: var(--svc-grad, linear-gradient(135deg, #06B6D4, #2563EB));
      box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.55), 0 6px 14px -3px var(--svc-glow, rgba(6, 182, 212, 0.5));
      display: flex;
      align-items: center;
      justify-content: center;
      color: #FFFFFF;
      transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    .bill-service-ico svg {
      width: 20px;
      height: 20px;
      display: block;
    }
    .bill-service-btn:hover .bill-service-ico {
      transform: translateY(-2px) scale(1.12);
    }
    .bill-service-btn.active .bill-service-ico {
      background: rgba(255, 255, 255, 0.24);
      box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.65), 0 4px 12px rgba(0, 0, 0, 0.22);
      animation: productFloat 2.4s ease-in-out infinite;
    }
    .bill-service-name {
      font-size: 11px;
      font-weight: 800;
      line-height: 1.1;
      letter-spacing: 0.1px;
    }
      font-weight: 500;
      line-height: 1.65;
      max-width: 580px;
    }
    .hero-cta-group {
      display: flex;
      flex-wrap: wrap;
      gap: 15px;
      margin-bottom: 40px;
    }
    .hero-badges-row {
      display: flex;
      flex-wrap: wrap;
      gap: 25px;
      border-top: 1px solid var(--border-light);
      padding-top: 25px;
    }
    .hero-badge-item {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .hero-badge-icon {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: var(--saffron-subtle);
      color: var(--saffron-main);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
    }
    .hero-badge-val {
      font-weight: 800;
      color: var(--navy-dark);
      font-size: 15px;
      line-height: 1.1;
    }
    .hero-badge-label {
      font-size: 12px;
      color: var(--text-muted);
      font-weight: 600;
    }

    /* Hero Live Exchange Card */
    .hero-card {
      background: var(--navy-dark);
      border-radius: var(--radius-lg);
      padding: 30px;
      color: #FFFFFF;
      box-shadow: 0 25px 60px -15px rgba(11, 19, 43, 0.4), 0 0 0 1px rgba(255, 107, 0, 0.2);
      position: relative;
    }
    .hero-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      padding-bottom: 18px;
      margin-bottom: 20px;
    }
    .hero-card-title {
      font-size: 17px;
      font-weight: 800;
      color: #FFFFFF;
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .live-dot {
      width: 9px;
      height: 9px;
      background-color: #10B981;
      border-radius: 50%;
      box-shadow: 0 0 10px #10B981;
      animation: pulseGreen 2s infinite;
    }
    @keyframes pulseGreen {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(1.2); }
    }
    .live-feed-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .live-feed-item {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: var(--radius-md);
      padding: 14px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      transition: all 0.25s ease;
    }
    .live-feed-item:hover {
      background: rgba(255, 107, 0, 0.1);
      border-color: rgba(255, 107, 0, 0.3);
      transform: translateX(4px);
    }
    .feed-op-logo {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: var(--navy-surface);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 13px;
      color: #FFFFFF;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    .feed-details {
      flex: 1;
      margin: 0 14px;
    }
    .feed-title {
      font-weight: 800;
      font-size: 14px;
      color: #FFFFFF;
    }
    .feed-sub {
      font-size: 11.5px;
      color: #94A3B8;
      font-weight: 600;
    }
    .feed-right {
      text-align: right;
    }
    .feed-amt {
      font-weight: 900;
      font-size: 16px;
      color: #F8FAFC;
    }
    .feed-margin-badge {
      display: inline-block;
      background: rgba(16, 185, 129, 0.2);
      color: #34D399;
      font-size: 11px;
      font-weight: 800;
      padding: 2px 7px;
      border-radius: var(--radius-pill);
    }

    /* Section Utilities */
    .section-py {
      padding: 44px 0;
    }
    .section-container {
      max-width: 1340px;
      margin: 0 auto;
      padding: 0 18px;
    }
    .section-header {
      text-align: center;
      max-width: 720px;
      margin: 0 auto 28px;
    }
    .section-tag {
      display: inline-block;
      color: #0F766E;
      background: #CCFBF1;
      border: 1px solid rgba(13, 148, 136, 0.25);
      font-size: 11.5px;
      font-weight: 800;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      padding: 4px 14px;
      border-radius: var(--radius-pill);
      margin-bottom: 10px;
    }
    .section-title {
      font-size: 32px;
      font-weight: 900;
      color: var(--navy-dark);
      margin-bottom: 8px;
    }
    .section-desc {
      font-size: 15px;
      color: var(--text-muted);
      font-weight: 500;
    }

    /* E-Commerce 3D Storefront ("Shop & Earn Cashback") */
    .ecom-section {
      padding: 18px 0 36px;
      background: radial-gradient(circle at 8% 12%, rgba(6, 182, 212, 0.08), transparent 45%),
                  radial-gradient(circle at 92% 18%, rgba(236, 72, 153, 0.08), transparent 45%),
                  linear-gradient(180deg, #F5F8FE 0%, #FFFFFF 100%);
      border-bottom: 1px solid var(--border-card);
      perspective: 1200px;
    }
    .ecom-header-compact {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .ecom-title-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .ecom-title-inline {
      font-size: 23px;
      font-weight: 900;
      color: var(--navy-dark);
      margin: 0;
    }
    .ecom-title-grad {
      background: linear-gradient(135deg, #0284C7 0%, #7C3AED 60%, #EC4899 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .ecom-top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .ecom-small-filter {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      background: #FFFFFF;
      border: 1px solid #DCE6F4;
      border-radius: 12px;
      padding: 7px 10px;
      margin-bottom: 14px;
      box-shadow: 0 4px 12px -6px rgba(15, 23, 42, 0.12);
    }
    .ecom-flt-input, .ecom-flt-select {
      height: 31px;
      border: 1px solid #CBD5E1;
      border-radius: 8px;
      padding: 0 10px;
      font-size: 12px;
      font-weight: 700;
      color: #0F172A;
      background: #F8FAFC;
      outline: none;
    }
    .ecom-flt-input:focus, .ecom-flt-select:focus {
      border-color: var(--saffron-main);
      background: #FFFFFF;
    }
    .ecom-flt-input { flex: 1 1 180px; min-width: 150px; }
    .ecom-flt-select { flex: 0 1 auto; min-width: 125px; }
    .ecom-cat-pills {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }
    .ecom-cat-btn {
      border: 1px solid #D3DFEF;
      background: linear-gradient(180deg, #FFFFFF 0%, #F1F6FD 100%);
      color: #334155;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      box-shadow: 0 3px 8px -4px rgba(15, 23, 42, 0.14), inset 0 1px 0 #FFFFFF;
      transition: all 0.22s ease;
    }
    .ecom-cat-btn:hover {
      border-color: var(--brand-indigo);
      color: var(--brand-indigo);
      transform: translateY(-1px);
    }
    .ecom-cat-btn.active {
      background: linear-gradient(135deg, #7C3AED 0%, #4F46E5 55%, #06B6D4 125%);
      border-color: transparent;
      color: #FFFFFF;
      box-shadow: 0 8px 18px -5px rgba(124, 58, 237, 0.45);
    }
    .ecom-cart-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: linear-gradient(135deg, #FFF1F2 0%, #FCE7F3 100%);
      border: 1px solid #FBCFE8;
      color: #BE185D;
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 12.5px;
      font-weight: 800;
      box-shadow: 0 6px 14px -6px rgba(236, 72, 153, 0.3);
      transition: transform 0.2s ease;
    }
    .ecom-cart-pill.bump { animation: cartPop 0.35s ease; }
    .ecom-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
      transform-style: preserve-3d;
    }
    .ecom-card {
      position: relative;
      background: linear-gradient(165deg, #FFFFFF 0%, #F7FAFF 100%);
      border: 1px solid rgba(255, 255, 255, 0.95);
      border-radius: 18px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      box-shadow:
        0 14px 30px -12px rgba(15, 23, 42, 0.16),
        0 4px 10px -4px rgba(124, 58, 237, 0.08),
        inset 0 2px 1px rgba(255, 255, 255, 1),
        0 0 0 1px rgba(214, 226, 244, 0.9);
      transition: transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.32s ease;
      transform-style: preserve-3d;
    }
    .ecom-card::before {
      content: '';
      position: absolute;
      inset: 0;
      width: 40%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
      transform: translateX(-160%) skewX(-22deg);
      z-index: 3;
      pointer-events: none;
    }
    .ecom-card:hover::before { animation: sheenSweep 0.85s ease forwards; }
    .ecom-card:hover {
      transform: translateY(-9px) rotateX(4deg) scale(1.015);
      box-shadow:
        0 26px 46px -14px rgba(15, 23, 42, 0.24),
        0 10px 24px -8px rgba(6, 182, 212, 0.28),
        0 0 0 1.5px rgba(6, 182, 212, 0.55);
    }
    .ecom-media {
      position: relative;
      height: 176px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      overflow: hidden;
    }
    .ecom-card:hover .ecom-media img {
      transform: scale(1.06);
    }
    .ecom-media svg {
      filter: drop-shadow(0 12px 16px rgba(15, 23, 42, 0.18));
      transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    .ecom-card:hover .ecom-media svg {
      animation: productFloat 2.2s ease-in-out infinite;
    }
    .ecom-off-badge {
      position: absolute;
      top: 10px;
      left: 10px;
      background: linear-gradient(135deg, #EC4899, #7C3AED);
      color: #FFFFFF;
      font-size: 10.5px;
      font-weight: 800;
      padding: 3px 10px;
      border-radius: 999px;
      box-shadow: 0 5px 12px rgba(236, 72, 153, 0.38);
      z-index: 2;
    }
    .ecom-cb-badge {
      position: absolute;
      bottom: 8px;
      right: 10px;
      background: rgba(9, 13, 26, 0.88);
      border: 1px solid rgba(34, 211, 238, 0.4);
      color: #67E8F9;
      font-size: 10px;
      font-weight: 800;
      padding: 3px 9px;
      border-radius: 999px;
      z-index: 2;
    }
    .ecom-body {
      padding: 11px 14px 13px;
      display: flex;
      flex-direction: column;
      flex: 1;
    }
    .ecom-cat-tag {
      font-size: 10px;
      font-weight: 800;
      color: var(--brand-indigo);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 2px;
    }
    .ecom-title {
      font-size: 14px;
      font-weight: 800;
      color: #090D1A;
      margin-bottom: 5px;
      line-height: 1.28;
    }
    .ecom-rating {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11.5px;
      font-weight: 700;
      color: #475569;
      margin-bottom: 7px;
    }
    .ecom-rating i { color: #F59E0B; }
    .ecom-price-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
      margin-top: auto;
      margin-bottom: 9px;
    }
    .ecom-price {
      font-size: 18px;
      font-weight: 900;
      color: #090D1A;
      font-family: 'Outfit', sans-serif;
    }
    .ecom-mrp {
      font-size: 12px;
      color: #94A3B8;
      text-decoration: line-through;
      font-weight: 600;
    }
    .ecom-actions {
      display: flex;
      gap: 7px;
    }
    .ecom-buy-btn {
      flex: 1;
      border: none;
      border-radius: 10px;
      padding: 8px 10px;
      background: linear-gradient(135deg, #06B6D4 0%, #0284C7 55%, #4F46E5 100%);
      color: #FFFFFF;
      font-size: 12.5px;
      font-weight: 800;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      box-shadow: 0 6px 14px -4px rgba(6, 182, 212, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.4);
      transition: transform 0.18s ease, box-shadow 0.18s ease;
    }
    .ecom-buy-btn:hover {
      transform: translateY(-1px);
      box-shadow: 0 10px 18px -4px rgba(79, 70, 229, 0.48);
    }
    .ecom-cart-btn {
      border: 1px solid #CBD5E1;
      background: linear-gradient(180deg, #FFFFFF, #F1F5F9);
      color: #090D1A;
      border-radius: 10px;
      padding: 8px 11px;
      font-size: 12.5px;
      font-weight: 800;
      cursor: pointer;
      box-shadow: inset 0 1px 0 #FFFFFF;
    }
    .ecom-cart-btn:hover { border-color: #EC4899; color: #EC4899; background: #FDF2F8; }
    .ecom-promo-strip {
      position: relative;
      overflow: hidden;
      margin-top: 16px;
      border-radius: 18px;
      padding: 15px 22px;
      background: linear-gradient(135deg, #090D1A 0%, #312E81 55%, #0E7490 100%);
      color: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      box-shadow: 0 16px 32px -12px rgba(9, 13, 26, 0.45);
      border: 1px solid rgba(103, 232, 249, 0.25);
    }
    .ecom-promo-strip h3 { color: #FFFFFF; font-size: 17px; margin-bottom: 2px; }
    .ecom-promo-strip p { color: #CBD5E1; font-size: 12.5px; margin: 0; }

    /* Quick 3D WhatsApp OTP Modal */
    .otp-modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(9, 13, 26, 0.72);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      z-index: 10000;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .otp-modal-card {
      width: 100%;
      max-width: 410px;
      border-radius: 22px;
      padding: 24px 22px 20px;
      background: linear-gradient(160deg, rgba(255, 255, 255, 0.98) 0%, rgba(240, 247, 255, 0.95) 100%);
      border: 1.5px solid rgba(255, 255, 255, 1);
      border-top: 3px solid #06B6D4;
      box-shadow: 0 28px 60px -12px rgba(9, 13, 26, 0.55);
      position: relative;
      animation: modalZoom 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .otp-modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      border: none;
      background: #E2E8F0;
      color: #0F172A;
      font-size: 18px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .otp-modal-close:hover { background: #EC4899; color: #FFFFFF; }

    /* Inline Service Workspace (Paytm-style Mobile Recharge + Payment Box) */
    .svc-workspace-wrap {
      padding: 16px 0 6px;
      background: linear-gradient(180deg, #EAF1FC 0%, #F5F8FE 100%);
      border-bottom: 1px solid var(--border-card);
    }
    .svc-workspace-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr);
      gap: 18px;
      align-items: start;
    }
    .svc-workspace-grid.single-col {
      grid-template-columns: minmax(0, 560px);
      justify-content: center;
    }
    .svc-form-card {
      background: #FFFFFF;
      border: 1px solid #DCE6F4;
      border-top: 3px solid #06B6D4;
      border-radius: 18px;
      padding: 20px 22px;
      box-shadow: 0 18px 38px -16px rgba(14, 24, 62, 0.18), inset 0 2px 0 #FFFFFF;
      position: relative;
    }
    .svc-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .svc-card-title {
      margin: 0;
      font-size: 18px;
      font-weight: 900;
      color: #090D1A;
    }
    .svc-close-btn {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 1px solid #E2E8F0;
      background: #F8FAFC;
      color: #475569;
      font-size: 16px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .svc-close-btn:hover { background: #FEE2E2; color: #DC2626; }
    .svc-radio-row {
      display: flex;
      align-items: center;
      gap: 20px;
      margin-bottom: 14px;
    }
    .svc-radio-lbl {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 13.5px;
      font-weight: 700;
      color: #334155;
      cursor: pointer;
    }
    .svc-radio-lbl input[type="radio"] {
      accent-color: #06B6D4;
      width: 16px;
      height: 16px;
      cursor: pointer;
    }
    .svc-line-field {
      position: relative;
      margin-bottom: 14px;
    }
    .svc-line-lbl {
      display: block;
      font-size: 11px;
      font-weight: 800;
      color: #64748B;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      margin-bottom: 3px;
    }
    .svc-line-input, .svc-line-select {
      width: 100%;
      height: 38px;
      border: none;
      border-bottom: 1.5px solid #CBD5E1;
      background: transparent;
      font-size: 14.5px;
      font-weight: 700;
      color: #090D1A;
      outline: none;
      padding: 4px 2px;
      transition: border-color 0.2s ease;
    }
    .svc-line-input:focus, .svc-line-select:focus {
      border-bottom-color: #06B6D4;
    }
    .svc-op-circle-row {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 14px;
    }
    .svc-amt-row {
      position: relative;
      display: flex;
      align-items: center;
      border-bottom: 1.5px solid #CBD5E1;
    }
    .svc-amt-row:focus-within { border-bottom-color: #06B6D4; }
    .svc-amt-row .svc-line-input { border-bottom: none; flex: 1; }
    .svc-browse-link {
      background: none;
      border: none;
      text-align: right;
      cursor: pointer;
      padding: 2px 4px;
      line-height: 1.15;
    }
    .svc-browse-link strong {
      display: block;
      font-size: 12px;
      font-weight: 800;
      color: #0284C7;
    }
    .svc-browse-link span {
      font-size: 10.5px;
      color: #64748B;
      font-weight: 600;
    }
    .svc-browse-link:hover strong { text-decoration: underline; }
    .svc-lookup-hint {
      font-size: 11.5px;
      font-weight: 700;
      margin-top: 4px;
      min-height: 16px;
    }
    .svc-proceed-btn {
      width: 100%;
      height: 44px;
      border: none;
      border-radius: 10px;
      background: linear-gradient(135deg, #00B9F5 0%, #0284C7 60%, #4F46E5 100%);
      color: #FFFFFF;
      font-size: 14.5px;
      font-weight: 800;
      cursor: pointer;
      box-shadow: 0 10px 20px -6px rgba(0, 185, 245, 0.48);
      margin-top: 6px;
      transition: transform 0.2s ease, box-shadow 0.2s ease;
    }
    .svc-proceed-btn:hover { transform: translateY(-1px); box-shadow: 0 14px 24px -6px rgba(2, 132, 199, 0.55); }
    .svc-pay-card {
      background: linear-gradient(160deg, #090D1A 0%, #17123B 100%);
      color: #FFFFFF;
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 18px;
      padding: 20px;
      box-shadow: 0 22px 44px -14px rgba(9, 13, 26, 0.45);
    }
    .svc-pay-summary {
      padding: 12px 14px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.14);
      margin-bottom: 14px;
      font-size: 12.5px;
    }
    .svc-pay-opt {
      width: 100%;
      text-align: left;
      padding: 13px 14px;
      border-radius: 13px;
      border: 1.5px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.06);
      color: #FFFFFF;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      transition: all 0.2s ease;
    }
    .svc-pay-opt:hover { border-color: #22D3EE; background: rgba(6, 182, 212, 0.14); transform: translateY(-2px); }
    .svc-pay-opt.wallet-ready { border-color: rgba(52, 211, 153, 0.65); background: rgba(16, 185, 129, 0.14); }
    .svc-pay-opt.wallet-low { border-color: rgba(251, 113, 133, 0.55); background: rgba(244, 63, 94, 0.10); }
    .plans-modal-card {
      width: 100%;
      max-width: 680px;
      max-height: 84vh;
      display: flex;
      flex-direction: column;
      border-radius: 20px;
      background: #FFFFFF;
      border-top: 3px solid #06B6D4;
      box-shadow: 0 28px 60px -12px rgba(9, 13, 26, 0.6);
      overflow: hidden;
      position: relative;
    }
    .plans-list-scroll {
      overflow-y: auto;
      padding: 14px 18px 18px;
      flex: 1;
    }
    .plan-row-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px;
      border: 1px solid #E2E8F0;
      border-radius: 12px;
      margin-bottom: 9px;
      transition: border-color 0.2s ease, background 0.2s ease;
    }
    .plan-row-card:hover { border-color: #06B6D4; background: #F0F9FF; }
    .nav-user-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      background: #ECFEFF;
      border: 1px solid #A5F3FC;
      color: #0E7490;
      font-size: 12px;
      font-weight: 800;
    }
    .nav-wallet-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      background: #ECFDF5;
      border: 1px solid #86EFAC;
      color: #065F46;
      font-size: 12px;
      font-weight: 800;
    }
    @media (max-width: 900px) {
      .svc-workspace-grid, .svc-op-circle-row { grid-template-columns: 1fr; }
    }

    /* PayLab-Style "What We Do" & Overview Stats */
    .whatwedo-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
    }
    .wwd-card {
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 16px;
      padding: 20px 18px;
      box-shadow: var(--shadow-soft);
      transition: transform 0.2s ease, border-color 0.2s ease;
    }
    .wwd-card:hover {
      transform: translateY(-4px);
      border-color: var(--saffron-main);
    }
    .wwd-icon {
      width: 46px;
      height: 46px;
      border-radius: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 19px;
      margin-bottom: 12px;
    }
    .stats-band {
      background: linear-gradient(135deg, #0B1120 0%, #1E1B4B 100%);
      color: #FFFFFF;
      padding: 36px 0;
    }
    .stats-4grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
    }
    .stat-tile {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 16px;
      padding: 20px 16px;
      text-align: center;
    }
    .stat-tile-num {
      font-size: 30px;
      font-weight: 900;
      color: #5EEAD4;
      font-family: 'Outfit', sans-serif;
    }
    .stat-tile-lbl {
      font-size: 13px;
      font-weight: 700;
      color: #E2E8F0;
      margin-top: 4px;
    }

    @media (max-width: 1120px) {
      .bill-items-dock { grid-template-columns: repeat(6, minmax(0, 1fr)); }
      .ecom-grid, .whatwedo-grid, .stats-4grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 640px) {
      .bill-items-dock { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .ecom-grid, .whatwedo-grid, .stats-4grid { grid-template-columns: 1fr; }
    }

    /* Features Grid */
    .features-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 28px;
    }
    .feature-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-lg);
      padding: 34px 28px;
      box-shadow: var(--shadow-soft);
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      position: relative;
      overflow: hidden;
    }
    .feature-card::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 4px;
      background: linear-gradient(90deg, var(--saffron-main), var(--saffron-dark));
      opacity: 0;
      transition: opacity 0.3s ease;
    }
    .feature-card:hover {
      transform: translateY(-6px);
      box-shadow: var(--shadow-hover);
      border-color: rgba(255, 107, 0, 0.3);
    }
    .feature-card:hover::before {
      opacity: 1;
    }
    .feature-icon-box {
      width: 58px;
      height: 58px;
      border-radius: 16px;
      background: var(--saffron-subtle);
      color: var(--saffron-main);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      margin-bottom: 22px;
      transition: all 0.3s ease;
    }
    .feature-card:hover .feature-icon-box {
      background: var(--saffron-main);
      color: #FFFFFF;
      transform: scale(1.05);
    }
    .feature-card-title {
      font-size: 21px;
      font-weight: 800;
      margin-bottom: 12px;
      color: var(--navy-dark);
    }
    .feature-card-desc {
      font-size: 15px;
      color: var(--text-body);
      line-height: 1.6;
    }

    /* Operators & Stock Grid */
    .operators-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 16px;
      margin-top: 20px;
    }
    .op-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-md);
      padding: 20px 14px;
      text-align: center;
      box-shadow: var(--shadow-soft);
      transition: all 0.25s ease;
    }
    .op-card:hover {
      border-color: var(--saffron-main);
      transform: translateY(-4px);
      box-shadow: var(--shadow-hover);
    }
    .op-logo-wrap {
      width: 64px;
      height: 64px;
      border-radius: 16px;
      margin: 0 auto 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: #FFFFFF;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
      transition: transform 0.25s ease, box-shadow 0.25s ease;
    }
    .op-card:hover .op-logo-wrap {
      transform: scale(1.08);
      box-shadow: 0 8px 20px rgba(255, 107, 0, 0.22);
    }
    .op-logo-svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .op-name {
      font-weight: 800;
      font-size: 14.5px;
      color: var(--navy-dark);
      margin-bottom: 6px;
    }
    .op-margin {
      font-size: 12px;
      font-weight: 800;
      color: var(--saffron-main);
      background: var(--saffron-subtle);
      padding: 3px 10px;
      border-radius: var(--radius-pill);
      display: inline-block;
    }

    /* Live Calculator Section */
    .calc-box {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-lg);
      padding: 40px;
      box-shadow: var(--shadow-soft);
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 40px;
      align-items: center;
    }
    .calc-input-group {
      margin-bottom: 20px;
    }
    .calc-label {
      font-weight: 700;
      font-size: 14px;
      color: var(--navy-dark);
      margin-bottom: 8px;
      display: block;
    }
    .calc-select, .calc-input {
      width: 100%;
      padding: 12px 16px;
      font-size: 15px;
      font-weight: 600;
      border: 1px solid #CBD5E1;
      border-radius: var(--radius-sm);
      outline: none;
      font-family: inherit;
      transition: all 0.2s ease;
    }
    .calc-select:focus, .calc-input:focus {
      border-color: var(--saffron-main);
      box-shadow: 0 0 0 3px var(--saffron-glow);
    }
    .calc-result-box {
      background: linear-gradient(135deg, var(--navy-dark) 0%, #17224D 100%);
      border-radius: var(--radius-md);
      padding: 34px;
      color: #FFFFFF;
      text-align: center;
      box-shadow: 0 15px 35px rgba(11, 19, 43, 0.25);
    }
    .calc-result-val {
      font-size: 42px;
      font-weight: 900;
      color: #5EEAD4;
      margin: 10px 0;
      font-family: 'Outfit', sans-serif;
    }
    .calc-result-sub {
      font-size: 13.5px;
      color: #CBD5E1;
      font-weight: 500;
    }

    /* Developer API Box */
    .api-preview-card {
      background: #0B132B;
      border: 1px solid rgba(255, 107, 0, 0.25);
      border-radius: var(--radius-lg);
      padding: 30px;
      color: #E2E8F0;
      font-family: 'Courier New', Courier, monospace;
      font-size: 13.5px;
      overflow-x: auto;
      box-shadow: 0 20px 40px rgba(11, 19, 43, 0.4);
    }
    .api-endpoint-badge {
      display: inline-block;
      background: var(--saffron-main);
      color: #FFFFFF;
      font-weight: 800;
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 6px;
      margin-right: 10px;
    }

    /* CTA Banner */
    .cta-banner {
      background: linear-gradient(135deg, #0B132B 0%, #17224D 100%);
      border-radius: var(--radius-lg);
      padding: 60px 40px;
      text-align: center;
      color: #FFFFFF;
      position: relative;
      overflow: hidden;
      border: 1px solid rgba(255, 107, 0, 0.25);
      box-shadow: var(--shadow-hover);
    }
    .cta-title {
      font-size: 36px;
      font-weight: 900;
      color: #FFFFFF;
      margin-bottom: 15px;
    }
    .cta-desc {
      font-size: 17px;
      color: #CBD5E1;
      max-width: 600px;
      margin: 0 auto 30px;
    }

    /* ========================================================
       ABOUT US PAGE STYLES
       ======================================================== */
    .page-hero {
      background: linear-gradient(135deg, var(--navy-dark) 0%, #17224D 100%);
      color: #FFFFFF;
      padding: 70px 0 60px;
      text-align: center;
      position: relative;
      border-bottom: 3px solid var(--saffron-main);
    }
    .page-hero-title {
      font-size: 44px;
      font-weight: 900;
      color: #FFFFFF;
      margin-bottom: 12px;
    }
    .page-hero-sub {
      font-size: 18px;
      color: #5EEAD4;
      max-width: 650px;
      margin: 0 auto;
      font-weight: 600;
    }

    .about-story-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 50px;
      align-items: center;
      margin-bottom: 60px;
    }
    .about-lead-title {
      font-size: 32px;
      font-weight: 900;
      color: var(--navy-dark);
      margin-bottom: 18px;
    }
    .about-paragraph {
      font-size: 16px;
      color: var(--text-body);
      margin-bottom: 16px;
      line-height: 1.7;
    }
    .about-stats-container {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      margin: 40px 0;
    }
    .about-stat-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-md);
      padding: 24px;
      text-align: center;
      box-shadow: var(--shadow-soft);
    }
    .about-stat-num {
      font-size: 36px;
      font-weight: 900;
      color: var(--saffron-main);
      font-family: 'Outfit', sans-serif;
    }
    .about-stat-label {
      font-weight: 700;
      font-size: 13.5px;
      color: var(--navy-dark);
    }

    /* ========================================================
       CONTACT US PAGE STYLES
       ======================================================== */
    .contact-grid {
      display: grid;
      grid-template-columns: 1fr 1.25fr;
      gap: 40px;
      margin-top: 30px;
    }
    .contact-info-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-lg);
      padding: 36px 30px;
      box-shadow: var(--shadow-soft);
    }
    .contact-item {
      display: flex;
      align-items: flex-start;
      gap: 18px;
      margin-bottom: 26px;
    }
    .contact-item:last-child {
      margin-bottom: 0;
    }
    .contact-icon-box {
      width: 48px;
      height: 48px;
      border-radius: 14px;
      background: var(--saffron-subtle);
      color: var(--saffron-main);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      flex-shrink: 0;
    }
    .contact-item-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 3px;
    }
    .contact-item-value {
      font-size: 16.5px;
      font-weight: 800;
      color: var(--navy-dark);
      word-break: break-word;
    }

    .contact-form-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-lg);
      padding: 40px;
      box-shadow: var(--shadow-soft);
    }
    .form-group {
      margin-bottom: 20px;
    }
    .form-label {
      font-weight: 700;
      font-size: 14px;
      color: var(--navy-dark);
      margin-bottom: 8px;
      display: block;
    }
    .form-control {
      width: 100%;
      padding: 12px 16px;
      font-size: 15px;
      font-weight: 600;
      border: 1px solid #CBD5E1;
      border-radius: var(--radius-sm);
      outline: none;
      font-family: inherit;
      transition: all 0.25s ease;
    }
    .form-control:focus {
      border-color: var(--saffron-main);
      box-shadow: 0 0 0 3px var(--saffron-glow);
    }
    textarea.form-control {
      resize: vertical;
      min-height: 110px;
    }

    /* ========================================================
       TERMS & CONDITIONS PAGE STYLES
       ======================================================== */
    .terms-card {
      background: #FFFFFF;
      border: 1px solid var(--border-card);
      border-radius: var(--radius-lg);
      padding: 44px 40px;
      box-shadow: var(--shadow-soft);
      max-width: 1000px;
      margin: 0 auto;
    }
    .terms-section {
      margin-bottom: 36px;
    }
    .terms-section:last-child {
      margin-bottom: 0;
    }
    .terms-section-title {
      font-size: 20px;
      font-weight: 800;
      color: var(--navy-dark);
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .terms-section-num {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: var(--saffron-subtle);
      color: var(--saffron-main);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 900;
    }
    .terms-text {
      font-size: 15px;
      color: var(--text-body);
      line-height: 1.7;
    }
    .terms-list {
      margin-top: 10px;
      padding-left: 20px;
    }
    .terms-list li {
      margin-bottom: 8px;
      font-size: 14.5px;
      color: var(--text-body);
    }

    /* ========================================================
       FOOTER STYLES
       ======================================================== */
    .footer {
      background: var(--navy-dark);
      color: #94A3B8;
      padding: 70px 0 30px;
      border-top: 4px solid var(--saffron-main);
      margin-top: 50px;
    }
    .footer-container {
      max-width: 1300px;
      margin: 0 auto;
      padding: 0 20px;
    }
    .footer-grid {
      display: grid;
      grid-template-columns: 1.5fr 1fr 1fr 1.2fr;
      gap: 40px;
      margin-bottom: 50px;
    }
    .footer-brand {
      color: #FFFFFF;
      font-weight: 900;
      font-size: 22px;
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 16px;
    }
    .footer-desc {
      font-size: 14.5px;
      line-height: 1.65;
      margin-bottom: 20px;
      color: #CBD5E1;
    }
    .footer-title {
      color: #FFFFFF;
      font-size: 16px;
      font-weight: 800;
      margin-bottom: 20px;
      position: relative;
      padding-bottom: 8px;
    }
    .footer-title::after {
      content: '';
      position: absolute;
      bottom: 0;
      left: 0;
      width: 32px;
      height: 3px;
      background: var(--saffron-main);
      border-radius: var(--radius-pill);
    }
    .footer-links {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .footer-link-item {
      font-size: 14px;
      color: #CBD5E1;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s ease;
    }
    .footer-link-item:hover {
      color: var(--saffron-light);
      transform: translateX(4px);
    }
    .footer-app-cta {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      margin-top: 16px;
      padding: 10px 18px;
      border-radius: 14px;
      background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
      color: #FFFFFF;
      border: 1px solid rgba(147, 197, 253, 0.35);
      box-shadow: 0 8px 22px rgba(37, 99, 235, 0.32);
      text-decoration: none;
      transition: transform 0.2s ease, box-shadow 0.2s ease;
    }
    .footer-app-cta:hover {
      transform: translateY(-2px);
      box-shadow: 0 12px 26px rgba(37, 99, 235, 0.45);
      color: #FFFFFF;
    }
    .footer-app-cta-icon {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.16);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      color: #FFFFFF;
    }
    .footer-app-cta-text {
      display: flex;
      flex-direction: column;
      line-height: 1.15;
    }
    .footer-app-cta-sub {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      color: #DBEAFE;
    }
    .footer-app-cta-title {
      font-size: 14px;
      font-weight: 800;
      color: #FFFFFF;
    }
    .footer-bottom {
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      padding-top: 25px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 13.5px;
      color: #94A3B8;
    }

    /* Popup Notice Modal */
    .home-modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(11, 19, 43, 0.75);
      backdrop-filter: blur(8px);
      z-index: 9999;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .home-modal-content {
      background: #FFFFFF;
      border-radius: var(--radius-lg);
      max-width: 620px;
      width: 100%;
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.4);
      position: relative;
      overflow: hidden;
      animation: modalZoom 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      border: 3px solid var(--saffron-main);
    }
    @keyframes modalZoom {
      from { transform: scale(0.92); opacity: 0; }
      to { transform: scale(1); opacity: 1; }
    }
    .home-modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: rgba(15, 23, 42, 0.75);
      color: #FFFFFF;
      border: none;
      font-size: 18px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10;
      transition: background 0.2s ease;
    }
    .home-modal-close:hover {
      background: var(--saffron-main);
    }
    .home-modal-img {
      width: 100%;
      height: auto;
      display: block;
      max-height: 75vh;
      object-fit: contain;
    }

    /* Responsive Queries */
    @media (max-width: 992px) {
      .hero-container, .calc-box, .about-story-grid, .contact-grid {
        grid-template-columns: 1fr;
        gap: 35px;
      }
      .features-grid {
        grid-template-columns: repeat(2, 1fr);
      }
      .operators-grid {
        grid-template-columns: repeat(3, 1fr);
      }
      .footer-grid {
        grid-template-columns: 1fr 1fr;
      }
      .nav-menu {
        display: none;
      }
      .nav-menu.mobile-open {
        display: flex;
        flex-direction: column;
        position: absolute;
        top: 100%;
        left: 0;
        width: 100%;
        background: #FFFFFF;
        padding: 20px;
        box-shadow: 0 15px 30px rgba(0,0,0,0.1);
        border-bottom: 2px solid var(--saffron-main);
      }
      .nav-link {
        width: 100%;
        padding: 12px 18px;
      }
      .mobile-toggle {
        display: block;
      }
      .hero-title {
        font-size: 38px;
      }
      .topbar-hide-mobile {
        display: none;
      }
      .nav-logo-img {
        height: 48px;
        max-width: 210px;
      }
    }

    @media (max-width: 640px) {
      .features-grid, .about-stats-container, .footer-grid {
        grid-template-columns: 1fr;
      }
      .operators-grid {
        grid-template-columns: repeat(2, 1fr);
      }
      .hero-title {
        font-size: 30px;
      }
      .hero-desc {
        font-size: 15px;
      }
      .btn-lg {
        padding: 12px 24px;
        font-size: 14.5px;
      }
      .footer-bottom {
        flex-direction: column;
        gap: 12px;
        text-align: center;
      }
      .calc-box, .contact-form-card, .terms-card {
        padding: 24px 18px;
      }
      .topbar-clock-wrap {
        font-size: 11px;
        padding: 2px 8px;
      }
    }

    /* Quick Website WhatsApp OTP Signup Widget */
    .quick-signup-box {
      margin-top: 18px;
      padding: 14px 16px;
      border-radius: 16px;
      background: #FFFFFF;
      border: 1.5px solid rgba(255, 107, 0, 0.25);
      box-shadow: 0 12px 28px -10px rgba(15, 23, 42, 0.12);
      max-width: 520px;
    }
    .quick-signup-title {
      font-size: 13px;
      font-weight: 800;
      color: var(--navy-dark);
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .quick-signup-row {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
    }
    .qs-input-wrap {
      flex: 1 1 200px;
      display: flex;
      align-items: center;
      height: 42px;
      border: 1.5px solid #CBD5E1;
      border-radius: 10px;
      background: #F8FAFC;
      overflow: hidden;
    }
    .qs-input-wrap:focus-within {
      border-color: var(--saffron-main);
      background: #FFFFFF;
    }
    .qs-prefix {
      padding: 0 10px;
      font-size: 12.5px;
      font-weight: 800;
      color: #0F766E;
      border-right: 1px solid #E2E8F0;
      height: 100%;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .qs-field {
      flex: 1;
      border: none;
      outline: none;
      background: transparent;
      padding: 0 10px;
      font-size: 14px;
      font-weight: 700;
      color: var(--navy-dark);
      min-width: 0;
    }
    .qs-otp-box {
      margin-top: 8px;
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
    }
    .qs-otp-input {
      width: 155px;
      height: 40px;
      border-radius: 10px;
      border: 1.5px solid #10B981;
      text-align: center;
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 5px;
      color: var(--navy-dark);
      outline: none;
    }
    .qs-msg {
      margin-top: 6px;
      font-size: 12px;
      font-weight: 700;
      display: none;
    }
    .qs-msg.ok { display: block; color: #059669; }
    .qs-msg.err { display: block; color: #DC2626; }
    .qs-msg.info { display: block; color: #0284C7; }
  </style>
</head>
<body>

  <!-- Top Bar: Support Channels & Stylish 3D Digital Clock (Live News removed) -->
  <div class="topbar">
    <div class="topbar-container">
      <div class="topbar-support-row">
        <a href="tel:${escapeHtml(cleanPhone)}" class="topbar-link">
          <i class="fa fa-phone text-info"></i> ${escapeHtml(s.supportPhone)}
        </a>
        <a href="https://wa.me/${escapeHtml(cleanWhatsapp)}" target="_blank" rel="noopener" class="topbar-link topbar-hide-mobile">
          <i class="fa-brands fa-whatsapp" style="color:#4ADE80;"></i> WhatsApp
        </a>
        <span class="topbar-link topbar-hide-mobile"><i class="fa fa-headset" style="color:#67E8F9;"></i> ${escapeHtml(s.workingHours)}</span>
      </div>
      <div class="topbar-right">
        <div class="topbar-clock-wrap" title="Indian Standard Time (UTC +5:30)">
          <span class="clock-live-pulse"></span>
          <span id="liveIstClock" class="clock-digits">--:--:-- --</span>
          <span class="clock-tz-pill">IST +5:30</span>
        </div>
      </div>
    </div>
  </div>

  <!-- Main Navigation Header -->
  <header class="navbar" id="mainNavbar">
    <div class="nav-container">
      <a href="/" class="nav-brand" onclick="window.navigatePage('home', event)">
        <img src="/api/logo" alt="${escapeHtml(s.websiteName)}" class="nav-logo-img" onerror="this.style.display='none'; document.getElementById('logoFallbackBadge').style.display='flex'; document.getElementById('logoFallbackName').style.display='inline-block';">
        <div class="nav-logo-badge" id="logoFallbackBadge" style="display:none;"><i class="fa fa-bolt"></i></div>
        <span class="nav-brand-title" id="logoFallbackName" style="display:none;">${escapeHtml(s.websiteName)}</span>
      </a>

      <!-- Desktop Navigation Menu Tabs -->
      <ul class="nav-menu" id="navMenu">
        <li class="nav-item">
          <a href="/" class="nav-link ${validInitial === 'home' ? 'active' : ''}" id="nav-home" onclick="window.navigatePage('home', event)">
            <i class="fa fa-home"></i> Home
          </a>
        </li>
        <li class="nav-item">
          <a href="/about" class="nav-link ${validInitial === 'about' ? 'active' : ''}" id="nav-about" onclick="window.navigatePage('about', event)">
            <i class="fa fa-info-circle"></i> About Us
          </a>
        </li>
        <li class="nav-item">
          <a href="/contact" class="nav-link ${validInitial === 'contact' ? 'active' : ''}" id="nav-contact" onclick="window.navigatePage('contact', event)">
            <i class="fa fa-envelope"></i> Contact Us
          </a>
        </li>
        <li class="nav-item">
          <a href="/terms" class="nav-link ${validInitial === 'terms' ? 'active' : ''}" id="nav-terms" onclick="window.navigatePage('terms', event)">
            <i class="fa fa-shield"></i> Terms & Condition
          </a>
        </li>
      </ul>

      <!-- Action Buttons -->
      <div class="nav-actions">
        ${isUserLoggedIn ? `
          <button type="button" id="navOpenReferModal" class="btn btn-saffron btn-sm" title="Refer friends & earn wallet bonus"><i class="fa fa-gift"></i> Refer &amp; Earn</button>
          <span class="nav-wallet-pill" title="Unified Wallet Balance"><i class="fa fa-google-wallet"></i> &#8377;<span id="navWalletAmt">${escapeHtml(walletRupees)}</span></span>
          <span class="nav-user-pill"><i class="fa fa-user-circle"></i> USER &bull; ${escapeHtml(session.username || '')}</span>
          ${session.impersonated_by ? `<a href="/admin/switch-back" class="btn btn-coral btn-sm"><i class="fa fa-sign-out"></i> Back to Admin</a>` : ''}
          <a href="/logout" class="btn btn-outline-saffron btn-sm"><i class="fa fa-power-off"></i> Logout</a>
        ` : `
          <button type="button" id="navOpenOtpSignup" class="btn btn-outline-saffron btn-sm">
            <i class="fa-brands fa-whatsapp"></i> Quick Sign Up
          </button>
          <a href="/user/login" class="btn btn-saffron btn-sm">
            <i class="fa fa-user"></i> Login <i class="fa fa-arrow-right"></i>
          </a>
        `}
        <button class="mobile-toggle" id="mobileToggle" onclick="window.toggleMobileMenu()" aria-label="Toggle Menu">
          <i class="fa fa-bars"></i>
        </button>
      </div>
    </div>
  </header>

  <!-- Main Page Views Container (Pre-rendered active-view to eliminate blank white screen) -->
  <main class="main-wrapper">

    <!-- ========================================================
         VIEW 1: HOME PAGE (PayLab-Inspired B2C Recharge + E-Commerce)
         ======================================================== -->
    <div id="view-home" class="page-view ${validInitial === 'home' ? 'active-view' : ''}">

      <!-- 1. TOP RECHARGE & BILL PAYMENT SERVICES BAR (Moved to Top per User Request) -->
      <section class="top-services-band" id="service" aria-label="Recharge and Bill Payment Services">
        <div class="top-services-inner">
          <div class="top-services-head">
            <div class="top-services-kicker">
              <i class="fa fa-bolt"></i>
              <span>Instant Recharge &amp; Utility Bill Payments</span>
            </div>
            <div class="top-services-note">
              <i class="fa fa-shield" style="color:#5EEAD4;"></i> 24x7 Automated Execution &bull; Instant Cashback
            </div>
          </div>
          <div class="bill-items-dock" id="topServiceDock">
            <button type="button" class="bill-service-btn active" data-slug="mobile" style="--svc-grad:linear-gradient(135deg,#0EA5E9,#2563EB);--svc-tint:rgba(14,165,233,0.28);--svc-border:rgba(56,189,248,0.55);--svc-glow:rgba(14,165,233,0.65);" data-service="Mobile Recharge" data-hint="Prepaid plans, 5G data packs &amp; talktime">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/><path d="M4 8c-1.3 1.4-1.3 6.6 0 8"/><path d="M20 8c1.3 1.4 1.3 6.6 0 8"/></svg>
              </span>
              <span class="bill-service-name">Mobile</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="dth" style="--svc-grad:linear-gradient(135deg,#8B5CF6,#6D28D9);--svc-tint:rgba(139,92,246,0.28);--svc-border:rgba(167,139,250,0.55);--svc-glow:rgba(139,92,246,0.65);" data-service="DTH Recharge" data-hint="Tata Play, Airtel DTH, Dish TV &amp; Sun Direct">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10a8 8 0 0 0 11 11"/><path d="M15 9l4-4"/><path d="M12 6a7 7 0 0 1 6 6"/><path d="M7 21h10"/></svg>
              </span>
              <span class="bill-service-name">DTH</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="electricity" style="--svc-grad:linear-gradient(135deg,#F59E0B,#EA580C);--svc-tint:rgba(245,158,11,0.28);--svc-border:rgba(251,191,36,0.55);--svc-glow:rgba(245,158,11,0.65);" data-service="Electricity Bill" data-hint="Pay state electricity board bills with instant receipt">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>
              </span>
              <span class="bill-service-name">Electricity</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="broadband" style="--svc-grad:linear-gradient(135deg,#10B981,#0D9488);--svc-tint:rgba(16,185,129,0.28);--svc-border:rgba(52,211,153,0.55);--svc-glow:rgba(16,185,129,0.65);" data-service="Broadband &amp; Fiber" data-hint="JioFiber, Airtel Xstream &amp; ACT broadband bills">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.5 16.05a6 6 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1.2" fill="currentColor"/></svg>
              </span>
              <span class="bill-service-name">Broadband</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="gas" style="--svc-grad:linear-gradient(135deg,#EF4444,#F97316);--svc-tint:rgba(239,68,68,0.28);--svc-border:rgba(248,113,113,0.55);--svc-glow:rgba(239,68,68,0.65);" data-service="Gas Cylinder &amp; PNG" data-hint="Indane, HP Gas, BharatGas &amp; piped gas">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c2 3 5 5.5 5 9.5a5 5 0 0 1-10 0C7 8.5 9 6 12 2z"/><path d="M10 15a2 2 0 0 0 4 0c0-1.4-1-2.3-2-3.2-1 .9-2 1.8-2 3.2z"/><path d="M8 21h8"/></svg>
              </span>
              <span class="bill-service-name">Gas Bill</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="water" style="--svc-grad:linear-gradient(135deg,#06B6D4,#0284C7);--svc-tint:rgba(6,182,212,0.28);--svc-border:rgba(34,211,238,0.55);--svc-glow:rgba(6,182,212,0.65);" data-service="Water Bill" data-hint="Municipal water board &amp; Jal Nigam payments">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5C12 2.5 5.5 10 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 10 12 2.5 12 2.5z"/><path d="M9.5 15a2.8 2.8 0 0 0 2.8 2.8"/></svg>
              </span>
              <span class="bill-service-name">Water</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="postpaid" style="--svc-grad:linear-gradient(135deg,#EC4899,#BE185D);--svc-tint:rgba(236,72,153,0.28);--svc-border:rgba(244,114,182,0.55);--svc-glow:rgba(236,72,153,0.65);" data-service="Postpaid Mobile" data-hint="Airtel, Jio, Vi &amp; BSNL postpaid bill settlement">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><rect x="8.5" y="10" width="7" height="6" rx="1"/><path d="M15 3v4h4"/></svg>
              </span>
              <span class="bill-service-name">Postpaid</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="fastag" style="--svc-grad:linear-gradient(135deg,#22C55E,#15803D);--svc-tint:rgba(34,197,94,0.28);--svc-border:rgba(74,222,128,0.55);--svc-glow:rgba(34,197,94,0.65);" data-service="FASTag Recharge" data-hint="Instant NHAI &amp; bank FASTag wallet top-up">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l1.5-5h11L19 13"/><rect x="3" y="13" width="18" height="5" rx="1.5"/><circle cx="7.5" cy="18.5" r="1.5"/><circle cx="16.5" cy="18.5" r="1.5"/><path d="M9 5h6"/></svg>
              </span>
              <span class="bill-service-name">FASTag</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="cable" style="--svc-grad:linear-gradient(135deg,#A855F7,#C026D3);--svc-tint:rgba(168,85,247,0.28);--svc-border:rgba(192,132,252,0.55);--svc-glow:rgba(168,85,247,0.65);" data-service="Cable TV" data-hint="Hathway, Den &amp; regional cable subscriptions">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8"/><path d="M9 3l3 3 3-3"/><polygon points="10 10 15 12 10 14 10 10" fill="currentColor"/></svg>
              </span>
              <span class="bill-service-name">Cable TV</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="landline" style="--svc-grad:linear-gradient(135deg,#6366F1,#4338CA);--svc-tint:rgba(99,102,241,0.28);--svc-border:rgba(129,140,248,0.55);--svc-glow:rgba(99,102,241,0.65);" data-service="Landline Bill" data-hint="BSNL, MTNL &amp; Airtel fixed-line bills">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9c3-3 13-3 16 0l1.5 2a1.5 1.5 0 0 1-1.2 2.4H17l-1-2H8l-1 2H3.7A1.5 1.5 0 0 1 2.5 11L4 9z"/><rect x="6" y="13" width="12" height="7" rx="2"/><circle cx="12" cy="16.5" r="1.3"/></svg>
              </span>
              <span class="bill-service-name">Landline</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="loan" style="--svc-grad:linear-gradient(135deg,#14B8A6,#0F766E);--svc-tint:rgba(20,184,166,0.28);--svc-border:rgba(45,212,191,0.55);--svc-glow:rgba(20,184,166,0.65);" data-service="Loan &amp; EMI" data-hint="NBFC, finance &amp; credit EMIs in seconds">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-5 9 5H3z"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8"/><path d="M3 20h18"/></svg>
              </span>
              <span class="bill-service-name">Loan EMI</span>
            </button>
            <button type="button" class="bill-service-btn" data-slug="vouchers" style="--svc-grad:linear-gradient(135deg,#FB7185,#F59E0B);--svc-tint:rgba(251,113,133,0.28);--svc-border:rgba(253,164,175,0.55);--svc-glow:rgba(251,113,133,0.65);" data-service="Gift Cards &amp; Shopping" data-hint="Brand vouchers, shopping deals &amp; wallet offers">
              <span class="bill-service-ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/><path d="M12 8v13"/><path d="M12 8c-2-3.5-6-2.5-5 0h5zm0 0c2-3.5 6-2.5 5 0h-5z"/></svg>
              </span>
              <span class="bill-service-name">Vouchers</span>
            </button>
          </div>
        </div>
      </section>

      <!-- INLINE RECHARGE & BILL PAYMENT WORKSPACE (Active when USER logs in and chooses a service) -->
      <section class="svc-workspace-wrap" id="serviceWorkspaceSection" style="display:none;" aria-label="Active Recharge & Bill Payment Form">
        <div class="section-container">
          <div class="svc-workspace-grid single-col" id="serviceWorkspaceGrid">
            <div class="svc-form-card">
              <div class="svc-card-top">
                <h2 class="svc-card-title" id="svcFormHeading">Mobile Recharge Online</h2>
                <button type="button" id="closeServiceWorkspace" class="svc-close-btn" title="Close Service Panel">&times;</button>
              </div>

              <div class="svc-radio-row" id="svcMobileModeRow">
                <label class="svc-radio-lbl">
                  <input type="radio" name="svcMobileMode" value="prepaid" checked> Prepaid
                </label>
                <label class="svc-radio-lbl">
                  <input type="radio" name="svcMobileMode" value="postpaid"> Postpaid
                </label>
              </div>

              <div class="svc-line-field">
                <label class="svc-line-lbl" id="svcAccountLbl" for="svcAccountInput">Mobile Number</label>
                <input id="svcAccountInput" type="text" class="svc-line-input" maxlength="24" placeholder="Enter 10-digit Mobile Number">
                <div class="svc-lookup-hint" id="svcPlanLookupStatus"></div>
              </div>

              <div class="svc-op-circle-row">
                <div class="svc-line-field">
                  <label class="svc-line-lbl" id="svcOperatorLbl" for="svcOperatorSelect">Operator</label>
                  <select id="svcOperatorSelect" class="svc-line-select"></select>
                </div>
                <div class="svc-line-field" id="svcCircleWrap">
                  <label class="svc-line-lbl" for="svcCircleSelect">Circle</label>
                  <select id="svcCircleSelect" class="svc-line-select">
                    <option value="All">All Circles</option>
                    <option value="UP East">UP East</option>
                    <option value="UP West">UP West</option>
                    <option value="Delhi">Delhi</option>
                    <option value="Mumbai">Mumbai</option>
                    <option value="Maharashtra & Goa">Maharashtra &amp; Goa</option>
                    <option value="Bihar & Jharkhand">Bihar &amp; Jharkhand</option>
                    <option value="Madhya Pradesh & Chhattisgarh">Madhya Pradesh &amp; Chhattisgarh</option>
                    <option value="Chhattisgarh">Chhattisgarh</option>
                    <option value="Gujarat">Gujarat</option>
                    <option value="Haryana">Haryana</option>
                    <option value="Punjab">Punjab</option>
                    <option value="Rajasthan">Rajasthan</option>
                    <option value="Karnataka">Karnataka</option>
                    <option value="Kerala">Kerala</option>
                    <option value="Tamil Nadu">Tamil Nadu</option>
                    <option value="Andhra Pradesh">Andhra Pradesh</option>
                    <option value="West Bengal">West Bengal</option>
                    <option value="Kolkata">Kolkata</option>
                    <option value="Assam">Assam</option>
                    <option value="North East">North East</option>
                    <option value="Orissa">Orissa</option>
                    <option value="Himachal Pradesh">Himachal Pradesh</option>
                    <option value="Jammu Kashmir">Jammu Kashmir</option>
                  </select>
                </div>
              </div>

              <div class="svc-line-field">
                <label class="svc-line-lbl" for="svcAmountInput">Amount (&#8377;)</label>
                <div class="svc-amt-row">
                  <input id="svcAmountInput" type="number" min="1" step="1" class="svc-line-input" placeholder="Enter Amount">
                  <button type="button" id="svcBrowsePlansBtn" class="svc-browse-link">
                    <strong>Browse Plans</strong>
                    <span id="svcBrowseSubLbl">of all operators</span>
                  </button>
                </div>
              </div>

              <button type="button" id="svcProceedBtn" class="svc-proceed-btn">
                Proceed to Mobile Recharge
              </button>
              <div id="svcFormMsg" class="svc-lookup-hint"></div>
            </div>

            <!-- Payment Box (Opens on Proceed showing BOTH Wallet & Payment Gateway options) -->
            <div class="svc-pay-card" id="svcPaymentBox" style="display:none;">
              <div class="svc-card-top" style="margin-bottom:10px;">
                <h3 style="margin:0;font-size:17px;font-weight:900;color:#FFFFFF;"><i class="fa fa-credit-card text-info"></i> Select Payment Method</h3>
                <button type="button" id="closeSvcPaymentBox" class="svc-close-btn" style="background:rgba(255,255,255,0.12);border-color:rgba(255,255,255,0.25);color:#fff;">&times;</button>
              </div>
              <div class="svc-pay-summary" id="svcPaySummary"></div>

              <button type="button" id="payViaWalletBtn" class="svc-pay-opt">
                <div>
                  <div style="font-size:14px;font-weight:800;"><i class="fa fa-google-wallet text-success"></i> Pay via Wallet</div>
                  <div id="payWalletSub" style="font-size:11.5px;color:#CBD5E1;margin-top:2px;">Checking wallet balance...</div>
                </div>
                <span id="payWalletBadge" style="font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.14);">Wallet</span>
              </button>

              <button type="button" id="payViaGatewayBtn" class="svc-pay-opt">
                <div>
                  <div style="font-size:14px;font-weight:800;"><i class="fa fa-university text-info"></i> Pay via Payment Gateway</div>
                  <div id="payGatewaySub" style="font-size:11.5px;color:#CBD5E1;margin-top:2px;">UPI, Debit/Credit Card &amp; NetBanking</div>
                </div>
                <span id="payGatewayBadge" style="font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;background:rgba(6,182,212,0.22);color:#67E8F9;">Online Pay</span>
              </button>

              <div id="svcPayFeedback" style="font-size:12px;font-weight:700;margin-top:8px;min-height:18px;color:#FDE047;"></div>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. E-COMMERCE SECTION DIRECTLY ON THE FIRST SCREEN -->
      <section class="ecom-section" id="ecommerce-store">
        <div class="section-container">
          <div class="ecom-top-bar">
            <div class="ecom-cat-pills" id="ecomCategoryTabs">
              <button type="button" class="ecom-cat-btn active" data-cat="all">All Products (${storeProducts.length})</button>
              ${storeCategoryTabsHtml}
            </div>
            <button type="button" class="ecom-cart-pill" id="ecomCartBadge" style="border-width:1px;cursor:pointer;" title="Sign up with WhatsApp OTP to checkout">
              <i class="fa fa-shopping-cart"></i>
              <span>Cart: <strong id="ecomCartCount">0</strong> Items</span>
            </button>
          </div>

          <div class="ecom-small-filter" id="ecomFilterBar">
            <input type="search" id="ecomFilterSearch" class="ecom-flt-input" placeholder="Search product, brand...">
            <select id="ecomFilterType" class="ecom-flt-select" aria-label="Filter by Product Type">
              <option value="all">All Types</option>
              ${storeTypeOptsHtml}
            </select>
            <select id="ecomFilterPrice" class="ecom-flt-select" aria-label="Filter by Price">
              <option value="all">All Prices</option>
              <option value="under-1000">Under &#8377;1,000</option>
              <option value="1000-2500">&#8377;1,000 - &#8377;2,500</option>
              <option value="above-2500">Above &#8377;2,500</option>
              <option value="free-delivery">Free Delivery</option>
              <option value="with-cashback">Extra Cashback</option>
            </select>
            <select id="ecomFilterSort" class="ecom-flt-select" aria-label="Sort Products">
              <option value="default">Sort: Featured</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="discount-desc">Highest Discount</option>
              <option value="rating-desc">Top Rated</option>
            </select>
            <button type="button" id="ecomFilterReset" class="ecom-cat-btn" style="padding:5px 11px;font-size:11.5px;">Reset</button>
            <span id="ecomFilterCount" style="font-size:11.5px;font-weight:800;color:#475569;margin-left:auto;">Showing ${storeProducts.length}</span>
          </div>

          <div class="ecom-grid" id="ecomProductGrid">
            ${storeProductsHtml}
          </div>

          <div class="ecom-promo-strip">
            <div>
              <h3>Combo Offer: Recharge + Shopping Extra Cashback</h3>
              <p>Sign up instantly with your mobile number via WhatsApp OTP to unlock store discounts and cashback rewards.</p>
            </div>
            <a href="/signup" class="btn btn-coral btn-sm">
              <i class="fa fa-bolt"></i> Unlock Deals Now
            </a>
          </div>
        </div>
      </section>

      <!-- 4. PAYLAB-INSPIRED "WHAT WE DO" SECTION -->
      <section class="section-py" id="feature">
        <div class="section-container">
          <div class="section-header">
            <span class="section-tag">What We Do</span>
            <h2 class="section-title">Everything You Need in One Wallet</h2>
            <p class="section-desc">Designed for everyday consumers, retailers, and API partners — fast recharges, bill payments, and curated shopping.</p>
          </div>
          <div class="whatwedo-grid">
            <div class="wwd-card">
              <div class="wwd-icon" style="background:#CCFBF1;color:#0F766E;"><i class="fa fa-mobile"></i></div>
              <h3 class="feature-card-title">Mobile &amp; DTH Recharge</h3>
              <p class="feature-card-desc">Instant prepaid top-ups, 5G data packs, and DTH recharges across all major Indian operators.</p>
            </div>
            <div class="wwd-card">
              <div class="wwd-icon" style="background:#E0E7FF;color:#4338CA;"><i class="fa fa-file-text-o"></i></div>
              <h3 class="feature-card-title">Instant Bill Payments</h3>
              <p class="feature-card-desc">Settle electricity, broadband, piped gas, water, FASTag, and EMI bills with instant receipts.</p>
            </div>
            <div class="wwd-card">
              <div class="wwd-icon" style="background:#FFEDD5;color:#C2410C;"><i class="fa fa-shopping-bag"></i></div>
              <h3 class="feature-card-title">Online E-Commerce</h3>
              <p class="feature-card-desc">Shop electronics, gadgets, wearables, and home essentials with automatic cashback rewards.</p>
            </div>
            <div class="wwd-card">
              <div class="wwd-icon" style="background:#DCFCE7;color:#15803D;"><i class="fa fa-shield"></i></div>
              <h3 class="feature-card-title">Unified Secure Wallet</h3>
              <p class="feature-card-desc">One protected INR wallet with WhatsApp OTP verification, bank-grade locks, and real-time ledger.</p>
            </div>
          </div>
        </div>
      </section>

      <!-- 5. SUPPORTED TELECOM & DTH OPERATORS -->
      <section class="section-py" id="payment" style="background:#FFFFFF; border-top: 1px solid var(--border-card); border-bottom: 1px solid var(--border-card);">
        <div class="section-container">
          <div class="section-header">
            <span class="section-tag">All India Coverage</span>
            <h2 class="section-title">Supported Telecom &amp; DTH Operators</h2>
            <p class="section-desc">Direct multi-operator connectivity across all 23 telecom circles with high uptime.</p>
          </div>
          <div class="operators-grid">
            <div class="op-card">
              <div class="op-logo-wrap" title="Airtel">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <rect width="100" height="100" rx="18" fill="#E40000"/>
                  <path d="M50 18 C32 18 19 31 19 48 C19 61 27 72 39 76 L41 66 C34 63 29 56 29 48 C29 36 38 27 50 27 C62 27 71 36 71 48 C71 55 67 61 61 65 L66 74 C75 68 81 59 81 48 C81 31 68 18 50 18 Z" fill="#FFFFFF"/>
                  <circle cx="50" cy="48" r="9" fill="#FFFFFF"/>
                  <text x="50" y="92" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="14" fill="#FFFFFF" text-anchor="middle" letter-spacing="-0.4">airtel</text>
                </svg>
              </div>
              <div class="op-name">Airtel</div>
              <div class="op-margin">Prepaid &amp; Postpaid</div>
            </div>
            <div class="op-card">
              <div class="op-logo-wrap" title="Jio Telecom">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <rect width="100" height="100" rx="18" fill="#0A2885"/>
                  <circle cx="50" cy="44" r="26" fill="#D32F2F"/>
                  <text x="50" y="53" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="25" fill="#FFFFFF" text-anchor="middle" font-style="italic">Jio</text>
                  <text x="50" y="88" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="11.5" fill="#FFFFFF" text-anchor="middle" letter-spacing="1.2">JIO DIGITAL</text>
                </svg>
              </div>
              <div class="op-name">Jio Telecom</div>
              <div class="op-margin">5G &amp; JioFiber</div>
            </div>
            <div class="op-card">
              <div class="op-logo-wrap" title="Vi (Vodafone Idea)">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <rect width="100" height="100" rx="18" fill="#E60000"/>
                  <text x="43" y="64" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="44" fill="#FFFFFF" text-anchor="middle">V</text>
                  <text x="66" y="64" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="44" fill="#FFFFFF" text-anchor="middle">ı</text>
                  <circle cx="66" cy="29" r="6" fill="#FFCC00"/>
                  <text x="50" y="88" font-family="'Outfit', Arial, sans-serif" font-weight="800" font-size="10" fill="#FFCC00" text-anchor="middle" letter-spacing="0.4">VODAFONE IDEA</text>
                </svg>
              </div>
              <div class="op-name">Vi (Vodafone Idea)</div>
              <div class="op-margin">Hero Unlimited</div>
            </div>
            <div class="op-card">
              <div class="op-logo-wrap" title="BSNL Prepaid">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <rect width="100" height="100" rx="18" fill="#004F9E"/>
                  <circle cx="50" cy="40" r="23" fill="#FFFFFF"/>
                  <path d="M36 33 Q50 47 64 33 Q50 55 36 33 Z" fill="#004F9E"/>
                  <path d="M38 41 Q50 52 62 41 Q50 61 38 41 Z" fill="#ED1C24"/>
                  <text x="50" y="79" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="18" fill="#FFFFFF" text-anchor="middle" letter-spacing="1">BSNL</text>
                  <text x="50" y="92" font-family="'Outfit', Arial, sans-serif" font-weight="700" font-size="8.5" fill="#FDE047" text-anchor="middle">Connecting India</text>
                </svg>
              </div>
              <div class="op-name">BSNL Prepaid</div>
              <div class="op-margin">All India Circles</div>
            </div>
            <div class="op-card">
              <div class="op-logo-wrap" title="Tata Play DTH">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <defs>
                    <linearGradient id="tataLogoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#3B1D59"/>
                      <stop offset="100%" stop-color="#9C27B0"/>
                    </linearGradient>
                  </defs>
                  <rect width="100" height="100" rx="18" fill="url(#tataLogoGrad)"/>
                  <text x="50" y="38" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="16" fill="#FFFFFF" text-anchor="middle" letter-spacing="1.2">TATA</text>
                  <text x="45" y="64" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="22" fill="#00E5FF" text-anchor="middle" letter-spacing="0.5">play</text>
                  <polygon points="71,53 81,59 71,65" fill="#00E5FF"/>
                  <text x="50" y="88" font-family="'Outfit', Arial, sans-serif" font-weight="700" font-size="9.5" fill="#FFFFFF" text-anchor="middle" letter-spacing="0.5">DTH SERVICE</text>
                </svg>
              </div>
              <div class="op-name">Tata Play DTH</div>
              <div class="op-margin">Instant Refresh</div>
            </div>
            <div class="op-card">
              <div class="op-logo-wrap" title="Dish TV / D2H">
                <svg viewBox="0 0 100 100" class="op-logo-svg" xmlns="http://www.w3.org/2000/svg">
                  <rect width="100" height="100" rx="18" fill="#FFF1F2" stroke="#E11D48" stroke-width="4"/>
                  <text x="36" y="48" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="22" fill="#E11D48" text-anchor="middle">dish</text>
                  <text x="68" y="48" font-family="'Outfit', Arial, sans-serif" font-weight="900" font-size="22" fill="#2563EB" text-anchor="middle">tv</text>
                  <path d="M24 57 Q50 70 76 57" stroke="#E11D48" stroke-width="3.5" stroke-linecap="round" fill="none"/>
                  <text x="50" y="85" font-family="'Outfit', Arial, sans-serif" font-weight="800" font-size="10" fill="#475569" text-anchor="middle" letter-spacing="0.5">D2H SATELLITE</text>
                </svg>
              </div>
              <div class="op-name">Dish TV / D2H</div>
              <div class="op-margin">HD &amp; SD Packs</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 6. OVERVIEW STATISTICS & MOBILE APP DOWNLOAD SECTION -->
      <section class="stats-band" id="app">
        <div class="section-container">
          <div class="stats-4grid">
            <div class="stat-tile">
              <div class="stat-tile-num">50K+</div>
              <div class="stat-tile-lbl">Monthly Recharges</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-num">10K+</div>
              <div class="stat-tile-lbl">Active Users &amp; Partners</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-num">500+</div>
              <div class="stat-tile-lbl">E-Commerce Products</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-num">99.99%</div>
              <div class="stat-tile-lbl">Live Service Availability</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 7. BOTTOM CALL TO ACTION -->
      <section class="section-py">
        <div class="section-container">
          <div class="cta-banner">
            <h2 class="cta-title">Recharge Fast. Shop Smarter.</h2>
            <p class="cta-desc">Sign up with just your WhatsApp number in 5 seconds or download our Android App for instant recharges, bill payments &amp; shopping.</p>
            <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
              <a href="/signup" class="btn btn-saffron btn-lg">
                <i class="fa-brands fa-whatsapp"></i> Quick Sign Up with WhatsApp OTP
              </a>
              <a href="/downloads/easy-recharge-app.apk" download="EasyRechargeSolution.apk" class="btn btn-coral btn-lg">
                <i class="fab fa-android"></i> Download Android App
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- ========================================================
         VIEW 2: ABOUT US PAGE
         ======================================================== -->
    <div id="view-about" class="page-view ${validInitial === 'about' ? 'active-view' : ''}">
      <div class="page-hero">
        <div class="section-container">
          <h1 class="page-hero-title">About ${escapeHtml(s.websiteName)}</h1>
          <p class="page-hero-sub">Pioneering transparent, automated, and secure B2B telecom liquidity across India.</p>
        </div>
      </div>

      <section class="section-py">
        <div class="section-container">
          <div class="about-story-grid">
            <div>
              <span class="section-tag">Our Vision & Mission</span>
              <h2 class="about-lead-title">Transforming Telecom Liquidity & Retail Reach</h2>
              <p class="about-paragraph">
                Founded with a mission to eliminate manual stock delays and margin discrepancies in India's fast-moving telecom ecosystem, <strong>${escapeHtml(s.websiteName)}</strong> provides an institutional-grade marketplace connecting retailers, master distributors, and stock providers.
              </p>
              <p class="about-paragraph">
                ${escapeHtml(s.footerAbout)}
              </p>
              <p class="about-paragraph">
                Our automated algorithm continuously queries and cascades recharge traffic across registered sellers to guarantee the highest commission to buyers and seamless stock exhaustion to sellers.
              </p>
            </div>
            <div>
              <div class="hero-card" style="background:#FFFFFF; color:var(--text-body); border:1px solid var(--border-card);">
                <h3 style="color:var(--navy-dark); font-size:22px; margin-bottom:15px;"><i class="fa fa-bullseye" style="color:var(--saffron-main);"></i> Our Core Pillars</h3>
                <div style="display:flex; flex-direction:column; gap:16px;">
                  <div style="display:flex; gap:12px; align-items:flex-start;">
                    <div style="background:var(--saffron-subtle); color:var(--saffron-main); width:34px; height:34px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0;"><i class="fa fa-check"></i></div>
                    <div>
                      <strong style="color:var(--navy-dark); display:block;">100% Real-Time Settlement</strong>
                      <span style="font-size:14px; color:var(--text-muted);">Instant balance debits, margin credits, and automated holding releases.</span>
                    </div>
                  </div>
                  <div style="display:flex; gap:12px; align-items:flex-start;">
                    <div style="background:var(--saffron-subtle); color:var(--saffron-main); width:34px; height:34px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0;"><i class="fa fa-check"></i></div>
                    <div>
                      <strong style="color:var(--navy-dark); display:block;">Dispute & Lien Security</strong>
                      <span style="font-size:14px; color:var(--text-muted);">Protected trading with auto-liens to safeguard transactions and eliminate bad debt.</span>
                    </div>
                  </div>
                  <div style="display:flex; gap:12px; align-items:flex-start;">
                    <div style="background:var(--saffron-subtle); color:var(--saffron-main); width:34px; height:34px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0;"><i class="fa fa-check"></i></div>
                    <div>
                      <strong style="color:var(--navy-dark); display:block;">Certified Telecom Carrier SLA</strong>
                      <span style="font-size:14px; color:var(--text-muted);">Direct connectivity with 99.99% system availability round the clock.</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="about-stats-container">
            <div class="about-stat-card">
              <div class="about-stat-num">10,000+</div>
              <div class="about-stat-label">Active Retail Partners</div>
            </div>
            <div class="about-stat-card">
              <div class="about-stat-num">&lt; 1.2s</div>
              <div class="about-stat-label">Fast Execution Speed</div>
            </div>
            <div class="about-stat-card">
              <div class="about-stat-num">99.99%</div>
              <div class="about-stat-label">Guaranteed Availability</div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- ========================================================
         VIEW 3: CONTACT US PAGE
         ======================================================== -->
    <div id="view-contact" class="page-view ${validInitial === 'contact' ? 'active-view' : ''}">
      <div class="page-hero">
        <div class="section-container">
          <h1 class="page-hero-title">Contact & Help Support</h1>
          <p class="page-hero-sub">We are available 24x7 to assist your telecom business, integrations, and queries.</p>
        </div>
      </div>

      <section class="section-py">
        <div class="section-container">
          <div class="contact-grid">
            
            <!-- Left Info Cards -->
            <div class="contact-info-card">
              <h3 style="font-size:22px; color:var(--navy-dark); margin-bottom:24px;">Direct Helpdesk Channels</h3>
              
              <div class="contact-item">
                <div class="contact-icon-box"><i class="fa fa-phone"></i></div>
                <div>
                  <div class="contact-item-title">Telephone Customer Support</div>
                  <a href="tel:${escapeHtml(cleanPhone)}" class="contact-item-value">${escapeHtml(s.supportPhone)}</a>
                </div>
              </div>

              <div class="contact-item">
                <div class="contact-icon-box" style="background:#DCFCE7; color:#15803D;"><i class="fa-brands fa-whatsapp"></i></div>
                <div>
                  <div class="contact-item-title">WhatsApp Priority Desk</div>
                  <a href="https://wa.me/${escapeHtml(cleanWhatsapp)}" target="_blank" rel="noopener" class="contact-item-value">${escapeHtml(s.supportWhatsapp)}</a>
                </div>
              </div>

              <div class="contact-item">
                <div class="contact-icon-box"><i class="fa fa-envelope"></i></div>
                <div>
                  <div class="contact-item-title">Official Email Helpdesk</div>
                  <a href="mailto:${escapeHtml(s.supportEmail)}" class="contact-item-value">${escapeHtml(s.supportEmail)}</a>
                </div>
              </div>

              <div class="contact-item">
                <div class="contact-icon-box"><i class="fa fa-map-marker-alt"></i></div>
                <div>
                  <div class="contact-item-title">Registered Corporate Address</div>
                  <div class="contact-item-value">${escapeHtml(s.officeAddress)}</div>
                </div>
              </div>

              <div class="contact-item">
                <div class="contact-icon-box"><i class="fa fa-clock"></i></div>
                <div>
                  <div class="contact-item-title">Operating Hours</div>
                  <div class="contact-item-value">${escapeHtml(s.workingHours)}</div>
                </div>
              </div>
            </div>

            <!-- Right: Interactive Message Form -->
            <div class="contact-form-card">
              <h3 style="font-size:22px; color:var(--navy-dark); margin-bottom:10px;">Send Us a Message</h3>
              <p style="font-size:14px; color:var(--text-muted); margin-bottom:24px;">Fill in your details below and our operations desk will get back to you immediately.</p>
              
              <form id="contactInquiryForm" onsubmit="window.handleContactSubmit(event)">
                <div class="form-group">
                  <label class="form-label" for="contactName">Your Full Name / Business Name *</label>
                  <input type="text" class="form-control" id="contactName" required placeholder="e.g. Ramesh Kumar (Easy Recharge)">
                </div>

                <div style="display:grid; grid-template-columns:1fr 1fr; gap:16px;">
                  <div class="form-group">
                    <label class="form-label" for="contactMobile">Mobile Number *</label>
                    <input type="tel" class="form-control" id="contactMobile" required placeholder="e.g. 9876543210" maxlength="10">
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="contactEmail">Email Address</label>
                    <input type="email" class="form-control" id="contactEmail" placeholder="e.g. retailer@gmail.com">
                  </div>
                </div>

                <div class="form-group">
                  <label class="form-label" for="contactSubject">Inquiry Topic</label>
                  <select class="form-control" id="contactSubject">
                    <option value="General Retailer Inquiry">New Retailer Registration</option>
                    <option value="Seller API Integration">Seller / API Integration</option>
                    <option value="API Webhooks & Integration">API Webhooks & Integration</option>
                    <option value="Wallet Topup & Settlement">Wallet Topup & Settlement</option>
                  </select>
                </div>

                <div class="form-group">
                  <label class="form-label" for="contactMessage">Message / Questions *</label>
                  <textarea class="form-control" id="contactMessage" required placeholder="Tell us how we can help your telecom operations..."></textarea>
                </div>

                <button type="submit" class="btn btn-saffron btn-lg" style="width:100%;">
                  <i class="fa fa-paper-plane"></i> Send Inquiry via WhatsApp
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- ========================================================
         VIEW 4: TERMS & CONDITIONS PAGE
         ======================================================== -->
    <div id="view-terms" class="page-view ${validInitial === 'terms' ? 'active-view' : ''}">
      <div class="page-hero">
        <div class="section-container">
          <h1 class="page-hero-title">Terms & Conditions</h1>
          <p class="page-hero-sub">Service Level Agreement, Platform Guidelines, and Wallet Policies.</p>
        </div>
      </div>

      <section class="section-py">
        <div class="section-container">
          <div class="terms-card">
            
            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">1</span> Acceptance of Service Terms</h3>
              <p class="terms-text">
                By registering, accessing, or transacting on <strong>${escapeHtml(s.websiteName)}</strong> ("Platform"), you acknowledge that you have read, understood, and agreed to be bound by these Terms and Conditions. These terms constitute a legally binding agreement between you ("User", "Retailer", "Buyer", "Seller") and ${escapeHtml(s.websiteName)}.
              </p>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">2</span> Account Eligibility & KYC Verification</h3>
              <p class="terms-text">
                To access recharge services, selling features, and payout facilities, users must complete Know-Your-Customer (KYC) verification by submitting genuine identity documentation, including Aadhaar Card, PAN Card, and active Indian Bank Account details. Providing falsified information will result in immediate suspension.
              </p>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">3</span> Unified Prepaid Wallet & Balance Debits</h3>
              <p class="terms-text">
                The Platform operates using unified single-wallet balance accounting:
              </p>
              <ul class="terms-list">
                <li><strong>Prepaid Wallet:</strong> Exclusively utilized for funding incoming recharges and API purchases. Funds are pre-debited under row-level database locks prior to provider dispatch.</li>
                <li><strong>Instant Settlement:</strong> Recharges are settled against the unified wallet with real-time margin calculation and ledger tracking.</li>
                <li><strong>Dispute & Reconciliation:</strong> Failed or disputed transactions are verified and refunded accurately per platform policy.</li>
              </ul>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">4</span> Automated Waterfall Routing & SLAs</h3>
              <p class="terms-text">
                The Platform provides best-effort automated transaction matching. In the event of seller timeout, operator unavailability, or balance exhaustion, transactions will cascade automatically through secondary eligible sellers. Recharges that cannot be fulfilled across any seller are refunded to the Buyer Wallet instantly.
              </p>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">5</span> Dispute Resolution & Active Liens</h3>
              <p class="terms-text">
                Recharges marked as successful by upstream carrier APIs may be subject to customer disputes within 24 hours. When a dispute is logged, a dispute lien multiplier is automatically held against the responsible seller's balance until administrative verification.
              </p>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">6</span> Developer API Usage & Rate Limits</h3>
              <p class="terms-text">
                API buyers agree to respect established burst and sustained rate limits. Automated scripts executing denial-of-service patterns, brute-force requests, or unapproved crawling will have their API keys revoked without prior notice.
              </p>
            </div>

            <div class="terms-section">
              <h3 class="terms-section-title"><span class="terms-section-num">7</span> Jurisdiction & Governing Law</h3>
              <p class="terms-text">
                These terms are governed in accordance with the laws of India. Any disputes arising out of the use of the platform shall be subject to the exclusive jurisdiction of the competent courts in Prayagraj, Uttar Pradesh.
              </p>
            </div>

          </div>
        </div>
      </section>
    </div>

  </main>

  <!-- Global Footer -->
  <footer class="footer">
    <div class="footer-container">
      <div class="footer-grid">
        <div>
          <div class="footer-brand">
            <span style="color:var(--saffron-main);"><i class="fa fa-bolt"></i></span> ${escapeHtml(s.websiteName)}
          </div>
          <p class="footer-desc">${escapeHtml(s.footerAbout)}</p>
          <div style="display:flex; flex-direction:column; align-items:flex-start; gap:10px;">
            <div style="display:inline-flex; align-items:center; gap:8px; background:rgba(13,148,136,0.18); border:1px solid rgba(45,212,191,0.35); padding:6px 14px; border-radius:var(--radius-pill); font-size:12px; color:#5EEAD4; font-weight:700;">
              <i class="fa fa-shield"></i> Bank-Grade TLS & RLS Secured
            </div>
            <a id="footer-download-app" href="/downloads/easy-recharge-app.apk" download="EasyRechargeSolution.apk" class="footer-app-cta">
              <span class="footer-app-cta-icon"><i class="fab fa-android"></i></span>
              <span class="footer-app-cta-text">
                <span class="footer-app-cta-sub">Direct Android APK</span>
                <span class="footer-app-cta-title">Download Mobile App</span>
              </span>
            </a>
          </div>
        </div>

        <div>
          <h4 class="footer-title">Navigation</h4>
          <ul class="footer-links">
            <li><a class="footer-link-item" onclick="window.navigatePage('home', event)"><i class="fa fa-angle-right"></i> Home</a></li>
            <li><a class="footer-link-item" onclick="window.navigatePage('about', event)"><i class="fa fa-angle-right"></i> About Us</a></li>
            <li><a class="footer-link-item" onclick="window.navigatePage('contact', event)"><i class="fa fa-angle-right"></i> Contact Us</a></li>
            <li><a class="footer-link-item" onclick="window.navigatePage('terms', event)"><i class="fa fa-angle-right"></i> Terms & Condition</a></li>
            <li><a href="/signup" class="footer-link-item"><i class="fa fa-angle-right"></i> Quick User Sign Up</a></li>
            <li><a href="/user/login" class="footer-link-item"><i class="fa fa-angle-right"></i> API User Login</a></li>
          </ul>
        </div>

        <div>
          <h4 class="footer-title">Platform Highlights</h4>
          <ul class="footer-links">
            <li class="footer-link-item"><i class="fa fa-check" style="color:var(--saffron-light);"></i> Instant Mobile &amp; DTH</li>
            <li class="footer-link-item"><i class="fa fa-check" style="color:var(--saffron-light);"></i> Utility Bill Payments</li>
            <li class="footer-link-item"><i class="fa fa-check" style="color:var(--saffron-light);"></i> E-Commerce Cashback</li>
            <li class="footer-link-item"><i class="fa fa-check" style="color:var(--saffron-light);"></i> Unified Prepaid Wallet</li>
            <li class="footer-link-item"><i class="fa fa-check" style="color:var(--saffron-light);"></i> Multi-Recharge REST API</li>
          </ul>
        </div>

        <div>
          <h4 class="footer-title">Contact Office</h4>
          <p style="font-size:14px; line-height:1.6; margin-bottom:12px; color:#CBD5E1;">
            <i class="fa fa-map-marker-alt" style="color:var(--saffron-main);"></i> ${escapeHtml(s.officeAddress)}
          </p>
          <p style="font-size:14px; margin-bottom:8px; color:#CBD5E1;">
            <i class="fa fa-phone" style="color:var(--saffron-main);"></i> <a href="tel:${escapeHtml(cleanPhone)}" style="color:#FFF;">${escapeHtml(s.supportPhone)}</a>
          </p>
          <p style="font-size:14px; margin-bottom:8px; color:#CBD5E1;">
            <i class="fa fa-envelope" style="color:var(--saffron-main);"></i> <a href="mailto:${escapeHtml(s.supportEmail)}" style="color:#FFF;">${escapeHtml(s.supportEmail)}</a>
          </p>
          <p style="font-size:13px; color:#94A3B8; margin-top:10px;">
            <i class="fa fa-clock" style="color:var(--saffron-main);"></i> ${escapeHtml(s.workingHours)}
          </p>
        </div>
      </div>

      <div class="footer-bottom">
        <div>&copy; 2026 ${escapeHtml(s.websiteName)}. All Rights Reserved.</div>
        <div>Engineered with pride in India for Telecom Entrepreneurs.</div>
      </div>
    </div>
  </footer>

  <!-- Browse Plans Drawer / Modal -->
  <div id="browsePlansModal" class="otp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="plansModalTitle">
    <div class="plans-modal-card">
      <div style="padding:14px 18px;border-bottom:1px solid #E2E8F0;display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <div>
          <h3 id="plansModalTitle" style="margin:0;font-size:17px;font-weight:900;color:#090D1A;">Browse Recharge Plans</h3>
          <div id="plansModalMeta" style="font-size:12px;color:#64748B;font-weight:700;">Loading plans...</div>
        </div>
        <button type="button" id="closeBrowsePlansModal" class="otp-modal-close" style="position:static;">&times;</button>
      </div>
      <div id="plansModalCats" style="padding:10px 18px 0;display:flex;gap:6px;flex-wrap:wrap;"></div>
      <div id="plansModalList" class="plans-list-scroll"></div>
    </div>
  </div>

  <!-- Congratulations Cashback & Receipt Modal -->
  <div id="cashbackCongratsModal" class="otp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cbCongratsTitle">
    <div class="otp-modal-card" style="max-width:440px;text-align:center;">
      <button type="button" id="closeCbCongratsModal" class="otp-modal-close" aria-label="Close">&times;</button>
      <div id="cbCongratsIcon" style="width:64px;height:64px;margin:0 auto 12px;border-radius:50%;background:linear-gradient(135deg,#10B981,#059669);color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;box-shadow:0 12px 26px rgba(16,185,129,0.35);">
        <i class="fa fa-gift"></i>
      </div>
      <h3 id="cbCongratsTitle" style="margin:0 0 6px;font-size:20px;font-weight:900;color:#090D1A;">Congratulations!</h3>
      <div id="cbCongratsHighlight" style="font-size:16px;font-weight:900;color:#059669;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:10px 12px;margin:8px 0 10px;">
        You have earned Rs. 0.00 as cashback!
      </div>
      <p id="cbCongratsDetails" style="margin:0 0 14px;font-size:12.5px;color:#475569;font-weight:600;line-height:1.5;"></p>
      <button type="button" id="okCbCongratsBtn" class="btn btn-saffron" style="width:100%;">Done</button>
    </div>
  </div>

  <!-- Product Full Details Modal -->
  <div id="ecomProductDetailModal" class="otp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pdModalTitle">
    <div class="plans-modal-card" style="max-width:680px;max-height:90vh;overflow:auto;">
      <div style="padding:14px 18px;border-bottom:1px solid #E2E8F0;display:flex;align-items:center;justify-content:space-between;gap:10px;position:sticky;top:0;background:#fff;z-index:2;">
        <div>
          <h3 id="pdModalTitle" style="margin:0;font-size:17px;font-weight:900;color:#090D1A;">Product Details</h3>
          <div id="pdModalMeta" style="font-size:11.5px;color:#64748B;font-weight:700;"></div>
        </div>
        <button type="button" id="closePdModal" class="otp-modal-close" style="position:static;">&times;</button>
      </div>
      <div id="pdModalBody" style="padding:16px 18px;"></div>
    </div>
  </div>

  <!-- User Refer & Earn Modal -->
  <div id="userReferEarnModal" class="otp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="referModalTitle">
    <div class="otp-modal-card" style="max-width:480px;">
      <button type="button" id="closeReferModalBtn" class="otp-modal-close" aria-label="Close">&times;</button>
      <div style="text-align:center;margin-bottom:12px;">
        <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;background:#FEF3C7;color:#B45309;font-size:11px;font-weight:800;">
          <i class="fa fa-gift"></i> Refer Friends &amp; Earn Wallet Bonus
        </span>
        <h3 id="referModalTitle" style="margin:8px 0 4px;font-size:19px;font-weight:900;color:#090D1A;">Your Referral Code &amp; Link</h3>
        <div id="referRuleSummary" style="font-size:12px;color:#475569;font-weight:600;">Loading referral program details...</div>
      </div>

      <div style="background:#F8FAFC;border:1.5px dashed #38BDF8;border-radius:12px;padding:12px;text-align:center;margin-bottom:10px;">
        <div style="font-size:11px;font-weight:800;color:#64748B;text-transform:uppercase;">Your Unique Referral Code</div>
        <div id="referOwnCode" style="font-size:22px;font-weight:900;letter-spacing:0.12em;color:#0284C7;margin:4px 0;">---</div>
        <div style="display:flex;gap:6px;align-items:center;margin-top:8px;">
          <input id="referShareLinkInput" type="text" readonly style="flex:1;height:34px;border:1px solid #CBD5E1;border-radius:8px;padding:0 10px;font-size:12px;font-weight:600;background:#fff;color:#0F172A;">
          <button type="button" id="referCopyLinkBtn" class="btn btn-saffron btn-sm" style="height:34px;"><i class="fa fa-copy"></i> Copy Link</button>
          <a id="referWaShareBtn" href="#" target="_blank" rel="noopener" class="btn btn-sm" style="height:34px;background:#16A34A;color:#fff;display:inline-flex;align-items:center;gap:5px;"><i class="fa-brands fa-whatsapp"></i> Share</a>
        </div>
        <div id="referCopyMsg" style="font-size:11.5px;font-weight:700;color:#059669;margin-top:4px;min-height:16px;"></div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;">
        <div style="background:#EFF6FF;border-radius:10px;padding:8px;text-align:center;">
          <div style="font-size:10.5px;font-weight:800;color:#1D4ED8;">Total Referred</div>
          <div id="referStatTotal" style="font-size:16px;font-weight:900;color:#0F172A;">0</div>
        </div>
        <div style="background:#FEF3C7;border-radius:10px;padding:8px;text-align:center;">
          <div style="font-size:10.5px;font-weight:800;color:#B45309;">Pending</div>
          <div id="referStatPending" style="font-size:16px;font-weight:900;color:#0F172A;">0</div>
        </div>
        <div style="background:#ECFDF5;border-radius:10px;padding:8px;text-align:center;">
          <div style="font-size:10.5px;font-weight:800;color:#047857;">Wallet Earned</div>
          <div id="referStatEarned" style="font-size:16px;font-weight:900;color:#059669;">&#8377;0.00</div>
        </div>
      </div>

      <div id="referHistoryList" style="max-height:140px;overflow:auto;font-size:12px;border-top:1px solid #E2E8F0;padding-top:8px;"></div>
    </div>
  </div>

  <!-- Quick 3D WhatsApp OTP Modal (Triggered by Service Dock, Buy Now, or Quick Sign Up) -->
  <div id="quickOtpModal" class="otp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="otpModalTitle">
    <div class="otp-modal-card">
      <button type="button" id="closeQuickOtpModal" class="otp-modal-close" aria-label="Close">&times;</button>
      <div style="text-align:center;margin-bottom:14px;">
        <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;background:#ECFEFF;color:#0284C7;font-size:11px;font-weight:800;">
          <i class="fa-brands fa-whatsapp text-success"></i> Instant WhatsApp OTP (USER)
        </span>
        <h3 id="otpModalTitle" style="margin:8px 0 4px;font-size:19px;font-weight:900;color:#090D1A;">Continue to Mobile Recharge</h3>
        <p id="otpModalSub" style="margin:0;font-size:12.5px;color:#64748B;font-weight:600;">Enter your 10-digit WhatsApp number. OTP is sent automatically.</p>
      </div>
      <div class="quick-signup-row" style="margin-bottom:8px;">
        <div class="qs-input-wrap" style="height:44px;border-color:#CBD5E1;">
          <span class="qs-prefix">+91</span>
          <input id="homeQsMobile" type="tel" inputmode="numeric" maxlength="10" class="qs-field" placeholder="Enter 10-digit mobile">
        </div>
        <button type="button" id="homeQsSendBtn" class="btn btn-saffron btn-sm" style="height:44px;">Send OTP</button>
      </div>
      <div class="qs-input-wrap" style="height:38px;border-color:#CBD5E1;margin-bottom:8px;width:100%;">
        <span class="qs-prefix" style="font-size:12px;"><i class="fa fa-gift text-primary"></i></span>
        <input id="homeQsRefCode" type="text" maxlength="24" class="qs-field" style="font-size:12.5px;letter-spacing:0.05em;text-transform:uppercase;" placeholder="Referral Code (Optional)">
      </div>
      <div id="homeQsOtpRow" class="qs-otp-box" style="display:none;margin-top:8px;">
        <input id="homeQsOtp" type="tel" inputmode="numeric" maxlength="6" class="qs-otp-input" style="flex:1;height:44px;" placeholder="Enter 6-Digit OTP">
        <button type="button" id="homeQsVerifyBtn" class="btn btn-coral btn-sm" style="height:44px;">Verify &amp; Open</button>
      </div>
      <div id="homeQsStatus" class="qs-msg" role="status" aria-live="polite"></div>
    </div>
  </div>

  ${s.hasPopup && s.popupEnabled ? `
  <!-- Homepage Notice Modal (Preserved for Admin Popup Banner) -->
  <div id="homeNoticeModal" class="home-modal-backdrop">
    <div class="home-modal-content">
      <button type="button" id="closeHomeNoticeModal" class="home-modal-close" aria-label="Close Notice">&times;</button>
      ${s.popupLink ? `<a href="${escapeHtml(s.popupLink)}" target="_blank" rel="noopener">` : ''}
        <img src="${escapeHtml(s.popupSrc)}?v=${encodeURIComponent(s.popupUpdatedAt)}" alt="Notice" class="home-modal-img" id="homeNoticeImg" onerror="document.getElementById('homeNoticeModal').style.display='none';">
      ${s.popupLink ? `</a>` : ''}
    </div>
  </div>
  ` : ''}

  <!-- Client Script for Smooth Page Routing, Margin Calculator & Notice Modal -->
  <script>
    (function() {
      // 1. Initial Page View Setup
      var initialPage = '${validInitial}';
      
      function showView(pageName) {
        var pages = ['home', 'about', 'contact', 'terms'];
        var target = pages.indexOf(pageName) !== -1 ? pageName : 'home';
        
        pages.forEach(function(p) {
          var el = document.getElementById('view-' + p);
          var navEl = document.getElementById('nav-' + p);
          if (el) {
            if (p === target) {
              el.classList.add('active-view');
            } else {
              el.classList.remove('active-view');
            }
          }
          if (navEl) {
            if (p === target) {
              navEl.classList.add('active');
            } else {
              navEl.classList.remove('active');
            }
          }
        });

        // Close mobile menu if open
        var navMenu = document.getElementById('navMenu');
        if (navMenu) navMenu.classList.remove('mobile-open');

        // Scroll smoothly to top
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      window.navigatePage = function(pageName, event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        showView(pageName);
        var path = pageName === 'home' ? '/' : '/' + pageName;
        if (window.history && typeof window.history.pushState === 'function') {
          window.history.pushState({ page: pageName }, '', path);
        }
      };

      window.addEventListener('popstate', function(e) {
        if (e.state && e.state.page) {
          showView(e.state.page);
        } else {
          var p = window.location.pathname.replace('/', '').toLowerCase() || 'home';
          showView(p);
        }
      });

      // Detect URL pathname on load
      var currentPath = window.location.pathname.replace('/', '').toLowerCase();
      if (['about', 'about-us'].indexOf(currentPath) !== -1) {
        showView('about');
      } else if (['contact', 'contact-us'].indexOf(currentPath) !== -1) {
        showView('contact');
      } else if (['terms', 'terms-and-conditions'].indexOf(currentPath) !== -1) {
        showView('terms');
      } else {
        showView(initialPage);
      }

      // 2. Mobile Menu Toggle
      window.toggleMobileMenu = function() {
        var m = document.getElementById('navMenu');
        if (m) m.classList.toggle('mobile-open');
      };

      // 3. Margin Calculator Logic
      window.calculateMargin = function() {
        var opSelect = document.getElementById('calcOperatorSelect');
        var amtInput = document.getElementById('calcAmountInput');
        var monthlyEl = document.getElementById('calcMonthlyResult');
        var dailySubEl = document.getElementById('calcDailySub');
        
        if (!opSelect || !amtInput || !monthlyEl) return;
        
        var rate = parseFloat(opSelect.value) || 4.0;
        var dailyTurnover = parseFloat(amtInput.value) || 0;
        
        var dailyCommission = (dailyTurnover * rate) / 100;
        var monthlyCommission = dailyCommission * 30;

        monthlyEl.textContent = '₹' + Math.round(monthlyCommission).toLocaleString('en-IN');
        if (dailySubEl) {
          dailySubEl.textContent = 'Daily Commission: ₹' + dailyCommission.toFixed(2) + ' @ ' + rate.toFixed(1) + '%';
        }
      };

      // 4. Contact Us WhatsApp Forwarding
      window.handleContactSubmit = function(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        var name = (document.getElementById('contactName') || {}).value || '';
        var mobile = (document.getElementById('contactMobile') || {}).value || '';
        var email = (document.getElementById('contactEmail') || {}).value || '';
        var subject = (document.getElementById('contactSubject') || {}).value || 'General Inquiry';
        var msg = (document.getElementById('contactMessage') || {}).value || '';

        var lines = [
          'Hello ' + ${JSON.stringify(s.websiteName)} + ',',
          '',
          '*Inquiry From Website*',
          '• *Name:* ' + name,
          '• *Mobile:* ' + mobile,
          (email ? '• *Email:* ' + email : ''),
          '• *Topic:* ' + subject,
          '• *Message:* ' + msg
        ].filter(Boolean);

        var waUrl = 'https://wa.me/${escapeHtml(cleanWhatsapp)}?text=' + encodeURIComponent(lines.join('\\n'));
        window.open(waUrl, '_blank');
      };

      // 5. Sticky Navbar Shadow
      window.addEventListener('scroll', function() {
        var nb = document.getElementById('mainNavbar');
        if (!nb) return;
        if (window.scrollY > 20) {
          nb.classList.add('scrolled');
        } else {
          nb.classList.remove('scrolled');
        }
      });

      // 6. Homepage Notice Popup Logic
      var modal = document.getElementById('homeNoticeModal');
      var closeBtn = document.getElementById('closeHomeNoticeModal');
      if (modal && closeBtn) {
        var popupKey = 'popup_shown_${escapeHtml(s.popupUpdatedAt)}';
        var alreadyShown = null;
        try { alreadyShown = sessionStorage.getItem(popupKey); } catch (_) {}
        if (!alreadyShown) {
          setTimeout(function() {
            modal.style.display = 'flex';
            try { sessionStorage.setItem(popupKey, 'true'); } catch (_) {}
          }, 600);
        }
        closeBtn.addEventListener('click', function() {
          modal.style.display = 'none';
        });
        modal.addEventListener('click', function(ev) {
          if (ev.target === modal) modal.style.display = 'none';
        });
      }

      // 7. Live IST (+5:30) Digital Watch in Saffron Header
      function updateLiveIstClock() {
        var clockEl = document.getElementById('liveIstClock');
        if (!clockEl) return;
        var now = new Date();
        var utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
        var ist = new Date(utcMs + (3600000 * 5.5));
        var h = ist.getHours();
        var m = ist.getMinutes();
        var sec = ist.getSeconds();
        var ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12;
        if (h === 0) h = 12;
        var hStr = h < 10 ? '0' + h : String(h);
        var mStr = m < 10 ? '0' + m : String(m);
        var sStr = sec < 10 ? '0' + sec : String(sec);
        clockEl.textContent = hStr + ':' + mStr + ':' + sStr + ' ' + ampm;
      }
      updateLiveIstClock();
      setInterval(updateLiveIstClock, 1000);

      // 8. Instant Website WhatsApp OTP Signup -> Same Homepage with Requested Service Open
      var USER_SESSION = ${JSON.stringify(userSessionMeta)};
      var pendingOtpServiceSlug = USER_SESSION.initialService || 'mobile';

      (function initHomeQuickSignup() {
        var mobEl = document.getElementById('homeQsMobile');
        var refEl = document.getElementById('homeQsRefCode');
        var sendBtn = document.getElementById('homeQsSendBtn');
        var otpRow = document.getElementById('homeQsOtpRow');
        var otpEl = document.getElementById('homeQsOtp');
        var verifyBtn = document.getElementById('homeQsVerifyBtn');
        var statusEl = document.getElementById('homeQsStatus');
        if (!mobEl || !sendBtn || !otpRow || !otpEl || !verifyBtn || !statusEl) return;

        try {
          var homeQp = new URLSearchParams(window.location.search || '');
          var refFromUrl = String(homeQp.get('ref') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (refFromUrl) {
            try { localStorage.setItem('er_ref_code', refFromUrl); } catch (_) {}
          } else {
            try { refFromUrl = String(localStorage.getItem('er_ref_code') || '').trim().toUpperCase(); } catch (_) {}
          }
          if (refEl && refFromUrl) refEl.value = refFromUrl;
        } catch (_) {}

        var sentFor = '';
        var busySend = false;
        var busyVerify = false;

        function setMsg(kind, txt) {
          statusEl.className = 'qs-msg ' + kind;
          statusEl.textContent = txt;
        }

        async function sendOtp(force) {
          var digits = String(mobEl.value || '').replace(/\\D/g, '').slice(0, 10);
          mobEl.value = digits;
          if (!/^[6-9]\\d{9}$/.test(digits)) {
            if (force) setMsg('err', 'Please enter a valid 10-digit mobile number.');
            return;
          }
          if (busySend || (!force && sentFor === digits)) return;
          busySend = true;
          sendBtn.disabled = true;
          setMsg('info', 'Sending OTP on WhatsApp...');
          try {
            var res = await fetch('/api/auth/user-otp/send', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ mobile: digits }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not send OTP.');
            sentFor = digits;
            otpRow.style.display = 'flex';
            sendBtn.textContent = 'Resend OTP';
            setMsg('ok', data.message || 'OTP sent on WhatsApp.');
            otpEl.focus();
          } catch (err) {
            setMsg('err', err.message || 'Failed to send OTP.');
          } finally {
            busySend = false;
            sendBtn.disabled = false;
          }
        }

        async function verifyOtp() {
          var digits = String(mobEl.value || '').replace(/\\D/g, '').slice(0, 10);
          var otp = String(otpEl.value || '').replace(/\\D/g, '').slice(0, 6);
          otpEl.value = otp;
          if (!/^[6-9]\\d{9}$/.test(digits)) {
            setMsg('err', 'Please enter a valid 10-digit mobile number.');
            return;
          }
          if (!/^\\d{6}$/.test(otp)) {
            setMsg('err', 'Please enter the 6-digit WhatsApp OTP.');
            return;
          }
          if (busyVerify) return;
          busyVerify = true;
          verifyBtn.disabled = true;
          setMsg('info', 'Verifying OTP...');
          try {
            var res = await fetch('/api/auth/user-otp/verify', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                mobile: digits,
                otp: otp,
                portal: 'web',
                service: pendingOtpServiceSlug,
                referralCode: refEl ? String(refEl.value || '').trim().toUpperCase() : '',
              }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Invalid OTP.');
            setMsg('ok', 'Verified! Opening service...');
            window.location.assign(data.redirect || ('/?service=' + encodeURIComponent(pendingOtpServiceSlug || 'mobile')));
          } catch (err) {
            setMsg('err', err.message || 'OTP verification failed.');
            verifyBtn.disabled = false;
            busyVerify = false;
          }
        }

        mobEl.addEventListener('input', function () {
          var digits = String(mobEl.value || '').replace(/\\D/g, '').slice(0, 10);
          mobEl.value = digits;
          if (digits.length === 10 && /^[6-9]\\d{9}$/.test(digits)) {
            sendOtp(false);
          }
        });
        otpEl.addEventListener('input', function () {
          var otp = String(otpEl.value || '').replace(/\\D/g, '').slice(0, 6);
          otpEl.value = otp;
          if (otp.length === 6 && sentFor) {
            verifyOtp();
          }
        });
        sendBtn.addEventListener('click', function () { sendOtp(true); });
        verifyBtn.addEventListener('click', verifyOtp);
      })();

      // 9. Top Service Dock + Inline Recharge/Bill Form + Browse Plans + Payment Box
      var otpModal = document.getElementById('quickOtpModal');
      var otpModalTitle = document.getElementById('otpModalTitle');
      var otpModalSub = document.getElementById('otpModalSub');
      var closeOtpModalBtn = document.getElementById('closeQuickOtpModal');

      function openQuickOtpModal(contextTitle, contextSub, slug) {
        if (slug) pendingOtpServiceSlug = slug;
        if (!otpModal) {
          window.location.assign('/signup');
          return;
        }
        if (otpModalTitle && contextTitle) otpModalTitle.textContent = contextTitle;
        if (otpModalSub && contextSub) otpModalSub.textContent = contextSub;
        otpModal.style.display = 'flex';
        var mobInput = document.getElementById('homeQsMobile');
        if (mobInput) setTimeout(function () { mobInput.focus(); }, 60);
      }

      if (otpModal && closeOtpModalBtn) {
        closeOtpModalBtn.addEventListener('click', function () { otpModal.style.display = 'none'; });
        otpModal.addEventListener('click', function (ev) { if (ev.target === otpModal) otpModal.style.display = 'none'; });
      }

      var SERVICE_FORM_CONFIG = {
        mobile: { title: 'Mobile Recharge Online', label: 'Mobile Number', placeholder: 'Enter 10-digit Mobile Number', opType: 'Mobile Recharge', btnText: 'Proceed to Mobile Recharge', showRadios: true, showCircle: true, showBrowse: true, fallbacks: ['Airtel', 'Jio', 'Vi', 'BSNL'] },
        postpaid: { title: 'Postpaid Bill Payment', label: 'Postpaid Mobile Number', placeholder: 'Enter 10-digit Postpaid Number', opType: 'Postpaid', btnText: 'Proceed to Pay Postpaid Bill', showRadios: true, showCircle: true, showBrowse: false, fallbacks: ['Airtel Postpaid', 'Jio Postpaid', 'Vi Postpaid', 'BSNL Postpaid'] },
        dth: { title: 'DTH Recharge Online', label: 'Subscriber ID / VC Number', placeholder: 'Enter DTH Subscriber / VC Number', opType: 'DTH', btnText: 'Proceed to DTH Recharge', showRadios: false, showCircle: false, showBrowse: true, fallbacks: ['Tata Play', 'Airtel Digital TV', 'Dish TV', 'Videocon d2h', 'Sun Direct'] },
        electricity: { title: 'Electricity Bill Payment', label: 'Consumer / CA Number', placeholder: 'Enter Consumer / Account Number', opType: 'Electricity', btnText: 'Proceed to Electricity Bill', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['UPPCL Urban', 'UPPCL Rural', 'Tata Power', 'Adani Electricity', 'BESCOM'] },
        broadband: { title: 'Broadband & Fiber Bill', label: 'Account / Landline Number', placeholder: 'Enter Broadband Account ID', opType: 'Broadband', btnText: 'Proceed to Broadband Bill', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['JioFiber', 'Airtel Xstream', 'ACT Fibernet', 'BSNL Bharat Fiber'] },
        gas: { title: 'Gas Cylinder & Piped Gas', label: 'Customer ID / LPG Number', placeholder: 'Enter Consumer / Registered Number', opType: 'Gas', btnText: 'Proceed to Gas Bill', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Indane Gas', 'HP Gas', 'BharatGas', 'IGL Piped Gas', 'Mahanagar Gas'] },
        water: { title: 'Water Bill Payment', label: 'K-Number / Consumer ID', placeholder: 'Enter Water Connection ID', opType: 'Water', btnText: 'Proceed to Water Bill', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Delhi Jal Board', 'BMC Water', 'BWSSB', 'Jal Nigam'] },
        fastag: { title: 'FASTag Recharge Online', label: 'Vehicle Registration Number', placeholder: 'e.g. UP70AB1234', opType: 'FASTag', btnText: 'Proceed to FASTag Recharge', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Paytm Payments Bank FASTag', 'ICICI FASTag', 'HDFC FASTag', 'SBI FASTag', 'Airtel FASTag'] },
        cable: { title: 'Cable TV Recharge', label: 'Subscriber / Smart Card No', placeholder: 'Enter Cable Subscriber ID', opType: 'Other', btnText: 'Proceed to Cable TV Pay', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Hathway Cable', 'DEN Networks', 'GTPL Cable', 'Siti Cable'] },
        landline: { title: 'Landline Bill Payment', label: 'Landline Number (with STD)', placeholder: 'e.g. 05322400100', opType: 'Other', btnText: 'Proceed to Landline Bill', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['BSNL Landline', 'Airtel Fixedline', 'MTNL', 'Tata Teleservices'] },
        loan: { title: 'Loan EMI Repayment', label: 'Loan Account Number', placeholder: 'Enter Loan / EMI Account ID', opType: 'Other', btnText: 'Proceed to Loan EMI', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Bajaj Finserv', 'HDFC Loan', 'ICICI EMI', 'Home Credit', 'Muthoot Finance'] },
        vouchers: { title: 'Gift Cards & Brand Vouchers', label: 'Recipient Mobile / Email', placeholder: 'Enter Mobile Number for Voucher', opType: 'Other', btnText: 'Proceed to Buy Voucher', showRadios: false, showCircle: false, showBrowse: false, fallbacks: ['Amazon Pay Gift Card', 'Flipkart Voucher', 'Google Play Code', 'Zomato Voucher'] },
      };

      var activeServiceSlug = USER_SESSION.initialService || 'mobile';
      var lastLookedUpMobile = '';
      var svcSection = document.getElementById('serviceWorkspaceSection');
      var svcGrid = document.getElementById('serviceWorkspaceGrid');
      var svcHeading = document.getElementById('svcFormHeading');
      var svcRadios = document.getElementById('svcMobileModeRow');
      var svcAcctLbl = document.getElementById('svcAccountLbl');
      var svcAcctInput = document.getElementById('svcAccountInput');
      var svcLookupStatus = document.getElementById('svcPlanLookupStatus');
      var svcOpSelect = document.getElementById('svcOperatorSelect');
      var svcCircleWrap = document.getElementById('svcCircleWrap');
      var svcCircleSelect = document.getElementById('svcCircleSelect');
      var svcAmtInput = document.getElementById('svcAmountInput');
      var svcBrowseBtn = document.getElementById('svcBrowsePlansBtn');
      var svcBrowseSub = document.getElementById('svcBrowseSubLbl');
      var svcProceedBtn = document.getElementById('svcProceedBtn');
      var svcFormMsg = document.getElementById('svcFormMsg');
      var svcPayBox = document.getElementById('svcPaymentBox');
      var svcPaySummary = document.getElementById('svcPaySummary');
      var payWalletBtn = document.getElementById('payViaWalletBtn');
      var payWalletSub = document.getElementById('payWalletSub');
      var payWalletBadge = document.getElementById('payWalletBadge');
      var payGatewayBtn = document.getElementById('payViaGatewayBtn');
      var payGatewaySub = document.getElementById('payGatewaySub');
      var payGatewayBadge = document.getElementById('payGatewayBadge');
      var svcPayFeedback = document.getElementById('svcPayFeedback');

      function populateOperatorsForSlug(slug) {
        if (!svcOpSelect) return;
        var cfg = SERVICE_FORM_CONFIG[slug] || SERVICE_FORM_CONFIG.mobile;
        var dbOps = (USER_SESSION.operators || []).filter(function (o) {
          return String(o.serviceType || '').toLowerCase() === String(cfg.opType || '').toLowerCase();
        });
        var optsHtml = '<option value="">Select Operator</option>';
        if (dbOps.length > 0) {
          dbOps.forEach(function (o) {
            optsHtml += '<option value="' + String(o.name).replace(/"/g, '&quot;') + '" data-code="' + String(o.code || '').replace(/"/g, '&quot;') + '">' + String(o.name).replace(/</g, '&lt;') + '</option>';
          });
        } else {
          cfg.fallbacks.forEach(function (name) {
            optsHtml += '<option value="' + name.replace(/"/g, '&quot;') + '">' + name + '</option>';
          });
        }
        svcOpSelect.innerHTML = optsHtml;
      }

      function openServiceWorkspace(slug) {
        if (!svcSection) return;
        var chosen = SERVICE_FORM_CONFIG[slug] ? slug : 'mobile';
        activeServiceSlug = chosen;
        var cfg = SERVICE_FORM_CONFIG[chosen];

        document.querySelectorAll('#topServiceDock .bill-service-btn').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-slug') === chosen);
        });

        if (svcHeading) svcHeading.textContent = cfg.title;
        if (svcRadios) svcRadios.style.display = cfg.showRadios ? 'flex' : 'none';
        if (chosen === 'postpaid' && svcRadios) {
          var postR = svcRadios.querySelector('input[value="postpaid"]');
          if (postR) postR.checked = true;
        } else if (chosen === 'mobile' && svcRadios) {
          var preR = svcRadios.querySelector('input[value="prepaid"]');
          if (preR) preR.checked = true;
        }
        if (svcAcctLbl) svcAcctLbl.textContent = cfg.label;
        if (svcAcctInput) {
          svcAcctInput.value = '';
          svcAcctInput.placeholder = cfg.placeholder;
        }
        if (svcLookupStatus) svcLookupStatus.textContent = '';
        if (svcCircleWrap) svcCircleWrap.style.display = cfg.showCircle ? 'block' : 'none';
        if (svcBrowseBtn) svcBrowseBtn.style.display = cfg.showBrowse ? 'block' : 'none';
        if (svcBrowseSub) svcBrowseSub.textContent = 'of all operators';
        if (svcProceedBtn) svcProceedBtn.textContent = cfg.btnText;
        if (svcFormMsg) svcFormMsg.textContent = '';
        if (svcAmtInput) svcAmtInput.value = '';
        if (svcPayBox) svcPayBox.style.display = 'none';
        if (svcGrid) svcGrid.classList.add('single-col');
        lastLookedUpMobile = '';
        populateOperatorsForSlug(chosen);

        svcSection.style.display = 'block';
        svcSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (svcAcctInput) setTimeout(function () { svcAcctInput.focus(); }, 180);
      }

      var closeWsBtn = document.getElementById('closeServiceWorkspace');
      if (closeWsBtn && svcSection) {
        closeWsBtn.addEventListener('click', function () { svcSection.style.display = 'none'; });
      }
      var closePayBtn = document.getElementById('closeSvcPaymentBox');
      if (closePayBtn && svcPayBox && svcGrid) {
        closePayBtn.addEventListener('click', function () {
          svcPayBox.style.display = 'none';
          svcGrid.classList.add('single-col');
        });
      }

      if (svcRadios) {
        svcRadios.querySelectorAll('input[name="svcMobileMode"]').forEach(function (radio) {
          radio.addEventListener('change', function () {
            if (radio.checked) openServiceWorkspace(radio.value === 'postpaid' ? 'postpaid' : 'mobile');
          });
        });
      }

      async function autoFetchOperatorByMobile(mobile10) {
        if (!svcLookupStatus || lastLookedUpMobile === mobile10) return;
        lastLookedUpMobile = mobile10;
        svcLookupStatus.style.color = '#0284C7';
        svcLookupStatus.textContent = 'Fetching operator & circle from Plan API...';
        try {
          var res = await fetch('/api/recharge/operator-lookup?mobile=' + encodeURIComponent(mobile10), {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          });
          var data = await res.json();
          if (data && data.ok && data.operator) {
            if (svcOpSelect) {
              var matched = false;
              Array.from(svcOpSelect.options).forEach(function (opt) {
                if (opt.value.toLowerCase() === String(data.operator).toLowerCase() || opt.text.toLowerCase().includes(String(data.operator).toLowerCase())) {
                  svcOpSelect.value = opt.value;
                  matched = true;
                }
              });
              if (!matched) {
                var extraOpt = document.createElement('option');
                extraOpt.value = data.operator;
                extraOpt.textContent = data.operator;
                if (data.operatorCode) extraOpt.setAttribute('data-code', data.operatorCode);
                svcOpSelect.appendChild(extraOpt);
                svcOpSelect.value = data.operator;
              }
            }
            if (svcCircleSelect && data.circle) {
              Array.from(svcCircleSelect.options).forEach(function (opt) {
                if (opt.value.toLowerCase() === String(data.circle).toLowerCase()) {
                  svcCircleSelect.value = opt.value;
                }
              });
            }
            svcLookupStatus.style.color = '#059669';
            svcLookupStatus.textContent = 'Detected: ' + data.operator + (data.circle ? (' • ' + data.circle) : '');
          } else {
            svcLookupStatus.style.color = '#64748B';
            var rawErrMsg = String((data && data.message) || '');
            var isTechProviderErr = /invalid ip|whitelist|credential|unauthorized|disabled|not configured|timeout|failed|exception|fetch/i.test(rawErrMsg);
            svcLookupStatus.textContent = (!rawErrMsg || isTechProviderErr)
              ? 'Select Operator & Circle manually.'
              : rawErrMsg;
          }
        } catch (_) {
          svcLookupStatus.style.color = '#64748B';
          svcLookupStatus.textContent = 'Select Operator & Circle manually.';
        }
      }

      if (svcAcctInput) {
        svcAcctInput.addEventListener('input', function () {
          if (activeServiceSlug === 'mobile' || activeServiceSlug === 'postpaid') {
            var digits = String(svcAcctInput.value || '').replace(/\\D/g, '').slice(0, 10);
            svcAcctInput.value = digits;
            if (digits.length === 10 && /^[6-9]\\d{9}$/.test(digits)) {
              autoFetchOperatorByMobile(digits);
            } else if (svcLookupStatus) {
              svcLookupStatus.textContent = '';
              lastLookedUpMobile = '';
            }
          }
        });
      }

      // Browse Plans Drawer Logic
      var plansModal = document.getElementById('browsePlansModal');
      var closePlansBtn = document.getElementById('closeBrowsePlansModal');
      var plansMeta = document.getElementById('plansModalMeta');
      var plansCats = document.getElementById('plansModalCats');
      var plansList = document.getElementById('plansModalList');

      if (plansModal && closePlansBtn) {
        closePlansBtn.addEventListener('click', function () { plansModal.style.display = 'none'; });
        plansModal.addEventListener('click', function (ev) { if (ev.target === plansModal) plansModal.style.display = 'none'; });
      }

      function renderPlansList(allPlans, filterCat) {
        if (!plansList) return;
        var items = (allPlans || []).filter(function (p) {
          return !filterCat || filterCat === 'ALL' || String(p.category || 'Popular').toLowerCase() === filterCat.toLowerCase();
        });
        if (!items.length) {
          plansList.innerHTML = '<div style="text-align:center;padding:28px 14px;color:#64748B;font-size:13px;font-weight:700;">No plans found in Admin Database or Plan API for this operator &amp; circle yet. Close and enter amount manually.</div>';
          return;
        }
        plansList.innerHTML = items.map(function (p) {
          var amt = Number(p.amount || 0);
          var desc = String(p.description || p.dataBenefit || 'Standard Pack').replace(/</g, '&lt;');
          var val = String(p.validity || '-').replace(/</g, '&lt;');
          var cat = String(p.category || 'Popular').replace(/</g, '&lt;');
          var opLbl = String(p.operatorName || '').trim();
          var opPill = opLbl ? ('<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:#EEF2FF;color:#4338CA;">' + opLbl.replace(/</g, '&lt;') + '</span>') : '';
          return '<div class="plan-row-card">' +
            '<div style="flex:1;min-width:0;">' +
              '<div style="display:flex;align-items:center;gap:8px;margin-bottom:3px;flex-wrap:wrap;">' +
                opPill +
                '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:#E0F2FE;color:#0369A1;">' + cat + '</span>' +
                '<span style="font-size:11.5px;font-weight:700;color:#475569;">Validity: ' + val + '</span>' +
              '</div>' +
              '<div style="font-size:12.5px;color:#334155;font-weight:600;">' + desc + '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-saffron btn-sm" data-pick-plan="' + amt + '">&#8377;' + amt + '</button>' +
          '</div>';
        }).join('');

        plansList.querySelectorAll('[data-pick-plan]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (svcAmtInput) svcAmtInput.value = btn.getAttribute('data-pick-plan') || '';
            if (plansModal) plansModal.style.display = 'none';
          });
        });
      }

      if (svcBrowseBtn) {
        svcBrowseBtn.addEventListener('click', async function () {
          if (!plansModal) return;
          var opName = svcOpSelect ? svcOpSelect.value : '';
          var opOpt = svcOpSelect && svcOpSelect.selectedIndex >= 0 ? svcOpSelect.options[svcOpSelect.selectedIndex] : null;
          var opCode = opOpt ? (opOpt.getAttribute('data-code') || '') : '';
          var circle = svcCircleSelect ? svcCircleSelect.value : 'All';

          if (plansMeta) plansMeta.textContent = (opName || 'All Operators') + ' • ' + (circle || 'All Circles');
          if (plansCats) plansCats.innerHTML = '';
          if (plansList) plansList.innerHTML = '<div style="text-align:center;padding:24px;color:#0284C7;font-weight:700;"><i class="fa fa-spinner fa-spin"></i> Loading plans...</div>';
          plansModal.style.display = 'flex';

          try {
            var q = '/api/recharge/browse-plans?operator=' + encodeURIComponent(opName) +
                    '&operatorCode=' + encodeURIComponent(opCode) +
                    '&circle=' + encodeURIComponent(circle);
            var res = await fetch(q, { credentials: 'same-origin' });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load plans.');
            var cats = Array.isArray(data.categories) ? data.categories : [];
            if (plansCats && cats.length > 0) {
              plansCats.innerHTML = ['ALL'].concat(cats).map(function (c, i) {
                return '<button type="button" class="ecom-cat-btn' + (i === 0 ? ' active' : '') + '" data-plan-cat="' + String(c).replace(/"/g, '&quot;') + '">' + String(c).replace(/</g, '&lt;') + '</button>';
              }).join('');
              plansCats.querySelectorAll('[data-plan-cat]').forEach(function (cBtn) {
                cBtn.addEventListener('click', function () {
                  plansCats.querySelectorAll('[data-plan-cat]').forEach(function (x) { x.classList.remove('active'); });
                  cBtn.classList.add('active');
                  renderPlansList(data.plans || [], cBtn.getAttribute('data-plan-cat'));
                });
              });
            }
            if (plansMeta && data.message) plansMeta.textContent = data.message;
            renderPlansList(data.plans || [], 'ALL');
          } catch (err) {
            if (plansList) plansList.innerHTML = '<div style="padding:20px;color:#DC2626;font-weight:700;">' + String(err.message || 'Unable to load plans').replace(/</g, '&lt;') + '</div>';
          }
        });
      }

      // Proceed to Payment Box (Displays BOTH Wallet + Payment Gateway options)
      if (svcProceedBtn) {
        svcProceedBtn.addEventListener('click', async function () {
          var acct = String(svcAcctInput ? svcAcctInput.value : '').trim();
          var op = String(svcOpSelect ? svcOpSelect.value : '').trim();
          var circle = String(svcCircleSelect ? svcCircleSelect.value : 'All').trim();
          var amt = Number(svcAmtInput ? svcAmtInput.value : 0);

          if (!acct) {
            if (svcFormMsg) { svcFormMsg.style.color = '#DC2626'; svcFormMsg.textContent = 'Please enter mobile / account number.'; }
            if (svcAcctInput) svcAcctInput.focus();
            return;
          }
          if ((activeServiceSlug === 'mobile' || activeServiceSlug === 'postpaid') && !/^[6-9]\\d{9}$/.test(acct)) {
            if (svcFormMsg) { svcFormMsg.style.color = '#DC2626'; svcFormMsg.textContent = 'Please enter a valid 10-digit Indian mobile number.'; }
            if (svcAcctInput) svcAcctInput.focus();
            return;
          }
          if (!op) {
            if (svcFormMsg) { svcFormMsg.style.color = '#DC2626'; svcFormMsg.textContent = 'Please select Operator.'; }
            if (svcOpSelect) svcOpSelect.focus();
            return;
          }
          if (!Number.isFinite(amt) || amt <= 0) {
            if (svcFormMsg) { svcFormMsg.style.color = '#DC2626'; svcFormMsg.textContent = 'Please enter a valid recharge amount.'; }
            if (svcAmtInput) svcAmtInput.focus();
            return;
          }
          if (svcFormMsg) svcFormMsg.textContent = '';

          svcProceedBtn.disabled = true;
          try {
            var opOptSel = svcOpSelect && svcOpSelect.selectedIndex >= 0 ? svcOpSelect.options[svcOpSelect.selectedIndex] : null;
            var opCodeSel = opOptSel ? (opOptSel.getAttribute('data-code') || '') : '';
            var res = await fetch(
              '/api/recharge/payment-options?amount=' + encodeURIComponent(amt) +
              '&operator=' + encodeURIComponent(op) +
              '&operatorCode=' + encodeURIComponent(opCodeSel),
              { credentials: 'same-origin' }
            );
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load payment options.');

            window.__pendingB2cCheckout = {
              serviceSlug: activeServiceSlug,
              number: acct,
              operator: op,
              operatorCode: opCodeSel,
              circle: circle,
              amount: amt,
            };

            var cfg = SERVICE_FORM_CONFIG[activeServiceSlug] || SERVICE_FORM_CONFIG.mobile;
            if (svcPaySummary) {
              var marginLine = Number(data.marginFormatted || 0) > 0
                ? '<div style="display:flex;justify-content:space-between;margin-bottom:4px;color:#6EE7B7;"><span>Margin Earn:</span><strong>- &#8377;' + data.marginFormatted + '</strong></div>'
                : '';
              var commLine = Number(data.commissionFormatted || 0) > 0
                ? '<div style="display:flex;justify-content:space-between;margin-bottom:4px;color:#A5B4FC;"><span>Commission Earn (' + (data.commissionPercent || 0) + '%):</span><strong>- &#8377;' + data.commissionFormatted + '</strong></div>'
                : '';
              var cbLine = Number(data.cashbackFormatted || 0) > 0
                ? '<div style="display:flex;justify-content:space-between;margin-top:6px;padding:5px 8px;border-radius:7px;background:rgba(16,185,129,0.16);color:#6EE7B7;font-size:12px;"><span>Cashback (Added After Recharge):</span><strong>+ &#8377;' + data.cashbackFormatted + '</strong></div>'
                : '';
              svcPaySummary.innerHTML =
                '<div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Service:</span><strong>' + cfg.title + '</strong></div>' +
                '<div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Number / ID:</span><strong>' + acct.replace(/</g, '&lt;') + '</strong></div>' +
                '<div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Operator:</span><strong>' + op.replace(/</g, '&lt;') + (cfg.showCircle ? (' (' + circle.replace(/</g, '&lt;') + ')') : '') + '</strong></div>' +
                '<div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Recharge Value:</span><strong>&#8377;' + (data.rechargeValueFormatted || data.amountFormatted || amt) + '</strong></div>' +
                marginLine +
                commLine +
                '<div style="display:flex;justify-content:space-between;font-size:15px;border-top:1px solid rgba(255,255,255,0.12);padding-top:6px;margin-top:6px;"><span>Payment Amount:</span><strong style="color:#67E8F9;">&#8377;' + (data.payableFormatted || data.amountFormatted || amt) + '/-</strong></div>' +
                cbLine;
            }

            if (payWalletBtn && payWalletSub && payWalletBadge) {
              payWalletBtn.classList.remove('wallet-ready', 'wallet-low');
              if (data.canPayByWallet) {
                payWalletBtn.classList.add('wallet-ready');
                payWalletSub.textContent = 'Available Wallet Balance: ₹' + data.walletBalanceFormatted + ' (Pay ₹' + (data.payableFormatted || data.amountFormatted) + ')';
                payWalletBadge.textContent = 'Pay Now';
                payWalletBadge.style.background = 'rgba(16,185,129,0.25)';
                payWalletBadge.style.color = '#6EE7B7';
              } else {
                payWalletBtn.classList.add('wallet-low');
                payWalletSub.textContent = 'Wallet Balance: ₹' + data.walletBalanceFormatted + ' (Short by ₹' + data.shortfallFormatted + ')';
                payWalletBadge.textContent = 'Low Balance';
                payWalletBadge.style.background = 'rgba(244,63,94,0.25)';
                payWalletBadge.style.color = '#FDA4AF';
              }
              payWalletBtn.setAttribute('data-can-pay', data.canPayByWallet ? '1' : '0');
            }
            if (payGatewaySub && payGatewayBadge) {
              payGatewaySub.textContent = data.paymentGatewayConfigured
                ? 'Pay ₹' + (data.payableFormatted || data.amountFormatted) + ' via UPI / Cards / NetBanking'
                : 'Payment Gateway will be configured in Admin Settings';
              payGatewayBadge.textContent = data.paymentGatewayConfigured ? 'Active' : 'Configure Soon';
            }
            if (svcPayFeedback) svcPayFeedback.textContent = '';

            if (svcPayBox && svcGrid) {
              svcGrid.classList.remove('single-col');
              svcPayBox.style.display = 'block';
            }
          } catch (err) {
            if (svcFormMsg) { svcFormMsg.style.color = '#DC2626'; svcFormMsg.textContent = err.message || 'Failed to open payment box.'; }
          } finally {
            svcProceedBtn.disabled = false;
          }
        });
      }

      var cbModal = document.getElementById('cashbackCongratsModal');
      var cbCloseBtn = document.getElementById('closeCbCongratsModal');
      var cbOkBtn = document.getElementById('okCbCongratsBtn');
      var cbTitleEl = document.getElementById('cbCongratsTitle');
      var cbHighlightEl = document.getElementById('cbCongratsHighlight');
      var cbDetailsEl = document.getElementById('cbCongratsDetails');
      if (cbModal) {
        if (cbCloseBtn) cbCloseBtn.addEventListener('click', function () { cbModal.style.display = 'none'; });
        if (cbOkBtn) cbOkBtn.addEventListener('click', function () { cbModal.style.display = 'none'; });
        cbModal.addEventListener('click', function (ev) { if (ev.target === cbModal) cbModal.style.display = 'none'; });
      }

      if (payWalletBtn && svcPayFeedback) {
        payWalletBtn.addEventListener('click', async function () {
          if (payWalletBtn.getAttribute('data-can-pay') !== '1') {
            svcPayFeedback.style.color = '#FDA4AF';
            svcPayFeedback.textContent = 'Insufficient wallet balance for this recharge. Please select Payment Gateway or add funds.';
            return;
          }
          var checkout = window.__pendingB2cCheckout;
          if (!checkout) return;
          payWalletBtn.disabled = true;
          svcPayFeedback.style.color = '#67E8F9';
          svcPayFeedback.textContent = 'Processing recharge from Wallet...';
          try {
            var res = await fetch('/api/recharge/user-pay-wallet', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(checkout),
            });
            var out = await res.json();
            if (out.walletBalanceFormatted) {
              var navWalletEl = document.getElementById('navWalletAmt');
              if (navWalletEl) navWalletEl.textContent = out.walletBalanceFormatted;
              if (payWalletSub) payWalletSub.textContent = 'Updated Wallet Balance: ₹' + out.walletBalanceFormatted;
            }
            if (!res.ok || !out.ok) {
              svcPayFeedback.style.color = '#FDA4AF';
              svcPayFeedback.textContent = out.message || out.error || 'Recharge failed.';
              return;
            }
            svcPayFeedback.style.color = '#6EE7B7';
            svcPayFeedback.textContent = out.message || 'Recharge completed!';
            if (cbModal && cbTitleEl && cbHighlightEl && cbDetailsEl) {
              var cbAmt = Number(out.cashbackEarnedFormatted || 0);
              if (cbAmt > 0) {
                cbTitleEl.textContent = 'Congratulations!';
                cbHighlightEl.style.display = 'block';
                cbHighlightEl.textContent = out.congratsMessage || ('You have earned Rs. ' + out.cashbackEarnedFormatted + ' as cashback!');
              } else {
                cbTitleEl.textContent = out.status === 'PENDING' ? 'Recharge Pending' : 'Recharge Successful!';
                cbHighlightEl.style.display = 'none';
              }
              cbDetailsEl.innerHTML =
                'Recharge Value: <strong>&#8377;' + (out.rechargeValueFormatted || checkout.amount) + '</strong> | ' +
                'Paid: <strong>&#8377;' + (out.payableFormatted || checkout.amount) + '</strong><br>' +
                'Operator: <strong>' + String(out.operatorName || checkout.operator).replace(/</g, '&lt;') + '</strong> (' + String(out.number || checkout.number).replace(/</g, '&lt;') + ')<br>' +
                'Txn ID: <code>' + String(out.txnId || '').replace(/</g, '&lt;') + '</code> &bull; Wallet Balance: <strong>&#8377;' + (out.walletBalanceFormatted || '0.00') + '</strong>' +
                (cbAmt > 0 ? '<br><span style="color:#059669;">Cashback has been added to your wallet and is ready for your next transaction.</span>' : '');
              cbModal.style.display = 'flex';
            }
          } catch (err) {
            svcPayFeedback.style.color = '#FDA4AF';
            svcPayFeedback.textContent = err.message || 'Recharge request failed.';
          } finally {
            payWalletBtn.disabled = false;
          }
        });
      }
      if (payGatewayBtn && svcPayFeedback) {
        payGatewayBtn.addEventListener('click', function () {
          svcPayFeedback.style.color = '#67E8F9';
          svcPayFeedback.textContent = 'Payment Gateway checkout will activate automatically once configured in Admin Settings.';
        });
      }

      var navReferBtn = document.getElementById('navOpenReferModal');
      var referModal = document.getElementById('userReferEarnModal');
      var closeReferBtn = document.getElementById('closeReferModalBtn');
      if (referModal && closeReferBtn) {
        closeReferBtn.addEventListener('click', function () { referModal.style.display = 'none'; });
        referModal.addEventListener('click', function (ev) { if (ev.target === referModal) referModal.style.display = 'none'; });
      }
      if (navReferBtn && referModal) {
        navReferBtn.addEventListener('click', async function () {
          referModal.style.display = 'flex';
          try {
            var rRes = await fetch('/api/user/referral-summary', { credentials: 'same-origin' });
            var rData = await rRes.json();
            if (!rRes.ok) throw new Error(rData.error || 'Could not load referral details');
            var code = rData.referralCode || '';
            var shareUrl = window.location.origin + '/?ref=' + encodeURIComponent(code);
            document.getElementById('referOwnCode').textContent = code;
            document.getElementById('referShareLinkInput').value = shareUrl;
            document.getElementById('referWaShareBtn').href = 'https://wa.me/?text=' + encodeURIComponent('Join me using my referral code ' + code + ' and recharge easily: ' + shareUrl);
            document.getElementById('referStatTotal').textContent = String(rData.stats.totalReferred || 0);
            document.getElementById('referStatPending').textContent = String(rData.stats.pendingCount || 0);
            document.getElementById('referStatEarned').innerHTML = '&#8377;' + String(rData.stats.totalCreditedFormatted || '0.00');
            var s = rData.settings || {};
            var condTxt = s.triggerMode === 'on_signup'
              ? 'Credited instantly on new OTP signup'
              : (s.triggerMode === 'on_first_load'
                ? ('Credited on first wallet load of ₹' + s.minFirstLoadFormatted + '+')
                : ('Credited on qualifying transactions (Recharge ₹' + s.minRechargeFormatted + ' / Bill ₹' + s.minBillPaymentFormatted + ' / Shop ₹' + s.minShoppingFormatted + ')'));
            document.getElementById('referRuleSummary').textContent =
              'Referrer Bonus: ₹' + (s.referrerBonusFormatted || '0.00') +
              (Number(s.refereeBonusFormatted || 0) > 0 ? (' + New User Bonus: ₹' + s.refereeBonusFormatted) : '') +
              ' • ' + condTxt;
            var histEl = document.getElementById('referHistoryList');
            if (histEl) {
              if (!rData.referrals || !rData.referrals.length) {
                histEl.innerHTML = '<div style="text-align:center;color:#64748B;padding:10px;">No referrals yet. Share your link to earn!</div>';
              } else {
                histEl.innerHTML = rData.referrals.map(function (item) {
                  var badge = item.status === 'credited'
                    ? '<span style="color:#059669;font-weight:800;">+₹' + item.bonusFormatted + ' Credited</span>'
                    : '<span style="color:#D97706;font-weight:800;">Pending</span>';
                  return '<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #F1F5F9;"><span><strong>' + String(item.name || '').replace(/</g, '&lt;') + '</strong> (' + String(item.mobileMasked || '') + ')</span>' + badge + '</div>';
                }).join('');
              }
            }
          } catch (err) {
            document.getElementById('referRuleSummary').textContent = err.message;
          }
        });
        document.getElementById('referCopyLinkBtn')?.addEventListener('click', function () {
          var inp = document.getElementById('referShareLinkInput');
          if (!inp || !inp.value) return;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(inp.value).catch(function () {});
          } else {
            inp.select();
            try { document.execCommand('copy'); } catch (_) {}
          }
          var msg = document.getElementById('referCopyMsg');
          if (msg) { msg.textContent = 'Referral link copied!'; setTimeout(function () { msg.textContent = ''; }, 2500); }
        });
      }

      var navSignupBtn = document.getElementById('navOpenOtpSignup');
      if (navSignupBtn) {
        navSignupBtn.addEventListener('click', function () {
          openQuickOtpModal('Instant User Signup (OTP)', 'Enter your 10-digit mobile number to get WhatsApp OTP & enable services.', 'mobile');
        });
      }
      var ecomOpenOtpBtn = document.getElementById('ecomOpenOtpBtn');
      if (ecomOpenOtpBtn) {
        ecomOpenOtpBtn.addEventListener('click', function () {
          if (USER_SESSION.loggedIn) {
            openServiceWorkspace(activeServiceSlug || 'mobile');
          } else {
            openQuickOtpModal('Start Recharge & Shopping', 'Verify your mobile number via WhatsApp OTP in one quick step.', 'mobile');
          }
        });
      }

      (function initTopServiceDock() {
        var dock = document.getElementById('topServiceDock');
        if (!dock) return;
        var btns = dock.querySelectorAll('.bill-service-btn');
        btns.forEach(function (btn) {
          btn.addEventListener('click', function () {
            btns.forEach(function (b) { b.classList.remove('active'); });
            btn.classList.add('active');
            var svc = btn.getAttribute('data-service') || 'Mobile Recharge';
            var slug = btn.getAttribute('data-slug') || 'mobile';
            var hint = btn.getAttribute('data-hint') || 'Enter your 10-digit WhatsApp mobile number to continue.';
            if (USER_SESSION.loggedIn) {
              openServiceWorkspace(slug);
            } else {
              openQuickOtpModal('Continue to ' + svc, hint, slug);
            }
          });
        });

        if (USER_SESSION.loggedIn && USER_SESSION.initialService && SERVICE_FORM_CONFIG[USER_SESSION.initialService]) {
          openServiceWorkspace(USER_SESSION.initialService);
        }
      })();

      // 10. E-Commerce Category Filter, Multi-Filter Bar & 3D Cart Interaction
      (function initEcommerceStore() {
        var tabsWrap = document.getElementById('ecomCategoryTabs');
        var grid = document.getElementById('ecomProductGrid');
        var cartCountEl = document.getElementById('ecomCartCount');
        var cartPill = document.getElementById('ecomCartBadge');
        var fltSearch = document.getElementById('ecomFilterSearch');
        var fltType = document.getElementById('ecomFilterType');
        var fltPrice = document.getElementById('ecomFilterPrice');
        var fltSort = document.getElementById('ecomFilterSort');
        var fltReset = document.getElementById('ecomFilterReset');
        var fltCount = document.getElementById('ecomFilterCount');
        if (!tabsWrap || !grid) return;

        var cartCount = 0;
        var activeCat = 'all';
        var tabBtns = tabsWrap.querySelectorAll('.ecom-cat-btn');
        var originalCards = Array.prototype.slice.call(grid.querySelectorAll('.ecom-card'));

        function applyStoreFilters() {
          var q = String((fltSearch && fltSearch.value) || '').trim().toLowerCase();
          var selType = String((fltType && fltType.value) || 'all').toLowerCase();
          var selPrice = String((fltPrice && fltPrice.value) || 'all');
          var sortBy = String((fltSort && fltSort.value) || 'default');

          var cardsToOrder = originalCards.slice();
          if (sortBy === 'price-asc') {
            cardsToOrder.sort(function (a, b) { return Number(a.getAttribute('data-price') || 0) - Number(b.getAttribute('data-price') || 0); });
          } else if (sortBy === 'price-desc') {
            cardsToOrder.sort(function (a, b) { return Number(b.getAttribute('data-price') || 0) - Number(a.getAttribute('data-price') || 0); });
          } else if (sortBy === 'discount-desc') {
            cardsToOrder.sort(function (a, b) { return Number(b.getAttribute('data-discount') || 0) - Number(a.getAttribute('data-discount') || 0); });
          } else if (sortBy === 'rating-desc') {
            cardsToOrder.sort(function (a, b) { return Number(b.getAttribute('data-rating') || 0) - Number(a.getAttribute('data-rating') || 0); });
          }

          var visibleCount = 0;
          cardsToOrder.forEach(function (card) {
            grid.appendChild(card);
            var cCat = card.getAttribute('data-cat') || '';
            var cType = card.getAttribute('data-type') || '';
            var cPrice = Number(card.getAttribute('data-price') || 0);
            var cSearch = card.getAttribute('data-search') || '';
            var cFreeDel = card.getAttribute('data-free-del') === '1';
            var cCb = card.getAttribute('data-cb') === '1';

            var okCat = activeCat === 'all' || cCat === activeCat;
            var okType = selType === 'all' || cType === selType;
            var okQuery = !q || cSearch.indexOf(q) !== -1;
            var okPrice = true;
            if (selPrice === 'under-1000') okPrice = cPrice > 0 && cPrice < 1000;
            else if (selPrice === '1000-2500') okPrice = cPrice >= 1000 && cPrice <= 2500;
            else if (selPrice === 'above-2500') okPrice = cPrice > 2500;
            else if (selPrice === 'free-delivery') okPrice = cFreeDel;
            else if (selPrice === 'with-cashback') okPrice = cCb;

            var show = okCat && okType && okQuery && okPrice;
            card.style.display = show ? 'flex' : 'none';
            if (show) visibleCount += 1;
          });
          if (fltCount) fltCount.textContent = 'Showing ' + visibleCount;
        }

        tabBtns.forEach(function (tab) {
          tab.addEventListener('click', function () {
            tabBtns.forEach(function (t) { t.classList.remove('active'); });
            tab.classList.add('active');
            activeCat = tab.getAttribute('data-cat') || 'all';
            applyStoreFilters();
          });
        });
        [fltType, fltPrice, fltSort].forEach(function (el) { if (el) el.addEventListener('change', applyStoreFilters); });
        if (fltSearch) fltSearch.addEventListener('input', applyStoreFilters);
        if (fltReset) {
          fltReset.addEventListener('click', function () {
            activeCat = 'all';
            tabBtns.forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-cat') === 'all'); });
            if (fltSearch) fltSearch.value = '';
            if (fltType) fltType.value = 'all';
            if (fltPrice) fltPrice.value = 'all';
            if (fltSort) fltSort.value = 'default';
            applyStoreFilters();
          });
        }

        grid.querySelectorAll('[data-add-cart]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            cartCount += 1;
            if (cartCountEl) cartCountEl.textContent = String(cartCount);
            grid.querySelectorAll('[data-view-product]').forEach(function (el) {
          el.addEventListener('click', function () {
            var pdModal = document.getElementById('ecomProductDetailModal');
            var pdTitle = document.getElementById('pdModalTitle');
            var pdMeta = document.getElementById('pdModalMeta');
            var pdBody = document.getElementById('pdModalBody');
            if (!pdModal || !pdBody) return;
            try {
              var p = JSON.parse(el.getAttribute('data-view-product'));
              if (pdTitle) pdTitle.textContent = p.name || 'Product Details';
              if (pdMeta) pdMeta.textContent = (p.brand ? (p.brand + ' • ') : '') + p.category + (p.sku ? (' • SKU: ' + p.sku) : '');
              var imgHtml = p.imageSrc
                ? '<img src="' + p.imageSrc.replace(/"/g, '&quot;') + '" alt="" style="width:100%;max-height:210px;object-fit:contain;border-radius:12px;background:#F8FAFC;padding:10px;border:1px solid #E2E8F0;">'
                : '<div style="height:140px;display:flex;align-items:center;justify-content:center;background:#F1F5F9;border-radius:12px;color:#64748B;font-weight:700;">No Product Image</div>';
              var hlHtml = (p.highlights && p.highlights.length)
                ? '<div style="margin-top:10px;"><strong style="font-size:12px;">Key Highlights:</strong><ul style="margin:4px 0 0 18px;font-size:12px;color:#334155;">' + p.highlights.map(function (h) { return '<li>' + String(h).replace(/</g, '&lt;') + '</li>'; }).join('') + '</ul></div>'
                : '';
              var spHtml = (p.specifications && p.specifications.length)
                ? '<div style="margin-top:10px;"><strong style="font-size:12px;">Specifications:</strong><table style="width:100%;font-size:12px;margin-top:4px;border-collapse:collapse;">' + p.specifications.map(function (sp) { return '<tr><td style="padding:4px 6px;border-bottom:1px solid #E2E8F0;color:#64748B;width:40%;">' + String(sp.key).replace(/</g, '&lt;') + '</td><td style="padding:4px 6px;border-bottom:1px solid #E2E8F0;font-weight:700;">' + String(sp.value).replace(/</g, '&lt;') + '</td></tr>'; }).join('') + '</table></div>'
                : '';
              pdBody.innerHTML =
                '<div style="display:grid;grid-template-columns:1fr 1.3fr;gap:14px;align-items:start;">' +
                  '<div>' + imgHtml + '</div>' +
                  '<div>' +
                    '<div style="font-size:20px;font-weight:900;color:#0F172A;">&#8377;' + p.salePriceFormatted + ' ' + (p.mrpRupees > p.salePriceRupees ? '<del style="font-size:13px;color:#94A3B8;font-weight:600;">&#8377;' + p.mrpFormatted + '</del> <span style="font-size:12px;color:#059669;">' + p.discountPercent + '% OFF</span>' : '') + '</div>' +
                    (Number(p.cashbackFormatted || 0) > 0 ? '<div style="margin:4px 0 8px;"><span style="background:#ECFDF5;color:#059669;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:800;">+&#8377;' + p.cashbackFormatted + ' Cashback</span></div>' : '') +
                    (p.shortDescription ? '<p style="font-size:12.5px;color:#334155;margin:6px 0;">' + String(p.shortDescription).replace(/</g, '&lt;') + '</p>' : '') +
                    '<div style="font-size:11.5px;color:#475569;line-height:1.7;">' +
                      (p.color ? '<div><strong>Colors:</strong> ' + String(p.color).replace(/</g, '&lt;') + '</div>' : '') +
                      (p.sizeVariant ? '<div><strong>Variants / Size:</strong> ' + String(p.sizeVariant).replace(/</g, '&lt;') + '</div>' : '') +
                      '<div><strong>Delivery:</strong> ' + (p.isFreeDelivery ? 'Free Delivery' : ('&#8377;' + p.deliveryChargeFormatted)) + ' &bull; ' + p.estimatedDeliveryDays + ' Day(s)</div>' +
                      (p.returnPolicy ? '<div><strong>Returns:</strong> ' + String(p.returnPolicy).replace(/</g, '&lt;') + '</div>' : '') +
                      (p.warrantyInfo ? '<div><strong>Warranty:</strong> ' + String(p.warrantyInfo).replace(/</g, '&lt;') + '</div>' : '') +
                      '<div><strong>Payment:</strong> ' + (p.walletPayAllowed ? 'Wallet Pay ' : '') + (p.codAvailable ? '&bull; COD Available' : '') + ' &bull; Tax: GST ' + p.gstPercent + '%</div>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                hlHtml +
                spHtml +
                (p.fullDescription ? '<div style="margin-top:10px;font-size:12px;color:#334155;"><strong>Description:</strong><p style="margin:4px 0 0;">' + String(p.fullDescription).replace(/</g, '&lt;') + '</p></div>' : '');
              pdModal.style.display = 'flex';
            } catch (_) {}
          });
        });

        var pdClose = document.getElementById('closePdModal');
        var pdModalEl = document.getElementById('ecomProductDetailModal');
        if (pdModalEl && pdClose) {
          pdClose.addEventListener('click', function () { pdModalEl.style.display = 'none'; });
          pdModalEl.addEventListener('click', function (ev) { if (ev.target === pdModalEl) pdModalEl.style.display = 'none'; });
        }

        if (cartPill) {
              cartPill.classList.remove('bump');
              void cartPill.offsetWidth;
              cartPill.classList.add('bump');
            }
            btn.innerHTML = '<i class="fa fa-check"></i>';
            setTimeout(function () {
              btn.innerHTML = '<i class="fa fa-cart-plus"></i>';
            }, 900);
          });
        });

        grid.querySelectorAll('[data-buy]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var itemName = btn.getAttribute('data-buy') || 'Product';
            openQuickOtpModal('Buy: ' + itemName, 'Verify with WhatsApp OTP to complete your order & earn cashback.');
          });
        });

        grid.querySelectorAll('[data-view-product]').forEach(function (el) {
          el.addEventListener('click', function () {
            var pdModal = document.getElementById('ecomProductDetailModal');
            var pdTitle = document.getElementById('pdModalTitle');
            var pdMeta = document.getElementById('pdModalMeta');
            var pdBody = document.getElementById('pdModalBody');
            if (!pdModal || !pdBody) return;
            try {
              var p = JSON.parse(el.getAttribute('data-view-product'));
              if (pdTitle) pdTitle.textContent = p.name || 'Product Details';
              if (pdMeta) pdMeta.textContent = (p.brand ? (p.brand + ' • ') : '') + p.category + (p.sku ? (' • SKU: ' + p.sku) : '');
              var imgHtml = p.imageSrc
                ? '<img src="' + p.imageSrc.replace(/"/g, '&quot;') + '" alt="" style="width:100%;max-height:210px;object-fit:contain;border-radius:12px;background:#F8FAFC;padding:10px;border:1px solid #E2E8F0;">'
                : '<div style="height:140px;display:flex;align-items:center;justify-content:center;background:#F1F5F9;border-radius:12px;color:#64748B;font-weight:700;">No Product Image</div>';
              var hlHtml = (p.highlights && p.highlights.length)
                ? '<div style="margin-top:10px;"><strong style="font-size:12px;">Key Highlights:</strong><ul style="margin:4px 0 0 18px;font-size:12px;color:#334155;">' + p.highlights.map(function (h) { return '<li>' + String(h).replace(/</g, '&lt;') + '</li>'; }).join('') + '</ul></div>'
                : '';
              var spHtml = (p.specifications && p.specifications.length)
                ? '<div style="margin-top:10px;"><strong style="font-size:12px;">Specifications:</strong><table style="width:100%;font-size:12px;margin-top:4px;border-collapse:collapse;">' + p.specifications.map(function (sp) { return '<tr><td style="padding:4px 6px;border-bottom:1px solid #E2E8F0;color:#64748B;width:40%;">' + String(sp.key).replace(/</g, '&lt;') + '</td><td style="padding:4px 6px;border-bottom:1px solid #E2E8F0;font-weight:700;">' + String(sp.value).replace(/</g, '&lt;') + '</td></tr>'; }).join('') + '</table></div>'
                : '';
              pdBody.innerHTML =
                '<div style="display:grid;grid-template-columns:1fr 1.3fr;gap:14px;align-items:start;">' +
                  '<div>' + imgHtml + '</div>' +
                  '<div>' +
                    '<div style="font-size:20px;font-weight:900;color:#0F172A;">&#8377;' + p.salePriceFormatted + ' ' + (p.mrpRupees > p.salePriceRupees ? '<del style="font-size:13px;color:#94A3B8;font-weight:600;">&#8377;' + p.mrpFormatted + '</del> <span style="font-size:12px;color:#059669;">' + p.discountPercent + '% OFF</span>' : '') + '</div>' +
                    (Number(p.cashbackFormatted || 0) > 0 ? '<div style="margin:4px 0 8px;"><span style="background:#ECFDF5;color:#059669;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:800;">+&#8377;' + p.cashbackFormatted + ' Cashback</span></div>' : '') +
                    (p.shortDescription ? '<p style="font-size:12.5px;color:#334155;margin:6px 0;">' + String(p.shortDescription).replace(/</g, '&lt;') + '</p>' : '') +
                    '<div style="font-size:11.5px;color:#475569;line-height:1.7;">' +
                      (p.color ? '<div><strong>Colors:</strong> ' + String(p.color).replace(/</g, '&lt;') + '</div>' : '') +
                      (p.sizeVariant ? '<div><strong>Variants / Size:</strong> ' + String(p.sizeVariant).replace(/</g, '&lt;') + '</div>' : '') +
                      '<div><strong>Delivery:</strong> ' + (p.isFreeDelivery ? 'Free Delivery' : ('&#8377;' + p.deliveryChargeFormatted)) + ' &bull; ' + p.estimatedDeliveryDays + ' Day(s)</div>' +
                      (p.returnPolicy ? '<div><strong>Returns:</strong> ' + String(p.returnPolicy).replace(/</g, '&lt;') + '</div>' : '') +
                      (p.warrantyInfo ? '<div><strong>Warranty:</strong> ' + String(p.warrantyInfo).replace(/</g, '&lt;') + '</div>' : '') +
                      '<div><strong>Payment:</strong> ' + (p.walletPayAllowed ? 'Wallet Pay ' : '') + (p.codAvailable ? '&bull; COD Available' : '') + ' &bull; Tax: GST ' + p.gstPercent + '%</div>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                hlHtml +
                spHtml +
                (p.fullDescription ? '<div style="margin-top:10px;font-size:12px;color:#334155;"><strong>Description:</strong><p style="margin:4px 0 0;">' + String(p.fullDescription).replace(/</g, '&lt;') + '</p></div>' : '');
              pdModal.style.display = 'flex';
            } catch (_) {}
          });
        });

        var pdClose = document.getElementById('closePdModal');
        var pdModalEl = document.getElementById('ecomProductDetailModal');
        if (pdModalEl && pdClose) {
          pdClose.addEventListener('click', function () { pdModalEl.style.display = 'none'; });
          pdModalEl.addEventListener('click', function (ev) { if (ev.target === pdModalEl) pdModalEl.style.display = 'none'; });
        }

        if (cartPill) {
          cartPill.addEventListener('click', function () {
            openQuickOtpModal('Checkout Cart (' + cartCount + ' items)', 'Verify your WhatsApp number to proceed to checkout.');
          });
        }
      })();
      // 11. 15-Minute Inactivity Auto-Logout Guard for OTP Logged-in USER Sessions
      (function initUserInactivityGuard() {
        try {
          var qp = new URLSearchParams(window.location.search || '');
          if (qp.get('reason') === 'inactivity_15m' && !USER_SESSION.loggedIn) {
            var banner = document.createElement('div');
            banner.style.cssText = 'position:fixed;top:16px;right:16px;z-index:99999;max-width:390px;background:#0F172A;color:#F8FAFC;border:1px solid rgba(56,189,248,0.45);border-radius:12px;padding:12px 14px;box-shadow:0 16px 36px rgba(2,6,23,0.35);font-size:12.5px;display:flex;align-items:flex-start;gap:10px;';
            banner.innerHTML = '<i class="fa fa-shield-halved" style="color:#38BDF8;font-size:16px;margin-top:2px;"></i><div style="flex:1;"><div style="font-weight:700;margin-bottom:2px;">Session Timed Out (15 Min Inactivity)</div><div style="color:#CBD5E1;">For your security, you were automatically logged out due to 15 minutes of inactivity.</div></div><button type="button" aria-label="Close" style="background:none;border:none;color:#94A3B8;cursor:pointer;font-size:16px;line-height:1;">&times;</button>';
            banner.querySelector('button').addEventListener('click', function () { banner.remove(); });
            document.body.appendChild(banner);
            setTimeout(function () { if (banner.parentNode) banner.remove(); }, 9000);
            qp.delete('reason');
            var nextUrl = window.location.pathname + (qp.toString() ? ('?' + qp.toString()) : '') + window.location.hash;
            window.history.replaceState({}, '', nextUrl);
          }
        } catch (_) {}

        if (!USER_SESSION || !USER_SESSION.loggedIn || window.__erWebUserIdleGuard) return;
        window.__erWebUserIdleGuard = true;

        var USER_IDLE_LIMIT_MS = 15 * 60 * 1000;
        var ACT_STORAGE_KEY = 'er_web_user_last_act_v1';
        var lastLocalAct = Date.now();
        var lastKeepaliveSent = 0;
        var loggingOut = false;

        function markUserActive() {
          var now = Date.now();
          lastLocalAct = now;
          try { localStorage.setItem(ACT_STORAGE_KEY, String(now)); } catch (_) {}
        }

        function getEffectiveLastAct() {
          try {
            var shared = Number(localStorage.getItem(ACT_STORAGE_KEY) || 0);
            return Math.max(lastLocalAct, shared);
          } catch (_) { return lastLocalAct; }
        }

        markUserActive();
        ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'].forEach(function (evName) {
          window.addEventListener(evName, markUserActive, { passive: true });
        });

        setInterval(async function () {
          if (loggingOut) return;
          var now = Date.now();
          var idleMs = now - getEffectiveLastAct();
          if (idleMs >= USER_IDLE_LIMIT_MS) {
            loggingOut = true;
            try {
              await fetch('/api/auth/logout', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ reason: 'inactivity_15m' }),
              });
            } catch (_) {}
            window.location.replace('/?reason=inactivity_15m');
            return;
          }
          var hasRecentInput = (now - lastLocalAct) < 30000 && lastLocalAct > lastKeepaliveSent;
          if (hasRecentInput) {
            try {
              var kaRes = await fetch('/api/auth/keepalive', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ active: true, isAdmin: false }),
              });
              if (kaRes.ok) lastKeepaliveSent = Date.now();
              if (kaRes.status === 401) {
                loggingOut = true;
                window.location.replace('/?reason=inactivity_15m');
              }
            } catch (_) {}
          }
        }, 15000);
      })();
    })();
  </script>
</body>
</html>`;

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(html);
  }

  return {
    sendFrontLandingPage,
    getWebsiteSettings,
  };
};
