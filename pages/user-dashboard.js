'use strict';

const { escapeHtml, useFullWidthContainers } = require('../lib/page-utils');
const { renderUserNavigation } = require('../config/user-panel-menu');
const { addPanelChrome } = require('../lib/panel-chrome');
const { getUserWalletData } = require('../lib/wallet-helper');

module.exports = function createPageModule({ db, adminUiRoot }) {
  function formatRupees(minorValue) {
    const minor = BigInt(minorValue || 0);
    return `${minor / 100n}.${String(minor % 100n).padStart(2, '0')}`;
  }

  function formatDateTime(isoString) {
    if (!isoString) return '-';
    try {
      const d = new Date(isoString);
      return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
    } catch {
      return String(isoString).replace('T', ' ').slice(0, 19);
    }
  }

  async function sendUserDashboard(user, response) {
    // 1. Fetch single unified wallet balance
    const balanceData = await getUserWalletData(db, user.id);
    const totalBal = balanceData.formatted.totalBalance;
    const totalMinor = BigInt(balanceData.balanceMinor || 0);

    // 2. Fetch news ticker, banner, and popup settings from website_settings
    let newsTickerText = 'Welcome to Easy Recharge Solution! Fast execution, smart API routing, and 24x7 real-time settlement. Keep your wallet balance updated for uninterrupted recharge transactions.';
    let newsTickerEnabled = true;
    let dashboardBannerEnabled = true;
    let dashboardBannerSrc = '/api/dashboard-banner';
    let dashboardPopupEnabled = false;
    let dashboardPopupLink = '';
    let dashboardPopupFrequency = 'session';
    let hasDashboardPopup = false;
    let dashboardPopupSrc = '/api/dashboard-popup-image';
    let popupUpdatedAt = String(Date.now());
    try {
      const wsRes = await db.query(`
        SELECT news_ticker, news_ticker_enabled,
               dashboard_banner_enabled, dashboard_banner_data, dashboard_banner_mime,
               (dashboard_popup_image_data IS NOT NULL) AS has_dashboard_popup,
               dashboard_popup_enabled, dashboard_popup_link, dashboard_popup_frequency,
               (login_popup_image_data IS NOT NULL) AS has_login_popup,
               login_popup_enabled, login_popup_link,
               updated_at, website_name
        FROM website_settings WHERE id = 1 LIMIT 1
      `);
      if (wsRes.rowCount > 0) {
        const row = wsRes.rows[0];
        if (row.updated_at) popupUpdatedAt = String(row.updated_at);
        if (row.news_ticker && row.news_ticker.trim()) {
          newsTickerText = row.news_ticker.trim();
        }
        if (row.news_ticker_enabled !== null && row.news_ticker_enabled !== undefined) {
          newsTickerEnabled = Boolean(row.news_ticker_enabled);
        }
        if (row.dashboard_banner_enabled !== null && row.dashboard_banner_enabled !== undefined) {
          dashboardBannerEnabled = Boolean(row.dashboard_banner_enabled);
        }
        if (row.dashboard_banner_data) {
          const mime = row.dashboard_banner_mime || 'image/png';
          const b64 = Buffer.isBuffer(row.dashboard_banner_data)
            ? row.dashboard_banner_data.toString('base64')
            : Buffer.from(row.dashboard_banner_data).toString('base64');
          dashboardBannerSrc = `data:${mime};base64,${b64}`;
        }

        // Smart popup detection: show dashboard popup, or fallback to website/login popup
        const hasDashImg = Boolean(row.has_dashboard_popup || row.dashboard_popup_image_data);
        const hasLoginImg = Boolean(row.has_login_popup || row.login_popup_image_data);
        if (hasDashImg) {
          hasDashboardPopup = true;
          dashboardPopupEnabled = row.dashboard_popup_enabled !== false;
          dashboardPopupLink = row.dashboard_popup_link || '';
          dashboardPopupFrequency = row.dashboard_popup_frequency || 'session';
          dashboardPopupSrc = '/api/dashboard-popup-image';
        } else if (hasLoginImg) {
          hasDashboardPopup = true;
          dashboardPopupEnabled = row.login_popup_enabled !== false;
          dashboardPopupLink = row.login_popup_link || '';
          dashboardPopupFrequency = 'session';
          dashboardPopupSrc = '/api/login-popup-image';
        }
      }
    } catch (_) {}

    // 3. Fetch KPI metrics in parallel (Today Purchase, Today Disputes, Pending Orders, Topups, Operator Summary)
    const [
      todayPurchaseRes,
      todayPurchaseDisputeRes,
      pendingPurchaseRes,
      todayTopupRes,
      todayOperatorPurchaseRes,
      recentTxnsRes,
    ] = await Promise.all([
      // A. Today Purchases (Buyer: user_id = user.id)
      db.query(`
        SELECT
          COUNT(*) AS total_count,
          COALESCE(SUM(amount_minor), 0) AS total_val,
          COUNT(*) FILTER (WHERE status = 'successful') AS success_count,
          COALESCE(SUM(amount_minor) FILTER (WHERE status = 'successful'), 0) AS success_val
        FROM recharge_orders
        WHERE user_id = $1
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
      `, [user.id]).catch(() => ({ rows: [{}] })),

      // B. Today Purchase Dispute (Buyer disputes raised today)
      db.query(`
        SELECT
          COUNT(*) AS count,
          COALESCE(SUM(amount_minor), 0) AS val
        FROM recharge_orders
        WHERE user_id = $1
          AND dispute_status IN ('pending', 'accepted', 'rejected')
          AND (COALESCE(dispute_created_at, created_at) AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
      `, [user.id]).catch(() => ({ rows: [{}] })),

      // C. Pending Purchase (Buyer: status in ('pending', 'processing'))
      db.query(`
        SELECT
          COUNT(*) AS count,
          COALESCE(SUM(amount_minor), 0) AS val
        FROM recharge_orders
        WHERE user_id = $1
          AND status IN ('pending', 'processing')
      `, [user.id]).catch(() => ({ rows: [{}] })),

      // D. Today Wallet Topup Requests (Approved or Total placed today)
      db.query(`
        SELECT
          COUNT(*) AS total_count,
          COALESCE(SUM(amount_minor), 0) AS total_val,
          COUNT(*) FILTER (WHERE status = 'approved') AS approved_count,
          COALESCE(SUM(amount_minor) FILTER (WHERE status = 'approved'), 0) AS approved_val
        FROM wallet_fund_requests
        WHERE user_id = $1
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
      `, [user.id]).catch(() => ({ rows: [{}] })),

      // E. Today Purchase Summary Operator Wise (Buyer)
      db.query(`
        SELECT
          COALESCE(o.operator_name, r.operator_name, 'Other') AS op_name,
          COUNT(*)::int AS txn_count,
          COALESCE(SUM(r.amount_minor), 0)::bigint AS amount_minor,
          COALESCE(SUM(r.margin_minor), 0)::bigint AS margin_minor
        FROM recharge_orders r
        LEFT JOIN operator_definitions o ON o.id = r.operator_id
        WHERE r.user_id = $1
          AND r.status = 'successful'
          AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
        GROUP BY COALESCE(o.operator_name, r.operator_name, 'Other')
        ORDER BY amount_minor DESC, txn_count DESC
      `, [user.id]).catch(() => ({ rows: [] })),

      // F. Recent 6 purchase transactions for this user
      db.query(`
        SELECT r.id, r.mobile_number, r.operator_name, r.circle_name, r.amount_minor,
               r.status, r.provider_reference, r.idempotency_key, r.created_at,
               'Purchase' AS txn_role
        FROM recharge_orders r
        WHERE r.user_id = $1
        ORDER BY r.created_at DESC
        LIMIT 6
      `, [user.id]).catch(() => ({ rows: [] })),
    ]);

    // Parse Today Purchase
    const tBuyRow = todayPurchaseRes.rows[0] || {};
    const todayBuyCount = Number(tBuyRow.success_count ?? tBuyRow.total_count ?? 0);
    const todayBuyVal = formatRupees(tBuyRow.success_val ?? tBuyRow.total_val ?? 0);

    // Parse Today Purchase Dispute
    const tBuyDispRow = todayPurchaseDisputeRes.rows[0] || {};
    const todayBuyDispCount = Number(tBuyDispRow.count || 0);
    const todayBuyDispVal = formatRupees(tBuyDispRow.val || 0);

    // Parse Pending Purchase
    const pBuyRow = pendingPurchaseRes.rows[0] || {};
    const pendingBuyCount = Number(pBuyRow.count || 0);
    const pendingBuyVal = formatRupees(pBuyRow.val || 0);

    // Parse Today Topup
    const topupRow = todayTopupRes.rows[0] || {};
    const todayTopupCount = Number(topupRow.approved_count || topupRow.total_count || 0);
    const todayTopupVal = formatRupees(topupRow.approved_val || topupRow.total_val || 0);

    // Build Today Purchase Summary Operator Wise Table
    const purchaseOpRows = todayOperatorPurchaseRes.rows || [];
    let purchaseTotalTxns = 0;
    let purchaseTotalAmountMinor = 0n;
    let purchaseTotalMarginMinor = 0n;

    for (const row of purchaseOpRows) {
      purchaseTotalTxns += Number(row.txn_count || 0);
      purchaseTotalAmountMinor += BigInt(row.amount_minor || 0);
      purchaseTotalMarginMinor += BigInt(row.margin_minor || 0);
    }
    const purchaseOverallAvgMargin = purchaseTotalAmountMinor > 0n
      ? `${(Number(purchaseTotalMarginMinor * 10000n / purchaseTotalAmountMinor) / 100).toFixed(2)}%`
      : '0.00%';

    const purchaseOpRowsHtml = purchaseOpRows.length > 0
      ? purchaseOpRows.map((r, idx) => {
        const amt = BigInt(r.amount_minor || 0);
        const mgn = BigInt(r.margin_minor || 0);
        const pct = amt > 0n ? `${(Number(mgn * 10000n / amt) / 100).toFixed(2)}%` : '0.00%';
        return `
          <tr>
            <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
            <td class="font-weight-bold text-dark">${escapeHtml(r.op_name || 'Operator')}</td>
            <td class="text-center"><span class="badge badge-light border font-weight-bold">${Number(r.txn_count || 0)}</span></td>
            <td class="text-right font-weight-bold text-dark font-monospace">₹${formatRupees(amt)}</td>
            <td class="text-right font-weight-bold text-info font-monospace">${pct}</td>
          </tr>
        `;
      }).join('')
      : `<tr><td colspan="5" class="text-center py-3 text-muted"><i class="fa fa-shopping-cart mb-1 d-block opacity-50"></i>No purchase transactions completed today.</td></tr>`;

    // Format Recent Transactions rows
    const recentRows = recentTxnsRes.rows || [];
    const recentRowsHtml = recentRows.length > 0
      ? recentRows.map((r) => {
        let statusBadge = '';
        if (r.status === 'successful') {
          statusBadge = '<span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i> Success</span>';
        } else if (r.status === 'pending' || r.status === 'processing') {
          statusBadge = '<span class="badge badge-warning text-dark px-2 py-1"><i class="fa fa-clock mr-1"></i> Pending</span>';
        } else if (r.status === 'refunded') {
          statusBadge = '<span class="badge badge-info px-2 py-1"><i class="fa fa-undo mr-1"></i> Refunded</span>';
        } else {
          statusBadge = '<span class="badge badge-danger px-2 py-1"><i class="fa fa-times-circle mr-1"></i> Failed</span>';
        }

        const roleBadge = r.txn_role === 'Purchase'
          ? '<span class="badge badge-primary px-2 py-1"><i class="fa fa-cart-shopping mr-1"></i> Purchase</span>'
          : '<span class="badge badge-dark px-2 py-1"><i class="fa fa-chart-line mr-1"></i> Sale</span>';

        return `
          <tr>
            <td class="small text-muted font-monospace">${escapeHtml(formatDateTime(r.created_at))}</td>
            <td>${roleBadge}</td>
            <td class="font-weight-bold text-dark font-monospace">${escapeHtml(r.mobile_number || '-')}</td>
            <td>
              <span class="badge badge-light border text-dark font-weight-bold">${escapeHtml(r.operator_name || 'Operator')}</span>
              <span class="badge badge-light text-muted">${escapeHtml(r.circle_name || 'All')}</span>
            </td>
            <td class="text-right font-weight-bold text-dark font-monospace">₹${formatRupees(r.amount_minor)}</td>
            <td class="text-center">${statusBadge}</td>
            <td class="small text-muted font-monospace">${escapeHtml(r.provider_reference || r.idempotency_key || '-')}</td>
          </tr>
        `;
      }).join('')
      : `<tr><td colspan="7" class="text-center py-4 text-muted"><i class="fa fa-inbox mb-2 d-block" style="font-size:24px;"></i>No transactions recorded yet today.</td></tr>`;

    // 4. Build Complete Page HTML
    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>User Dashboard - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  ${dashboardBannerEnabled ? `<link rel="preload" as="image" href="${dashboardBannerSrc.startsWith('data:') ? dashboardBannerSrc : '/api/dashboard-banner'}">` : ''}
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/css/style.css">
  <link rel="stylesheet" href="/assets/css/dark.css">
  <link rel="stylesheet" href="/assets/css/skins.css">
  <link rel="stylesheet" href="/assets/css/icons.css">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    body {
      background-color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #1e293b;
    }
    .user-dashboard-container {
      padding: 10px 18px 38px;
    }

    /* Top Horizontal Dashboard Banner (compact vertical height, clean responsive fit) */
    .user-dashboard-banner-container {
      width: 100% !important;
      max-width: 100% !important;
      height: 120px !important;
      max-height: 120px !important;
      border-radius: 8px;
      overflow: hidden;
      margin-top: 0 !important;
      margin-bottom: 14px !important;
      border: 1px solid #e2e8f0;
      box-shadow: 0 3px 10px rgba(0,0,0,0.05);
      background: #ffffff;
      padding: 0 !important;
      display: block !important;
      line-height: 0;
    }
    .user-dashboard-banner-img {
      width: 100% !important;
      max-width: 100% !important;
      height: 120px !important;
      max-height: 120px !important;
      display: block !important;
      object-fit: cover !important;
      object-position: center !important;
      border-radius: 8px !important;
      margin: 0 !important;
    }
    @media (max-width: 768px) {
      .user-dashboard-banner-container,
      .user-dashboard-banner-img {
        height: 85px !important;
        max-height: 85px !important;
      }
    }

    /* Running News Bar directly touching below menu bar */
    .user-news-ticker-strip {
      background: #ffffff;
      border-top: 1px solid #e2e8f0;
      border-bottom: 2px solid #cbd5e1;
      height: 38px;
      line-height: 38px;
      display: flex;
      align-items: center;
      position: relative;
      z-index: 100;
      box-shadow: 0 2px 5px rgba(0,0,0,0.03);
      margin-top: 0;
      margin-bottom: 16px;
      padding: 0 16px;
      overflow: hidden;
    }
    .news-badge {
      display: inline-flex;
      align-items: center;
      background: linear-gradient(135deg, #ef4444 0%, #b91c1c 100%);
      color: #ffffff;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.5px;
      padding: 2px 10px;
      height: 24px;
      line-height: 20px;
      border-radius: 4px;
      box-shadow: 0 2px 6px rgba(239, 68, 68, 0.35);
      margin-right: 14px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .live-pulse-dot {
      width: 7px;
      height: 7px;
      background-color: #ffffff;
      border-radius: 50%;
      margin-right: 6px;
      display: inline-block;
      animation: pulse-live 1.5s infinite;
    }
    @keyframes pulse-live {
      0% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.3; transform: scale(0.8); }
      100% { opacity: 1; transform: scale(1); }
    }
    .news-marquee-wrapper {
      flex-grow: 1;
      overflow: hidden;
      white-space: nowrap;
      position: relative;
    }
    .news-marquee-content {
      display: inline-block;
      padding-left: 100%;
      animation: tickerMarquee 38s linear infinite;
      font-size: 13px;
      font-weight: 500;
      color: #334155;
    }
    .news-marquee-content:hover {
      animation-play-state: paused;
      cursor: default;
    }
    @keyframes tickerMarquee {
      0% { transform: translate3d(0, 0, 0); }
      100% { transform: translate3d(-100%, 0, 0); }
    }

    /* Top Wallet Cards */
    .top-wallet-card {
      border-radius: 14px;
      padding: 20px 24px;
      position: relative;
      overflow: hidden;
      box-shadow: 0 4px 18px rgba(0,0,0,0.06);
      transition: transform 0.2s ease, box-shadow 0.2s ease;
      height: 100%;
      border: 1px solid rgba(226, 232, 240, 0.8);
      background: #ffffff;
    }
    .top-wallet-card:hover {
      transform: translateY(-3px);
      box-shadow: 0 10px 26px rgba(0,0,0,0.1);
    }
    .wallet-card-bg-single {
      background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%);
      color: #ffffff;
      border: none;
    }
    .wallet-card-bg-buyer {
      background: linear-gradient(135deg, #065f46 0%, #10b981 100%);
      color: #ffffff;
      border: none;
    }
    .wallet-card-bg-seller {
      background: linear-gradient(135deg, #312e81 0%, #6366f1 100%);
      color: #ffffff;
      border: none;
    }
    .wallet-card-bg-lien {
      background: #ffffff;
      border-left: 5px solid #f59e0b;
      color: #1e293b;
    }
    .wallet-card-bg-available {
      background: #ffffff;
      border-left: 5px solid #10b981;
      color: #1e293b;
    }
    .wallet-card-watermark {
      position: absolute;
      right: -10px;
      bottom: -15px;
      font-size: 85px;
      opacity: 0.12;
      pointer-events: none;
    }
    .wallet-amount-lg {
      font-size: 32px;
      font-weight: 800;
      letter-spacing: -0.5px;
      line-height: 1.15;
      margin: 8px 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
    }

    /* KPI Metric Cards */
    .kpi-stat-card {
      background: #ffffff;
      border-radius: 12px;
      padding: 18px 20px;
      box-shadow: 0 3px 14px rgba(0,0,0,0.04);
      border: 1px solid #e2e8f0;
      position: relative;
      overflow: hidden;
      transition: all 0.2s ease;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kpi-stat-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 8px 24px rgba(0,0,0,0.08);
      border-color: #cbd5e1;
    }
    .kpi-card-today-purchase { border-top: 4px solid #2563eb; }
    .kpi-card-today-sales { border-top: 4px solid #10b981; }
    .kpi-card-today-purchase-disp { border-top: 4px solid #f59e0b; }
    .kpi-card-today-sales-disp { border-top: 4px solid #ef4444; }
    .kpi-card-pending-purchase { border-top: 4px solid #06b6d4; }
    .kpi-card-pending-sales { border-top: 4px solid #8b5cf6; }
    .kpi-card-today-topup { border-top: 4px solid #0d9488; }
    .kpi-card-today-redeem { border-top: 4px solid #4f46e5; }

    .kpi-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .kpi-title {
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #64748b;
      margin: 0;
    }
    .kpi-icon-bubble {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
    }
    .bubble-blue { background: #eff6ff; color: #2563eb; }
    .bubble-green { background: #ecfdf5; color: #10b981; }
    .bubble-amber { background: #fffbeb; color: #f59e0b; }
    .bubble-red { background: #fef2f2; color: #ef4444; }
    .bubble-cyan { background: #ecfeff; color: #06b6d4; }
    .bubble-purple { background: #f5f3ff; color: #8b5cf6; }
    .bubble-teal { background: #f0fdfa; color: #0d9488; }
    .bubble-indigo { background: #eef2ff; color: #4f46e5; }

    .kpi-body {
      margin-bottom: 12px;
    }
    .kpi-val-number {
      font-size: 26px;
      font-weight: 800;
      color: #0f172a;
      line-height: 1.1;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
    }
    .kpi-count-pill {
      font-size: 12px;
      font-weight: 700;
      padding: 3px 10px;
      border-radius: 20px;
      display: inline-block;
      margin-top: 6px;
    }
    .pill-blue { background: #dbeafe; color: #1e40af; }
    .pill-green { background: #d1fae5; color: #065f46; }
    .pill-amber { background: #fef3c7; color: #92400e; }
    .pill-red { background: #fee2e2; color: #991b1b; }
    .pill-cyan { background: #cffafe; color: #155e75; }
    .pill-purple { background: #ede9fe; color: #5b21b6; }
    .pill-teal { background: #ccfbf1; color: #115e59; }
    .pill-indigo { background: #e0e7ff; color: #3730a3; }

    .kpi-footer-link {
      font-size: 12px;
      font-weight: 600;
      color: #475569;
      text-decoration: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-top: 1px solid #f1f5f9;
      padding-top: 10px;
      margin-top: 4px;
      transition: color 0.15s ease;
    }
    .kpi-footer-link:hover {
      color: #2563eb;
      text-decoration: none;
    }

    /* Quick Shortcuts Grid */
    .shortcut-pill-btn {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 12px 16px;
      font-size: 13px;
      font-weight: 600;
      color: #334155;
      display: flex;
      align-items: center;
      gap: 10px;
      transition: all 0.2s ease;
      text-decoration: none;
      box-shadow: 0 2px 4px rgba(0,0,0,0.02);
    }
    .shortcut-pill-btn:hover {
      background: #2563eb;
      color: #ffffff;
      border-color: #2563eb;
      text-decoration: none;
      transform: translateY(-2px);
      box-shadow: 0 4px 12px rgba(37,99,235,0.25);
    }
    .shortcut-pill-btn i {
      font-size: 16px;
    }

    /* Dashboard theme override: exact admin 3D/frosted visual system */
    body {
      --admin-bg: linear-gradient(135deg, #edf4fb 0%, #f6f9fd 48%, #eaf2fb 100%);
      --admin-ink: #0f2942;
      --admin-muted: #5b7087;
      --admin-cyan: #0284c7;
      --admin-cyan-soft: #e0f2fe;
      --admin-card: linear-gradient(155deg, rgba(255,255,255,.96), rgba(242,248,254,.92));
      --admin-shadow: 0 12px 26px -10px rgba(24,58,102,.16), 0 3px 8px -2px rgba(24,58,102,.08), inset 0 1px 1px rgba(255,255,255,.98);
      background: var(--admin-bg) !important;
      color: var(--admin-ink) !important;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
    }
    .user-dashboard-container { padding: 4px 8px 8px; }
    .user-dashboard-container h2 { color: var(--admin-ink) !important; font-size: 21px; }
    .user-dashboard-container > .d-flex.justify-content-between.align-items-center { min-height: 52px; margin-bottom: 9px !important; }
    .user-dashboard-container > .d-flex.justify-content-between.align-items-center p { color: var(--admin-muted) !important; }
    .user-dashboard-container .mb-4 { margin-bottom: 9px !important; }
    .user-dashboard-container .mb-3 { margin-bottom: 7px !important; }
    .user-dashboard-banner-container { height: 72px !important; max-height: 72px !important; border-radius: 10px; border: 1px solid rgba(255,255,255,.95); box-shadow: var(--admin-shadow); margin-bottom: 6px !important; }
    .user-dashboard-banner-img { height: 72px !important; max-height: 72px !important; border-radius: 10px !important; }
    .user-news-ticker-strip { height: 34px; line-height: 34px; margin-bottom: 9px; border: 1px solid rgba(255,255,255,.95); border-radius: 8px; background: rgba(255,255,255,.82); box-shadow: 0 5px 14px rgba(24,58,102,.06); }
    .news-badge { height: 22px; line-height: 18px; border-radius: 6px; background: linear-gradient(145deg,#f87171,#e34e58); box-shadow: 0 4px 10px rgba(227,78,88,.18); }
    .news-marquee-content { color: var(--admin-muted); }
    .top-wallet-card,
    .kpi-stat-card,
    .card { background: var(--admin-card) !important; border: 1px solid rgba(255,255,255,.92) !important; border-radius: 10px !important; box-shadow: var(--admin-shadow) !important; }
    .top-wallet-card { min-height: 88px; padding: 10px 14px; }
    .wallet-card-bg-single { background: linear-gradient(145deg,#e0f2fe,#cce7fc) !important; color: var(--admin-ink) !important; border: 1px solid #bae6fd !important; }
    .wallet-card-bg-single .badge,
    .wallet-card-bg-single .btn-light { background: rgba(255,255,255,.88) !important; color: #0369a1 !important; border: 1px solid rgba(186,230,253,.95) !important; }
    .wallet-card-bg-single .btn-outline-light { color: #0369a1 !important; border-color: #7dd3fc !important; }
    .wallet-card-bg-single [style*="rgba(255,255,255"] { border-top-color: rgba(3,105,161,.12) !important; }
    .wallet-amount-lg { font-size: 27px; color: var(--admin-ink); letter-spacing: 0; margin: 5px 0; }
    .wallet-card-watermark { color: #0284c7; }
    .kpi-stat-card { min-height: 82px; padding: 8px 10px; border-top-width: 3px !important; border-radius:15px!important; box-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1px 1px rgba(255,255,255,.98)!important; }
    .kpi-card-today-purchase { border-top-color: #0284c7 !important; }
    .kpi-card-today-sales { border-top-color: #22a699 !important; }
    .kpi-card-today-purchase-disp { border-top-color: #e5a84b !important; }
    .kpi-card-today-sales-disp { border-top-color: #e34e58 !important; }
    .kpi-card-pending-purchase { border-top-color: #38bdf8 !important; }
    .kpi-card-pending-sales { border-top-color: #8b78d7 !important; }
    .kpi-card-today-topup { border-top-color: #169b8a !important; }
    .kpi-card-today-redeem { border-top-color: #607dc6 !important; }
    .kpi-header { margin-bottom: 3px; }
    .kpi-stat-card:hover { transform:translateY(-2px); box-shadow:0 16px 32px -10px rgba(24,58,102,.22),0 6px 14px -3px rgba(24,58,102,.10)!important; }
    .kpi-body { margin-bottom: 3px; }

    .kpi-title { color: var(--admin-muted); font-size: 11.5px; }
    .kpi-icon-bubble { width: 34px; height: 34px; border-radius: 9px; background: #e0f2fe; color: #0284c7; }
    .kpi-val-number { font-size: 18px; color: var(--admin-ink); }
    .kpi-count-pill { border-radius: 6px; font-size: 11px; }
    .kpi-footer-link { color: var(--admin-muted); border-top-color: rgba(193,210,228,.55); padding-top: 7px; }
    .kpi-footer-link:hover { color: #0284c7; }
    .shortcut-pill-btn { min-height: 42px; border-radius: 8px; border: 1px solid rgba(255,255,255,.92); background: var(--admin-card); color: var(--admin-ink); box-shadow: 0 5px 12px rgba(24,58,102,.08); }
    .shortcut-pill-btn:hover { background: #e0f2fe; color: #0369a1; border-color: #bae6fd; box-shadow: 0 8px 16px rgba(14,165,233,.14); }
    .btn-primary { background: linear-gradient(145deg,#38bdf8,#0284c7) !important; border: 1px solid #0284c7 !important; border-radius: 6px; box-shadow: 0 5px 12px rgba(14,165,233,.18); }
    .btn-outline-secondary { background: rgba(255,255,255,.82) !important; color: #475d75 !important; border: 1px solid #cbd5e1 !important; border-radius: 6px; }
    .table { margin-bottom: 0; color: var(--admin-ink); }
    .table thead th { background: #eef6fd; color: #3e5a73; border-color: #dbe8f4; font-size: 11.5px; }
    .table tbody td { border-color: #edf2f7; font-size: 12.5px; padding: 7px 9px; }
    .table-hover tbody tr:hover { background: #edf7ff; }
    .card-header { background: rgba(255,255,255,.72) !important; border-bottom: 1px solid #dbe8f4 !important; padding: 9px 12px; }
    .card-footer { background: rgba(255,255,255,.72) !important; border-top: 1px solid #dbe8f4 !important; }
    .badge { border-radius: 5px; }
    .compact-welcome-row { min-height: 46px; margin: 5px 0 6px; padding: 6px 9px; border: 1px solid rgba(255,255,255,.95); border-radius: 9px; background: var(--admin-card); box-shadow: var(--admin-shadow); }
    .compact-welcome-row h2 { font-size: 18px !important; margin: 0 0 3px !important; }
    .compact-user-balance { font-size: 20px; line-height: 1.1; color: #0f2942; font-weight: 900; }
    .compact-live-news { min-width: 38%; max-width: 44%; height: 38px; display:flex; align-items:center; gap:8px; overflow:hidden; border-left:1px solid #dbe8f4; padding-left:12px; }
    .compact-live-news strong { color:#d94f59;font-size:10.5px;text-transform:uppercase;white-space:nowrap; }
    .compact-live-news span { color:#5b7087;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }
    .dashboard-lower-card .card-body { max-height: 210px; overflow-y:auto; }
    .operator-summary-card .card-body { max-height: 58px; overflow-y: auto; }
    .operator-summary-card .card-header { padding: 7px 10px !important; }
    .operator-summary-card table thead th { position: sticky; top: 0; z-index: 2; }
    .quick-actions-card .card-body { padding: 2px 5px !important; }
    .quick-actions-card .row > [class*="col-"] { margin-bottom: 2px !important; }
    .user-dashboard-container > .card:last-child .card-header { padding: 6px 9px !important; }
    .user-dashboard-container > .card:last-child .card-body { max-height: 48px; overflow-y: auto; }
    .user-dashboard-container > .card:last-child table td,
    .user-dashboard-container > .card:last-child table th { padding: 4px 7px !important; }
    .shortcut-pill-btn { min-height:32px!important;padding:5px 8px!important;font-size:11.5px!important }
    .user-dashboard-container .row.mb-4 { margin-bottom:8px!important }.user-dashboard-container .row.mb-3 { margin-bottom:5px!important }
    @media (max-width:991px){.compact-live-news{min-width:100%;max-width:100%;border-left:0;border-top:1px solid #dbe8f4;padding:8px 0 0;margin-top:6px}.compact-welcome-row{align-items:flex-start!important}.compact-welcome-row h2{font-size:16px!important}}
    @media (max-width:768px){.user-dashboard-container{padding:6px 6px 14px}.user-dashboard-banner-container,.user-dashboard-banner-img{height:82px!important;max-height:82px!important}.top-wallet-card,.kpi-stat-card{min-height:110px}.wallet-amount-lg{font-size:20px}}
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">

    <div class="user-dashboard-container">
      ${dashboardBannerEnabled ? `
      <!-- Top Dashboard Banner -->
      <div class="user-dashboard-banner-container">
        <img src="${dashboardBannerSrc}" alt="Dashboard Banner" class="user-dashboard-banner-img" fetchpriority="high">
      </div>` : ''}

      <!-- Compact Welcome and Balance Header -->
      <div class="compact-welcome-row d-flex justify-content-between align-items-center flex-wrap">
        <div>
          <h2 class="font-weight-bold text-dark">Welcome, ${escapeHtml(user.name || user.username)}</h2>
          <div class="compact-user-balance">Balance: ₹${totalBal}</div>
        </div>
        ${newsTickerEnabled ? `<div class="compact-live-news"><strong><i class="fa fa-bullhorn mr-1"></i> Live News</strong><span>${escapeHtml(newsTickerText)}</span></div>` : ''}
      </div>

      <!-- 3. KPI METRIC CARDS (Buyer Metrics) -->
      <div class="row mb-3">
        <!-- 1. Today Purchase -->
        <div class="col-xl-3 col-lg-3 col-md-6 col-sm-6 mb-3">
          <div class="kpi-stat-card kpi-card-today-purchase">
            <div class="kpi-header">
              <span class="kpi-title">Today Purchase</span>
              <div class="kpi-icon-bubble bubble-blue">
                <i class="fa fa-shopping-cart"></i>
              </div>
            </div>
            <div class="kpi-body">
              <div class="kpi-val-number">₹${todayBuyVal}</div>
              <span class="kpi-count-pill pill-blue">
                <i class="fa fa-check mr-1"></i> ${todayBuyCount} Orders
              </span>
            </div>
            <a href="/buyer/purchase-txn" class="kpi-footer-link">
              <span>View Purchase History</span>
              <i class="fa fa-arrow-right"></i>
            </a>
          </div>
        </div>

        <!-- 2. Pending Purchase -->
        <div class="col-xl-3 col-lg-3 col-md-6 col-sm-6 mb-3">
          <div class="kpi-stat-card kpi-card-pending-purchase">
            <div class="kpi-header">
              <span class="kpi-title">Pending Purchase</span>
              <div class="kpi-icon-bubble bubble-cyan">
                <i class="fa fa-clock"></i>
              </div>
            </div>
            <div class="kpi-body">
              <div class="kpi-val-number" style="color:#0891b2;">₹${pendingBuyVal}</div>
              <span class="kpi-count-pill pill-cyan">
                <i class="fa fa-hourglass-half mr-1"></i> ${pendingBuyCount} Pending
              </span>
            </div>
            <a href="/buyer/purchase-txn" class="kpi-footer-link">
              <span>Track Pending Purchases</span>
              <i class="fa fa-arrow-right"></i>
            </a>
          </div>
        </div>

        <!-- 3. Today Purchase Dispute -->
        <div class="col-xl-3 col-lg-3 col-md-6 col-sm-6 mb-3">
          <div class="kpi-stat-card kpi-card-today-purchase-disp">
            <div class="kpi-header">
              <span class="kpi-title">Today Purchase Dispute</span>
              <div class="kpi-icon-bubble bubble-amber">
                <i class="fa fa-triangle-exclamation"></i>
              </div>
            </div>
            <div class="kpi-body">
              <div class="kpi-val-number text-warning">₹${todayBuyDispVal}</div>
              <span class="kpi-count-pill pill-amber">
                <i class="fa fa-flag mr-1"></i> ${todayBuyDispCount} Disputes
              </span>
            </div>
            <a href="/buyer/recharge-dispute" class="kpi-footer-link">
              <span>Manage Buyer Disputes</span>
              <i class="fa fa-arrow-right"></i>
            </a>
          </div>
        </div>

        <!-- 4. Today Total Topup -->
        <div class="col-xl-3 col-lg-3 col-md-6 col-sm-6 mb-3">
          <div class="kpi-stat-card kpi-card-today-topup">
            <div class="kpi-header">
              <span class="kpi-title">Today Topup</span>
              <div class="kpi-icon-bubble bubble-teal">
                <i class="fa fa-money-bill-transfer"></i>
              </div>
            </div>
            <div class="kpi-body">
              <div class="kpi-val-number" style="color:#0d9488;">₹${todayTopupVal}</div>
              <span class="kpi-count-pill pill-teal">
                <i class="fa fa-circle-check mr-1"></i> ${todayTopupCount} Approved
              </span>
            </div>
            <a href="/fund/wallet-topup-request" class="kpi-footer-link">
              <span>Topup Requests</span>
              <i class="fa fa-arrow-right"></i>
            </a>
          </div>
        </div>
      </div>

      <!-- 4. OPERATOR WISE SUMMARY (Today Purchase) -->
      <div class="row mb-4">
        <!-- Purchase Summary Operator Wise -->
        <div class="col-lg-12 mb-4">
          <div class="card operator-summary-card border-0 shadow-sm rounded-3 h-100">
            <div class="card-header bg-white py-3 border-bottom d-flex align-items-center justify-content-between">
              <h6 class="font-weight-bold text-dark mb-0">
                <i class="fa fa-cart-shopping text-primary mr-2"></i> Today Purchase Summary (Operator Wise)
              </h6>
              <span class="badge badge-primary px-2 py-1">Buyer</span>
            </div>
            <div class="card-body p-0">
              <div class="table-responsive">
                <table class="table table-hover table-striped mb-0 text-nowrap">
                  <thead class="bg-light text-uppercase small text-muted font-weight-bold">
                    <tr>
                      <th class="text-center" style="width: 45px;">#</th>
                      <th>Operator</th>
                      <th class="text-center">Txns</th>
                      <th class="text-right">Amount (₹)</th>
                      <th class="text-right">Avg Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${purchaseOpRowsHtml}
                  </tbody>
                  <tfoot class="bg-light font-weight-bold border-top">
                    <tr class="table-active">
                      <td colspan="2" class="text-uppercase text-dark">Total</td>
                      <td class="text-center text-dark">${purchaseTotalTxns}</td>
                      <td class="text-right text-dark font-monospace">₹${formatRupees(purchaseTotalAmountMinor)}</td>
                      <td class="text-right text-info font-monospace">${purchaseOverallAvgMargin}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Quick Shortcuts -->
      <div class="card quick-actions-card border-0 shadow-sm rounded-3 mb-4">
        <div class="card-body p-3">
          <div class="d-flex align-items-center justify-content-between mb-3">
            <h6 class="font-weight-bold text-dark mb-0 text-uppercase small" style="letter-spacing: 0.5px;">
              <i class="fa fa-compass text-primary mr-2"></i> Quick Actions &amp; Direct Shortcuts
            </h6>
            <span class="badge badge-light border text-muted">User Portal</span>
          </div>
          <div class="row">
            <div class="col-md-3 col-sm-6 col-6 mb-2">
              <a href="/buyer/purchase-txn" class="shortcut-pill-btn">
                <i class="fa fa-cart-shopping text-primary"></i> <span>Purchase Txn</span>
              </a>
            </div>
            <div class="col-md-3 col-sm-6 col-6 mb-2">
              <a href="/fund/wallet-topup-request" class="shortcut-pill-btn">
                <i class="fa fa-money-bill-transfer text-info"></i> <span>Wallet Topup</span>
              </a>
            </div>
            <div class="col-md-3 col-sm-6 col-6 mb-2">
              <a href="/buyer/margin" class="shortcut-pill-btn">
                <i class="fa fa-tags text-warning"></i> <span>Buyer Margin</span>
              </a>
            </div>
            <div class="col-md-3 col-sm-6 col-6 mb-2">
              <a href="/buyer/api-document" class="shortcut-pill-btn">
                <i class="fa fa-code text-purple" style="color:#8b5cf6;"></i> <span>API Docs</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <!-- Recent Live Transactions Table -->
      <div class="card border-0 shadow-sm rounded-3">
        <div class="card-header bg-white py-3 border-bottom d-flex align-items-center justify-content-between">
          <h6 class="font-weight-bold text-dark mb-0">
            <i class="fa fa-list-check text-primary mr-2"></i> Recent Recharge Activity
          </h6>
          <div>
            <a href="/buyer/purchase-txn" class="btn btn-outline-primary btn-sm font-weight-bold">Purchase Report</a>
          </div>
        </div>
        <div class="card-body p-0">
          <div class="table-responsive">
            <table class="table table-hover table-striped mb-0 text-nowrap">
              <thead class="bg-light text-uppercase small text-muted font-weight-bold">
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Role</th>
                  <th>Number</th>
                  <th>Operator &amp; Circle</th>
                  <th class="text-right">Amount</th>
                  <th class="text-center">Status</th>
                  <th>Ref ID</th>
                </tr>
              </thead>
              <tbody>
                ${recentRowsHtml}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

<script src="/assets/js/jquery-3.5.1.min.js"></script>
${(hasDashboardPopup && dashboardPopupEnabled) ? `
<!-- Dashboard Notice Popup Modal -->
<div id="dashboardNoticeModal" style="display:flex;position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(15,23,42,0.8);z-index:999999;align-items:center;justify-content:center;padding:16px;-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);">
  <div style="position:relative;background:#ffffff;border-radius:12px;max-width:550px;width:100%;box-shadow:0 25px 50px -12px rgba(0,0,0,0.5);overflow:hidden;animation:dashPopupFadeIn 0.25s ease-out;">
    <button type="button" id="closeDashboardNoticeModal" style="position:absolute;top:10px;right:10px;z-index:10;width:34px;height:34px;border-radius:50%;background:rgba(0,0,0,0.65);color:#fff;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:20px;line-height:1;transition:background 0.2s;" aria-label="Close">&times;</button>
    ${dashboardPopupLink ? `<a href="${escapeHtml(dashboardPopupLink)}" target="_blank" rel="noopener noreferrer" style="display:block;cursor:pointer;">` : ''}
      <img src="${dashboardPopupSrc}?v=${encodeURIComponent(popupUpdatedAt)}" alt="Dashboard Notice" style="width:100%;height:auto;display:block;max-height:80vh;object-fit:contain;">
    ${dashboardPopupLink ? `</a>` : ''}
  </div>
</div>
<script>
  (function(){
    var m = document.getElementById('dashboardNoticeModal');
    var c = document.getElementById('closeDashboardNoticeModal');
    if (!m || !c) return;
    var freq = ${JSON.stringify(dashboardPopupFrequency || 'session')};
    var popupKey = 'dashboard_popup_seen_' + ${JSON.stringify(popupUpdatedAt)};
    if (freq === 'session') {
      if (sessionStorage.getItem(popupKey)) {
        m.style.display = 'none';
        return;
      }
    }
    m.style.display = 'flex';
    function dismiss() {
      m.style.display = 'none';
      try {
        if (freq === 'session') {
          sessionStorage.setItem(popupKey, '1');
        }
      } catch (_) {}
    }
    c.onclick = dismiss;
    m.onclick = function(e) { if (e.target === m) dismiss(); };
  })();
</script>
<style>
@keyframes dashPopupFadeIn {
  from { opacity: 0; transform: scale(0.95); }
  to { opacity: 1; transform: scale(1); }
}
</style>
` : ''}
<script src="/assets/plugins/bootstrap/js/bootstrap.bundle.min.js"></script>
<script src="/assets/plugins/horizontal-menu/horizontal.js"></script>
<script src="/auth-client.js"></script>
</body>
</html>`;

    const fullHtml = useFullWidthContainers(html);
    const framedHtml = await addPanelChrome(fullHtml, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/dashboard',
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; img-src 'self' data:; font-src 'self' data: https://cdnjs.cloudflare.com; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    });
    response.end(framedHtml);
  }

  return { sendUserDashboard };
};
