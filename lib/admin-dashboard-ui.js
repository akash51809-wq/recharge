'use strict';

/**
 * 3D Frosted / Neumorphic UI renderer for the Admin Dashboard.
 * Preserves all real Exchange operations while matching the compact
 * left-hover sidebar and 3D glassmorphic card layout.
 */

const { escapeHtml } = require('./page-utils');
const { ADMIN_PANEL_MENU } = require('../config/admin-panel-menu');

const SIDEBAR_SHORT_LABELS = {
  Dashboard: 'Dashboard',
  Reports: 'Reports',
  Routings: 'Routings',
  Users: 'Users',
  Payments: 'Payments',
  Accounts: 'Accounts',
  Credit: 'Credit',
  APIS: 'APIS',
  Operator: 'Operator',
  Extra: 'Extra',
  Settings: 'Settings',
  'B2C Setting': 'B2C',
  Shopping: 'Shopping',
};

function renderSidebarSvgIcon(label) {
  const map = {
    Dashboard: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
    Reports: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
    Routings: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    Users: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    Payments: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="3"/><line x1="2" y1="10" x2="22" y2="10"/><circle cx="16" cy="14" r="1.5" fill="currentColor"/></svg>',
    Accounts: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    Credit: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V9"/><path d="M19 21V9"/><path d="M9 21v-7h6v7"/><path d="M2 9l10-6 10 6"/></svg>',
    APIS: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>',
    Operator: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
    Extra: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
    Settings: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    'B2C Setting': '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
    Shopping: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>',
  };
  return map[label] || map.Dashboard;
}

function renderCompactHoverSidebar(websiteName, activePath = '/admin/') {
  const itemsHtml = ADMIN_PANEL_MENU.map((item, idx) => {
    const label = escapeHtml(item.label);
    const shortLabel = escapeHtml(SIDEBAR_SHORT_LABELS[item.label] || item.label);
    const hasChildren = Array.isArray(item.items) && item.items.length > 0;
    const isActive = !hasChildren
      ? (activePath === item.path || (item.path !== '/admin/' && activePath.startsWith(item.path)))
      : item.items.some((c) => activePath && activePath.startsWith(c.path));

    const iconSvg = renderSidebarSvgIcon(item.label);

    if (!hasChildren) {
      return `
        <li class="sb-item${isActive ? ' active' : ''}">
          <a href="${escapeHtml(item.path)}" class="sb-link" title="${label}">
            <span class="sb-icon-wrap">${iconSvg}</span>
            <span class="sb-short">${shortLabel}</span>
            <span class="sb-full">${label}</span>
          </a>
        </li>`;
    }

    const subLinks = item.items.map((child) => `
      <li>
        <a href="${escapeHtml(child.path)}" class="sb-sublink${activePath === child.path ? ' active' : ''}"${child.newTab ? ' target="_blank" rel="noopener noreferrer"' : ''}>
          <span class="sb-subdot"></span>
          <span>${escapeHtml(child.label)}</span>
        </a>
      </li>`).join('');

    return `
      <li class="sb-item sb-has-sub${isActive ? ' active open' : ''}" data-sb-group="${idx}">
        <button type="button" class="sb-link sb-toggle-btn" aria-expanded="${isActive ? 'true' : 'false'}" title="${label}">
          <span class="sb-icon-wrap">${iconSvg}</span>
          <span class="sb-short">${shortLabel}</span>
          <span class="sb-full">${label}</span>
          <span class="sb-arrow"><i class="fa fa-angle-right"></i></span>
        </button>
        <ul class="sb-submenu">${subLinks}</ul>
      </li>`;
  }).join('');

  return `
    <aside class="dash-sidebar" id="dashSidebar" aria-label="Admin Navigation">
      <a href="/admin/" class="sb-brand" title="${escapeHtml(websiteName)}">
        <span class="sb-brand-badge">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
        </span>
        <span class="sb-brand-meta">
          <strong>${escapeHtml(websiteName)}</strong>
          <small>Admin Control</small>
        </span>
      </a>
      <nav class="sb-nav">
        <ul class="sb-list">${itemsHtml}</ul>
      </nav>
    </aside>
    <div class="sb-mobile-backdrop" id="sbMobileBackdrop"></div>`;
}

function renderTopUtilityBar(data) {
  const totalAlerts =
    data.pending.recharges.count +
    data.pending.complaints.count +
    data.pending.payments.count +
    data.pending.kyc.count;

  return `
    <header class="dash-topbar">
      <div class="topbar-left">
        <button type="button" class="mobile-nav-btn" id="mobileNavTrigger" aria-label="Toggle Menu" title="Open Menu">
          <i class="fa fa-bars"></i>
        </button>
        <span class="live-indicator pill-3d">
          <span class="pulse-dot"></span> LIVE IST &bull; ${escapeHtml(data.istDateStr)}
        </span>
        <span class="clock-pill pill-3d" id="liveClock">--:--:--</span>
      </div>

      <div class="topbar-right">

        <div class="profile-cluster pill-3d">
          <div class="profile-avatar">
            <i class="fa fa-user"></i>
          </div>
          <div class="profile-meta">
            <span class="profile-hi">Hi! ${escapeHtml(data.adminName)}</span>
            <span class="profile-status"><span class="online-dot"></span> Online</span>
          </div>
          <div class="notif-wrap">
            <button type="button" class="notif-bell-btn" id="notifBellBtn" aria-label="Pending Queue Alerts" title="Pending Queue Summary">
              <i class="fa fa-bell"></i>
              ${totalAlerts > 0 ? `<span class="notif-badge">${totalAlerts}</span>` : ''}
            </button>
            <div class="notif-popover" id="notifPopover" aria-hidden="true">
              <div class="notif-pop-head">
                <strong>Pending Action Queues</strong>
                <span>${totalAlerts} Total</span>
              </div>
              <div class="notif-pop-list">
                <a href="/admin/reports/pending-recharge" target="_blank" rel="noopener noreferrer"><span>Pending Recharge</span><b>${data.pending.recharges.count}</b></a>
                <a href="/admin/reports/complaint?status=pending"><span>Pending Complaints</span><b>${data.pending.complaints.count}</b></a>
                <a href="/admin/payment/fund-request"><span>Pending Payments</span><b>${data.pending.payments.count}</b></a>
                <a href="/admin/users/pending-kyc"><span>Pending KYC</span><b>${data.pending.kyc.count}</b></a>
              </div>
            </div>
          </div>
          <a href="/admin/login" id="logout-button" class="top-logout-btn exchange-strip-logout" title="Sign Out">
            <i class="fa fa-power-off"></i>
          </a>
        </div>
      </div>
    </header>`;
}

function renderPendingRow(data) {
  const fmt = data.formatRupees;
  const cards = [
    {
      key: 'recharges',
      title: 'Pending Recharge',
      href: '/admin/reports/pending-recharge',
      newTab: true,
      count: data.pending.recharges.count,
      sub: `₹${fmt(data.pending.recharges.amountMinor)}`,
      tone: 'cyan',
      hoverTitle: 'View Pending Recharge Orders',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/><polyline points="13 8 10 12 14 12 11 16"/></svg>',
    },
    {
      key: 'complaints',
      title: 'Pending Complain',
      href: '/admin/reports/complaint?status=pending',
      count: data.pending.complaints.count,
      sub: `₹${fmt(data.pending.complaints.amountMinor)}`,
      tone: 'amber',
      hoverTitle: 'View Pending Complaints & Disputes',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><circle cx="12" cy="16" r="1" fill="currentColor"/></svg>',
    },
    {
      key: 'payments',
      title: 'Pending Payment',
      href: '/admin/payment/fund-request',
      count: data.pending.payments.count,
      sub: `₹${fmt(data.pending.payments.amountMinor)}`,
      tone: 'emerald',
      hoverTitle: 'View Pending Wallet Topup Requests',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>',
    },
    {
      key: 'kyc',
      title: 'Pending KYC',
      href: '/admin/users/pending-kyc',
      count: data.pending.kyc.count,
      sub: 'User KYC',
      tone: 'violet',
      hoverTitle: 'View Pending User KYC Verifications',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M16 20h2a2 2 0 0 0 2-2v-2"/><circle cx="12" cy="10" r="2.5"/><path d="M8.5 16.5c.8-1.6 2-2.5 3.5-2.5s2.7.9 3.5 2.5"/></svg>',
    },
  ];

  return `
    <section class="pending-row-3d" aria-label="Pending Queue Metrics">
      ${cards.map((c) => `
        <a href="${escapeHtml(c.href)}"${c.newTab ? ' target="_blank" rel="noopener noreferrer"' : ''} class="kpi-card-3d tone-${c.tone}" title="${escapeHtml(c.hoverTitle)}">
          <div class="kpi-left">
            <span class="kpi-label">${escapeHtml(c.title)}</span>
            <div class="kpi-value-row">
              <strong class="kpi-count" data-pending-count="${c.key}">${c.count}</strong>
              <span class="kpi-sub" data-pending-sub="${c.key}">${escapeHtml(c.sub)}</span>
            </div>
            <div class="kpi-bar-track">
              <span class="kpi-bar-fill${c.count > 0 ? ' has-items' : ''}"></span>
            </div>
          </div>
          <div class="kpi-medallion-outer">
            <div class="kpi-medallion-inner">
              ${c.iconSvg}
            </div>
          </div>
        </a>`).join('')}
    </section>`;
}

function buildArcPath(cx, cy, outerR, innerR, startDeg, endDeg) {
  const rad = (deg) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + outerR * Math.cos(rad(startDeg));
  const y1 = cy + outerR * Math.sin(rad(startDeg));
  const x2 = cx + outerR * Math.cos(rad(endDeg));
  const y2 = cy + outerR * Math.sin(rad(endDeg));
  const x3 = cx + innerR * Math.cos(rad(endDeg));
  const y3 = cy + innerR * Math.sin(rad(endDeg));
  const x4 = cx + innerR * Math.cos(rad(startDeg));
  const y4 = cy + innerR * Math.sin(rad(startDeg));
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
}

function renderDonut3DSvg(slices, totalMinor) {
  const cx = 150;
  const cy = 112;
  const outerR = 76;
  const innerR = 45;

  const activeSlices = slices.filter((s) => s.totalMinor > 0n);
  const hasRealData = totalMinor > 0n && activeSlices.length > 0;

  let currentDeg = 0;
  const computedArcs = [];

  if (hasRealData) {
    // Allocate a minimum visible angle (14 deg) for tiny non-zero slices while preserving proportions
    const rawAngles = activeSlices.map((s) => Math.max(14, (Number(s.totalMinor) / Number(totalMinor)) * 360));
    const angleSum = rawAngles.reduce((a, b) => a + b, 0);
    const scale = 360 / angleSum;

    activeSlices.forEach((slice, idx) => {
      const span = Math.max(10, rawAngles[idx] * scale);
      const startDeg = currentDeg + 1.8;
      const endDeg = Math.min(currentDeg + span - 1.8, currentDeg + span - 0.5);
      const midDeg = (startDeg + endDeg) / 2;
      currentDeg += span;
      computedArcs.push({ slice, startDeg, endDeg, midDeg });
    });
  } else {
    // Empty-state pastel 3D preview segments matching reference aesthetic
    const fallback = slices.slice(0, 4);
    const step = 360 / Math.max(1, fallback.length);
    fallback.forEach((slice, idx) => {
      const startDeg = idx * step + 2.5;
      const endDeg = (idx + 1) * step - 2.5;
      computedArcs.push({ slice, startDeg, endDeg, midDeg: (startDeg + endDeg) / 2 });
    });
  }

  const defsHtml = computedArcs.map(({ slice }, idx) => `
    <linearGradient id="donutGrad_${idx}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${slice.colors.start}"/>
      <stop offset="100%" stop-color="${slice.colors.end}"/>
    </linearGradient>`).join('');

  const depthLayers = computedArcs.map(({ slice, startDeg, endDeg }) => {
    const clampedEnd = endDeg - startDeg >= 359 ? startDeg + 358 : endDeg;
    const d = buildArcPath(cx, cy + 9, outerR, innerR, startDeg, clampedEnd);
    return `<path d="${d}" fill="${slice.colors.depth}" opacity="0.88"/>`;
  }).join('');

  const topLayers = computedArcs.map(({ slice, startDeg, endDeg }, idx) => {
    const clampedEnd = endDeg - startDeg >= 359 ? startDeg + 358 : endDeg;
    const d = buildArcPath(cx, cy, outerR, innerR, startDeg, clampedEnd);
    return `<path d="${d}" fill="url(#donutGrad_${idx})" stroke="rgba(255,255,255,0.65)" stroke-width="1.2" class="donut-slice-path" data-slice="${escapeHtml(slice.key)}"/>`;
  }).join('');

  // Callout pills for up to 4 segments
  const calloutPositions = [
    { x: 12, y: 88, align: 'left' },
    { x: 222, y: 24, align: 'right' },
    { x: 230, y: 78, align: 'right' },
    { x: 214, y: 132, align: 'right' },
  ];

  const calloutHtml = slices.slice(0, 4).map((slice, idx) => {
    const pos = calloutPositions[idx] || calloutPositions[3];
    const pctText = hasRealData ? ` (${slice.sharePct.toFixed(1)}%)` : '';
    return `
      <div class="donut-callout callout-${idx}" style="left:${pos.x}px; top:${pos.y}px;">
        <span class="callout-dot" style="background:${slice.colors.dot};"></span>
        <span>${escapeHtml(slice.name)}${escapeHtml(pctText)}</span>
      </div>`;
  }).join('');

  return `
    <div class="donut-stage" id="donutStage">
      <svg viewBox="0 0 300 226" class="donut-svg" id="contributionDonutSvg" role="img" aria-label="Service Contribution 3D Chart">
        <defs>
          ${defsHtml}
          <filter id="donutSoftShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="10" stdDeviation="8" flood-color="#1e3a5f" flood-opacity="0.22"/>
          </filter>
          <radialGradient id="donutCenterGlow" cx="50%" cy="40%" r="60%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#e2edf7" stop-opacity="0.75"/>
          </radialGradient>
        </defs>
        <g filter="url(#donutSoftShadow)" opacity="${hasRealData ? '1' : '0.45'}">
          ${depthLayers}
          ${topLayers}
        </g>
        <circle cx="${cx}" cy="${cy}" r="${innerR - 4}" fill="url(#donutCenterGlow)" stroke="rgba(255,255,255,0.9)" stroke-width="1.5"/>
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#64748b" font-size="9.5" font-weight="700">TOTAL VOL</text>
        <text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="#0f2942" font-size="12" font-weight="800" id="donutCenterTotal">₹${escapeHtml(totalMinor > 0n ? (Number(totalMinor) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '0')}</text>
      </svg>
      <div class="donut-callouts" id="donutCallouts">${calloutHtml}</div>
    </div>`;
}

function renderServiceIcon(key) {
  if (key === 'mobile') {
    return `
      <span class="svc-spark-bars" aria-hidden="true">
        <i style="height:8px;background:#38bdf8;"></i>
        <i style="height:13px;background:#22c55e;"></i>
        <i style="height:10px;background:#3b82f6;"></i>
        <i style="height:16px;background:#10b981;"></i>
        <i style="height:11px;background:#60a5fa;"></i>
        <i style="height:18px;background:#16a34a;"></i>
      </span>`;
  }
  return '';
}

function renderStatsAndDonutSection(data) {
  const rowsHtml = data.serviceMatrix.rows.map((row, idx) => `
    <tr data-service-row="${escapeHtml(row.key)}">
      <td class="td-sr text-center">${idx + 1}</td>
      <td class="td-svc">
        <div class="svc-name-cell">
          <span>${escapeHtml(row.name)}</span>
          ${renderServiceIcon(row.key)}
        </div>
      </td>
      <td class="td-success" data-cell="success">
        <span>₹${escapeHtml(data.formatCompactRupees(row.successMinor))} (${row.successCount})</span>
        ${row.successCount > 0 ? '<i class="fa fa-line-chart trend-up-icon" aria-hidden="true"></i>' : ''}
      </td>
      <td class="td-pending" data-cell="pending">₹${escapeHtml(data.formatCompactRupees(row.pendingMinor))} (${row.pendingCount})</td>
      <td class="td-failure" data-cell="failure">₹${escapeHtml(data.formatCompactRupees(row.failedMinor))} (${row.failedCount})</td>
      <td class="td-total" data-cell="total">₹${escapeHtml(data.formatCompactRupees(row.totalMinor))} (${row.totalCount})</td>
    </tr>`).join('');

  const legendHtml = data.serviceMatrix.contributionSlices.map((slice) => `
    <div class="legend-row" data-legend="${escapeHtml(slice.key)}">
      <span class="legend-label">
        <i class="legend-dot" style="background:${slice.colors.dot};"></i>
        <span>${escapeHtml(slice.name)}</span>
      </span>
      <strong class="legend-val">₹${escapeHtml(slice.totalFormatted)} (${slice.totalCount})</strong>
    </div>`).join('');

  return `
    <section class="stats-donut-grid">
      <!-- Left: TODAY'S STATISTICS -->
      <div class="card-3d stats-card">
        <div class="card-3d-head">
          <div class="head-title-wrap">
            <h2 class="card-3d-title" id="statsPeriodHeading">TODAY'S STATISTICS</h2>
            <span class="period-sub-badge" id="statsPeriodLabel">${escapeHtml(data.periodInfo.label)}</span>
          </div>
          <div class="segmented-3d" role="tablist" aria-label="Statistics Time Range">
            <button type="button" class="seg-btn${data.periodInfo.period === 'daily' ? ' active' : ''}" data-period="daily">Daily</button>
            <button type="button" class="seg-btn${data.periodInfo.period === 'weekly' ? ' active' : ''}" data-period="weekly">Weekly</button>
            <button type="button" class="seg-btn${data.periodInfo.period === 'live' ? ' active' : ''}" data-period="live">Live</button>
          </div>
        </div>

        <div class="stats-table-wrap">
          <table class="stats-3d-table" id="todayStatsTable">
            <thead>
              <tr>
                <th class="th-sr">SR NO</th>
                <th class="th-svc">SERVICE</th>
                <th class="th-success">SUCCESS</th>
                <th class="th-pending">PENDING</th>
                <th class="th-failure">FAILURE</th>
                <th class="th-total">TOTAL</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Right: TODAY'S CONTRIBUTION -->
      <div class="card-3d contribution-card">
        <div class="card-3d-head">
          <h2 class="card-3d-title" id="contributionHeading">TODAY'S CONTRIBUTION</h2>
        </div>
        <div class="contribution-body">
          ${renderDonut3DSvg(data.serviceMatrix.contributionSlices, data.serviceMatrix.contributionTotalMinor)}
          <div class="legend-3d-box" id="contributionLegend">
            ${legendHtml}
          </div>
        </div>
      </div>
    </section>`;
}

function renderMiniIcon(kind) {
  const icons = {
    api: '<span class="mini-badge mb-blue"><i class="fa fa-bolt"></i></span>',
    dist: '<span class="mini-badge mb-teal"><i class="fa fa-sitemap"></i></span>',
    buyer: '<span class="mini-badge mb-indigo"><i class="fa fa-user"></i></span>',
    kyc: '<span class="mini-badge mb-emerald"><i class="fa fa-id-card-o"></i></span>',
    total: '<span class="mini-badge mb-slate"><i class="fa fa-users"></i></span>',
    admin: '<span class="mini-badge mb-violet"><i class="fa fa-shield"></i></span>',
    bolt: '<span class="mini-badge mb-blue"><i class="fa fa-bolt"></i></span>',
    bag: '<span class="mini-badge mb-teal"><i class="fa fa-shopping-bag"></i></span>',
    clock: '<span class="mini-badge mb-amber"><i class="fa fa-clock-o"></i></span>',
    alert: '<span class="mini-badge mb-rose"><i class="fa fa-exclamation-circle"></i></span>',
    sum: '<span class="mini-badge mb-slate"><i class="fa fa-calculator"></i></span>',
    trend: '<span class="mini-badge mb-emerald"><i class="fa fa-line-chart"></i></span>',
  };
  return icons[kind] || icons.total;
}

function renderThreeColumnStats(data) {
  const fmt = data.formatRupees;
  const { balanceRows, balanceTotals, adminBalanceRow, accountRows, rechargeStatRows } = data.segmentTables;

  const balanceBody = balanceRows.map((row) => `
    <tr>
      <td>${escapeHtml(row.segment)}</td>
      <td class="text-right font-weight-bold">${fmt(row.balanceMinor)}</td>
    </tr>`).join('') + `
    <tr class="row-total-highlight">
      <td><strong>Total User Balance</strong></td>
      <td class="text-right"><strong>${fmt(balanceTotals.balanceMinor)}</strong></td>
    </tr>
    <tr>
      <td>${escapeHtml(adminBalanceRow.segment)}</td>
      <td class="text-right font-weight-bold">${fmt(adminBalanceRow.totalMinor)}</td>
    </tr>`;

  const accountBody = accountRows.map((row) => `
    <tr class="${row.isTotal ? 'row-total-highlight' : ''}">
      <td>
        <a href="${escapeHtml(row.path)}" class="mini-row-link">
          ${renderMiniIcon(row.icon)}
          <span>${escapeHtml(row.label)}</span>
        </a>
      </td>
      <td class="text-right font-weight-bold">${row.count.toLocaleString('en-IN')}</td>
    </tr>`).join('');

  const rechargeBody = rechargeStatRows.map((row) => `
    <tr class="${row.isTotal ? 'row-total-highlight' : ''}${row.isMargin ? ' row-margin-highlight' : ''}">
      <td>
        <span class="mini-row-link">
          ${renderMiniIcon(row.icon)}
          <span>${escapeHtml(row.label)}</span>
        </span>
      </td>
      <td class="text-right font-weight-bold ${row.isMargin ? 'text-success' : ''}">₹${fmt(row.amountMinor)}</td>
    </tr>`).join('');

  return `
    <section class="three-col-grid">
      <!-- 1. Balance Statistics -->
      <div class="card-3d mini-panel-card" id="balanceStatsCard">
        <div class="mini-card-head">
          <h3>Balance Statistics</h3>
          <div class="mini-head-tools">
            <button type="button" class="btn-circle-3d js-card-refresh" title="Refresh Balance Statistics" aria-label="Refresh Balance Statistics">
              <i class="fa fa-refresh"></i>
            </button>
          </div>
        </div>
        <div class="mini-table-wrap">
          <table class="mini-table-3d" id="balanceStatsTable">
            <thead>
              <tr>
                <th>USERTYPE</th>
                <th class="text-right">BALANCE (₹)</th>
              </tr>
            </thead>
            <tbody>${balanceBody}</tbody>
          </table>
        </div>
      </div>

      <!-- 2. Account Statistics -->
      <div class="card-3d mini-panel-card">
        <div class="mini-card-head">
          <h3>Account Statistics</h3>
          <button type="button" class="btn-circle-3d js-card-refresh" title="Refresh Account Statistics" aria-label="Refresh Account Statistics">
            <i class="fa fa-refresh"></i>
          </button>
        </div>
        <div class="mini-table-wrap">
          <table class="mini-table-3d" id="accountStatsTable">
            <thead>
              <tr>
                <th>USERTYPE</th>
                <th class="text-right">USERS</th>
              </tr>
            </thead>
            <tbody>${accountBody}</tbody>
          </table>
        </div>
      </div>

      <!-- 3. Recharge Statistics -->
      <div class="card-3d mini-panel-card">
        <div class="mini-card-head">
          <h3>Recharge Statistics</h3>
          <button type="button" class="btn-circle-3d js-card-refresh" title="Refresh Recharge Statistics" aria-label="Refresh Recharge Statistics">
            <i class="fa fa-refresh"></i>
          </button>
        </div>
        <div class="mini-table-wrap">
          <table class="mini-table-3d" id="rechargeStatsTable">
            <thead>
              <tr>
                <th>SEGMENT</th>
                <th class="text-right">RECHARGES</th>
              </tr>
            </thead>
            <tbody>${rechargeBody}</tbody>
          </table>
        </div>
      </div>
    </section>`;
}

function renderTopPerformersRow(data) {
  const renderListCard = ({ id, title, emptyText, items, href, isOperator }) => {
    const rows = items.length === 0
      ? `<div class="top-empty">${escapeHtml(emptyText)}</div>`
      : items.map((item, idx) => `
          <div class="top-rank-row">
            <div class="top-rank-left">
              <span class="rank-pill">${idx + 1}</span>
              ${isOperator ? `<span class="op-dot" style="background:${escapeHtml(item.color)};"></span>` : ''}
              <div class="top-rank-name">
                <strong>${escapeHtml(item.name)}</strong>
                <small>${escapeHtml(isOperator ? `${item.serviceType} · ${item.successPct}% OK` : (item.username ? `@${item.username}` : 'Verified'))}</small>
              </div>
            </div>
            <div class="top-rank-right">
              <strong>₹${escapeHtml(item.volumeFormatted)}</strong>
              <small>${item.count} txns</small>
            </div>
          </div>`).join('');

    return `
      <div class="card-3d top-list-card" id="${escapeHtml(id)}">
        <div class="mini-card-head">
          <h3>${escapeHtml(title)}</h3>
          <div class="mini-head-tools">
            <a href="${escapeHtml(href)}" class="top-view-link" title="Open Full Report">View</a>
            <button type="button" class="btn-circle-3d js-card-collapse" data-target="${escapeHtml(id)}" aria-expanded="true" title="Expand or Collapse">
              <i class="fa fa-plus"></i>
            </button>
          </div>
        </div>
        <div class="top-list-body">
          ${rows}
        </div>
      </div>`;
  };

  return `
    <section class="two-col-grid top-performers-grid">
      ${renderListCard({
        id: 'topOperatorsCard',
        title: 'Top Operators',
        emptyText: 'No operator transactions recorded today yet.',
        items: data.topOperators,
        href: '/admin/reports/daily-sales-report',
        isOperator: true,
      })}
      ${renderListCard({
        id: 'topBuyersCard',
        title: 'Top Buyers (Recharge)',
        emptyText: 'No buyer recharge activity recorded today yet.',
        items: data.topBuyers,
        href: '/admin/users/list',
        isOperator: false,
      })}
    </section>`;
}

function renderDetailedOperationsSection(data) {
  const fmt = data.formatRupees;
  const t = data.today;

  const opTableHtml = data.operatorBreakdown.length === 0 ? `
    <tr>
      <td colspan="8" class="text-center text-muted py-3">
        <i class="fa fa-info-circle mr-1"></i> No transactions recorded yet for today (${escapeHtml(data.istDateStr)}). Live operator statistics will populate automatically as recharges are processed.
      </td>
    </tr>` : data.operatorBreakdown.map((op, idx) => `
    <tr>
      <td class="text-center text-muted font-weight-bold" style="width:36px;">${idx + 1}</td>
      <td>
        <div class="d-flex align-items-center">
          <span class="operator-badge-dot" style="background-color: ${escapeHtml(op.color)};"></span>
          <div>
            <strong class="text-dark">${escapeHtml(op.opName)}</strong>
            <span class="badge badge-light border text-muted ml-1" style="font-size:10px;">${escapeHtml(op.serviceType)}</span>
          </div>
        </div>
      </td>
      <td class="text-right font-weight-bold">${op.totalCount.toLocaleString('en-IN')}</td>
      <td class="text-right font-weight-bold text-primary">₹${fmt(op.totalValMinor)}</td>
      <td>
        <div class="d-flex align-items-center justify-content-between">
          <span class="font-weight-bold mr-2">${op.sharePct}%</span>
          <div class="progress flex-grow-1" style="height: 6px; background:#e2e8f0; border-radius:3px;">
            <div class="progress-bar" style="width: ${op.sharePct}%; background-color: ${escapeHtml(op.color)}; border-radius:3px;"></div>
          </div>
        </div>
      </td>
      <td class="text-right">
        <span class="badge badge-${Number(op.successPct) >= 90 ? 'success' : (Number(op.successPct) >= 70 ? 'warning' : 'danger')}" style="font-size:11px;">
          ${op.successCount} (${op.successPct}%)
        </span>
      </td>
      <td class="text-right font-weight-bold text-dark">₹${op.avgTicketRupees}</td>
      <td class="text-right">
        <span class="text-success font-weight-bold">₹${fmt(op.marginMinor)}</span>
        <small class="text-muted d-block" style="font-size:10.5px;">(${op.opMarginPct}%)</small>
      </td>
    </tr>`).join('');

  const ot = data.operatorTotals;

  return `
    <!-- Today Core Metrics (Transaction, Purchase) -->
    <section class="two-col-grid core-summary-grid">
      <div class="card-3d core-card-3d accent-blue">
        <div class="core-card-head">
          <h3 class="core-card-title text-primary"><i class="fa fa-exchange"></i> Today Transaction</h3>
          <a href="/admin/reports/recharge-report" class="core-link-pill">View Report &rarr;</a>
        </div>
        <div class="core-main-stat">
          <span class="core-big-rupee">₹${fmt(t.totalVolMinor)}</span>
          <span class="core-big-count">${t.totalTxns.toLocaleString('en-IN')} Orders</span>
        </div>
        <div class="progress" style="height: 5px; background: #dce8f5; border-radius: 3px; margin-bottom: 6px;">
          <div class="progress-bar bg-success" style="width: ${t.txnSuccessRate}%;"></div>
          <div class="progress-bar bg-warning" style="width: ${t.totalTxns > 0 ? (t.pendingTxns * 100 / t.totalTxns).toFixed(1) : 0}%;"></div>
          <div class="progress-bar bg-danger" style="width: ${t.totalTxns > 0 ? (t.failedTxns * 100 / t.totalTxns).toFixed(1) : 0}%;"></div>
        </div>
        <div class="core-pill-row">
          <span class="core-mini-pill text-success"><i class="fa fa-check-circle"></i> Success: <b>${t.successTxns}</b> (₹${fmt(t.successVolMinor)})</span>
          <span class="core-mini-pill text-warning"><i class="fa fa-clock-o"></i> Pending: <b>${t.pendingTxns}</b></span>
          <span class="core-mini-pill text-danger"><i class="fa fa-times-circle"></i> Failed: <b>${t.failedTxns}</b></span>
        </div>
      </div>

      <div class="card-3d core-card-3d accent-green">
        <div class="core-card-head">
          <h3 class="core-card-title text-success"><i class="fa fa-shopping-cart"></i> Today Purchase</h3>
          <a href="/admin/reports/buyer-daybook" class="core-link-pill">Buyer Daybook &rarr;</a>
        </div>
        <div class="core-main-stat">
          <span class="core-big-rupee text-success">₹${fmt(t.successVolMinor)}</span>
          <span class="core-big-count">${t.successTxns.toLocaleString('en-IN')} Executed</span>
        </div>
        <div class="d-flex align-items-center justify-content-between mb-1" style="font-size:11px;">
          <span class="text-muted">Purchase Cost: <b>₹${fmt(t.purchaseCostMinor)}</b></span>
          <span class="text-success font-weight-bold">Margin: ₹${fmt(t.purchaseMarginMinor)} (${t.marginPercent}%)</span>
        </div>
        <div class="core-pill-row">
          <span class="core-mini-pill text-dark"><i class="fa fa-users text-primary"></i> Buyers: <b>${t.activeBuyers} Active</b></span>
          <span class="core-mini-pill text-success"><i class="fa fa-line-chart"></i> Margin: <b>₹${fmt(t.purchaseMarginMinor)}</b></span>
          <span class="core-mini-pill text-info"><i class="fa fa-pie-chart"></i> Ratio: <b>${t.txnSuccessRate}%</b></span>
        </div>
      </div>
    </section>

    <!-- Today Operator-Wise Summary & Percentage Breakdown -->
    <section class="card-3d detail-table-card">
      <div class="mini-card-head">
        <h3><i class="fa fa-bar-chart text-primary mr-1"></i> Today Operator-Wise Summary &amp; Percentage Breakdown</h3>
        <div class="mini-head-tools">
          <span class="badge badge-light border text-muted" style="font-size: 11px;">Total Operators: <b>${data.operatorBreakdown.length}</b></span>
          <a href="/admin/reports/daily-sales-report" class="top-view-link">Full Sales Report &rarr;</a>
        </div>
      </div>
      <div class="operator-table-container">
        <table class="table table-sm table-hover table-compact mb-0">
          <thead>
            <tr>
              <th class="text-center" style="width:36px;">#</th>
              <th>Operator &amp; Service</th>
              <th class="text-right">Today Txns</th>
              <th class="text-right">Total Volume</th>
              <th style="min-width: 140px;">Share (% Vol)</th>
              <th class="text-right">Success / Rate</th>
              <th class="text-right">Avg Ticket (₹)</th>
              <th class="text-right">Margin / %</th>
            </tr>
          </thead>
          <tbody>${opTableHtml}</tbody>
          ${data.operatorBreakdown.length > 0 ? `
          <tfoot>
            <tr>
              <td colspan="2" class="text-right">TOTAL SUMMARY:</td>
              <td class="text-right">${ot.totalCount.toLocaleString('en-IN')}</td>
              <td class="text-right text-primary">₹${fmt(ot.totalValMinor)}</td>
              <td class="text-center font-weight-bold">100.0%</td>
              <td class="text-right text-success">${ot.successCount} (${ot.successPct}%)</td>
              <td class="text-right font-weight-bold">₹${ot.avgTicket}</td>
              <td class="text-right text-success">₹${fmt(ot.marginMinor)} (${ot.marginPct}%)</td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>
    </section>`;
}

function renderDashboardStyles() {
  return `<style>
    :root {
      --bg-canvas: radial-gradient(circle at 12% 10%, #f4f9ff 0%, #e4eff9 48%, #dce9f5 100%);
      --card-surface: linear-gradient(155deg, rgba(255, 255, 255, 0.94) 0%, rgba(242, 248, 254, 0.90) 100%);
      --card-border: rgba(255, 255, 255, 0.92);
      --card-shadow:
        0 12px 26px -10px rgba(24, 58, 102, 0.16),
        0 3px 8px -2px rgba(24, 58, 102, 0.08),
        inset 0 1.5px 1px rgba(255, 255, 255, 0.98),
        inset 0 -1.5px 3px rgba(176, 198, 224, 0.35);
      --card-shadow-hover:
        0 16px 32px -10px rgba(24, 58, 102, 0.22),
        0 6px 14px -3px rgba(24, 58, 102, 0.10),
        inset 0 1.5px 1px rgba(255, 255, 255, 1);
      --ink-strong: #0f2942;
      --ink-muted: #5b7087;
      --sidebar-collapsed-w: 78px;
      --sidebar-expanded-w: 248px;
    }

    * { box-sizing: border-box; }

    body.dash-3d-body {
      margin: 0;
      padding: 0;
      min-height: 100vh;
      background: var(--bg-canvas) fixed;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
      color: var(--ink-strong);
      overflow-x: hidden;
    }

    .dash-shell {
      display: flex;
      min-height: 100vh;
      width: 100%;
      position: relative;
    }

    /* === Left Compact-to-Expand Hover Sidebar === */
    .dash-sidebar {
      position: fixed;
      top: 10px;
      left: 10px;
      bottom: 10px;
      width: var(--sidebar-collapsed-w);
      z-index: 1050;
      background: linear-gradient(165deg, rgba(255,255,255,0.96) 0%, rgba(238,246,253,0.94) 100%);
      border: 1px solid rgba(255,255,255,0.95);
      border-radius: 18px;
      box-shadow:
        0 14px 32px -8px rgba(21, 52, 92, 0.18),
        inset 0 2px 2px rgba(255,255,255,0.98),
        inset -1px 0 3px rgba(180,204,228,0.35);
      display: flex;
      flex-direction: column;
      padding: 10px 7px;
      transition: width 0.24s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.24s ease;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: thin;
    }
    .dash-sidebar::-webkit-scrollbar { width: 4px; }
    .dash-sidebar::-webkit-scrollbar-thumb { background: rgba(148,163,184,0.35); border-radius: 99px; }

    @media (min-width: 992px) {
      .dash-sidebar:hover,
      .dash-sidebar:focus-within {
        width: var(--sidebar-expanded-w);
        box-shadow:
          0 22px 46px -10px rgba(15, 42, 78, 0.26),
          inset 0 2px 2px rgba(255,255,255,0.98);
      }
    }

    .sb-brand {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 4px 4px 10px;
      margin-bottom: 8px;
      border-bottom: 1px solid rgba(196, 214, 234, 0.55);
      text-decoration: none !important;
      color: var(--ink-strong);
      flex-shrink: 0;
    }
    .dash-sidebar:hover .sb-brand,
    .dash-sidebar:focus-within .sb-brand,
    .dash-sidebar.mobile-open .sb-brand {
      justify-content: flex-start;
      padding-left: 8px;
    }
    .sb-brand-badge {
      width: 42px;
      height: 42px;
      border-radius: 13px;
      background: linear-gradient(145deg, #ffffff, #dcebfb);
      box-shadow:
        0 6px 14px rgba(14, 116, 144, 0.18),
        inset 0 1px 1px #ffffff;
      border: 1px solid rgba(255,255,255,0.95);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
    }
    .sb-brand-img {
      max-width: 34px;
      max-height: 34px;
      object-fit: contain;
    }
    .sb-brand-fallback {
      font-weight: 900;
      font-size: 14px;
      color: #0284c7;
    }
    .sb-brand-meta {
      display: none;
      flex-direction: column;
      line-height: 1.15;
      white-space: nowrap;
      overflow: hidden;
    }
    .sb-brand-meta strong { font-size: 13.5px; font-weight: 800; color: var(--ink-strong); }
    .sb-brand-meta small { font-size: 10px; font-weight: 700; color: #0284c7; text-transform: uppercase; letter-spacing: 0.5px; }
    .dash-sidebar:hover .sb-brand-meta,
    .dash-sidebar:focus-within .sb-brand-meta,
    .dash-sidebar.mobile-open .sb-brand-meta {
      display: flex;
    }

    .sb-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .sb-link {
      width: 100%;
      border: 1px solid transparent;
      background: transparent;
      border-radius: 12px;
      padding: 7px 4px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      color: #475d75;
      text-decoration: none !important;
      cursor: pointer;
      transition: all 0.18s ease;
      font-family: inherit;
    }
    .sb-link:hover {
      background: linear-gradient(145deg, rgba(255,255,255,0.95), rgba(226,240,253,0.9));
      color: #0284c7;
      border-color: rgba(255,255,255,0.9);
      box-shadow: 0 5px 12px rgba(2, 132, 199, 0.12);
    }
    .sb-item.active > .sb-link {
      background: linear-gradient(145deg, #e0f2fe, #cce7fc);
      color: #0369a1;
      border-color: rgba(186, 230, 253, 0.95);
      box-shadow:
        0 6px 14px rgba(14, 165, 233, 0.2),
        inset 0 1px 1px rgba(255,255,255,0.95);
    }
    .sb-icon-wrap {
      width: 28px;
      height: 28px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .sb-short {
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1.1;
      text-align: center;
      letter-spacing: -0.1px;
      max-width: 62px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sb-full, .sb-arrow {
      display: none;
    }

    .dash-sidebar:hover .sb-link,
    .dash-sidebar:focus-within .sb-link,
    .dash-sidebar.mobile-open .sb-link {
      flex-direction: row;
      justify-content: flex-start;
      padding: 8px 10px;
      gap: 10px;
    }
    .dash-sidebar:hover .sb-short,
    .dash-sidebar:focus-within .sb-short,
    .dash-sidebar.mobile-open .sb-short {
      display: none;
    }
    .dash-sidebar:hover .sb-full,
    .dash-sidebar:focus-within .sb-full,
    .dash-sidebar.mobile-open .sb-full {
      display: inline-block;
      font-size: 12.5px;
      font-weight: 700;
      white-space: nowrap;
      flex: 1;
      text-align: left;
    }
    .dash-sidebar:hover .sb-arrow,
    .dash-sidebar:focus-within .sb-arrow,
    .dash-sidebar.mobile-open .sb-arrow {
      display: inline-flex;
      font-size: 12px;
      opacity: 0.7;
      transition: transform 0.2s ease;
    }
    .sb-item.open > .sb-link .sb-arrow {
      transform: rotate(90deg);
    }

    .sb-submenu {
      display: none;
      list-style: none;
      margin: 3px 0 4px 12px;
      padding: 4px 0 4px 10px;
      border-left: 2px solid rgba(56, 189, 248, 0.35);
    }
    .dash-sidebar:hover .sb-item.open > .sb-submenu,
    .dash-sidebar:focus-within .sb-item.open > .sb-submenu,
    .dash-sidebar.mobile-open .sb-item.open > .sb-submenu {
      display: block;
    }
    .sb-sublink {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 5px 8px;
      border-radius: 8px;
      font-size: 11.5px;
      font-weight: 600;
      color: #475569;
      text-decoration: none !important;
      white-space: nowrap;
      transition: all 0.15s;
    }
    .sb-sublink:hover, .sb-sublink.active {
      background: rgba(224, 242, 254, 0.85);
      color: #0369a1;
    }
    .sb-subdot {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: #38bdf8;
      flex-shrink: 0;
    }

    .sb-mobile-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.38);
      z-index: 1045;
    }
    .sb-mobile-backdrop.show { display: block; }

    /* === Main Content Stage === */
    .dash-main {
      flex: 1;
      width: 100%;
      padding: 10px 14px 18px 98px;
      min-width: 0;
    }

    /* === Top Utility Bar (No Search Bar!) === */
    .dash-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .topbar-left, .topbar-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pill-3d {
      background: var(--card-surface);
      border: 1px solid var(--card-border);
      box-shadow:
        0 8px 18px -6px rgba(24, 58, 102, 0.14),
        inset 0 1.5px 1px rgba(255,255,255,0.98);
      border-radius: 13px;
    }
    .mobile-nav-btn {
      display: none;
      width: 36px;
      height: 36px;
      border-radius: 11px;
      border: 1px solid #fff;
      background: var(--card-surface);
      color: var(--ink-strong);
      box-shadow: var(--card-shadow);
      cursor: pointer;
    }
    .live-indicator {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      font-size: 11px;
      font-weight: 800;
      color: #047857;
      letter-spacing: 0.2px;
    }
    .pulse-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #10b981;
      animation: dashPulse 1.8s infinite;
    }
    @keyframes dashPulse {
      0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }
      70% { transform: scale(1.1); box-shadow: 0 0 0 6px rgba(16, 185, 129, 0); }
      100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
    }
    .clock-pill {
      padding: 6px 11px;
      font-size: 11.5px;
      font-weight: 700;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }
    .top-action-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 13px;
      font-size: 12px;
      font-weight: 700;
      color: var(--ink-strong) !important;
      text-decoration: none !important;
      transition: transform 0.16s, box-shadow 0.16s;
    }
    .top-action-pill:hover, .top-excel-pill:hover, .top-icon-pill:hover {
      transform: translateY(-1px);
      box-shadow: var(--card-shadow-hover);
    }
    .top-qr-icon {
      color: #0284c7;
      font-size: 14px;
    }
    .wa-dot-on { width: 7px; height: 7px; border-radius: 50%; background: #10b981; }
    .wa-dot-qr { width: 7px; height: 7px; border-radius: 50%; background: #f59e0b; }

    .top-excel-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      font-size: 11.5px;
      font-weight: 700;
      color: #0f7640;
      cursor: pointer;
      transition: transform 0.16s;
    }
    .top-icon-pill {
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--ink-strong);
      cursor: pointer;
      transition: transform 0.16s;
    }

    .profile-cluster {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 4px 8px 4px 6px;
      position: relative;
    }
    .profile-avatar {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: linear-gradient(145deg, #cbd5e1, #94a3b8);
      color: #ffffff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      box-shadow: inset 0 1px 2px rgba(255,255,255,0.8);
    }
    .profile-meta {
      display: flex;
      flex-direction: column;
      line-height: 1.15;
    }
    .profile-hi { font-size: 11.5px; font-weight: 800; color: var(--ink-strong); }
    .profile-status { font-size: 10px; font-weight: 700; color: #059669; display: inline-flex; align-items: center; gap: 4px; }
    .online-dot { width: 6px; height: 6px; border-radius: 50%; background: #22c55e; }

    .notif-wrap { position: relative; }
    .notif-bell-btn {
      width: 28px;
      height: 28px;
      border-radius: 9px;
      border: 1px solid rgba(255,255,255,0.85);
      background: linear-gradient(145deg, #f8fbff, #e2edf8);
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      position: relative;
    }
    .notif-badge {
      position: absolute;
      top: -5px;
      right: -5px;
      min-width: 16px;
      height: 16px;
      border-radius: 99px;
      background: #ef4444;
      color: #fff;
      font-size: 9.5px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0 4px;
      box-shadow: 0 2px 5px rgba(239,68,68,0.45);
    }
    .notif-popover {
      display: none;
      position: absolute;
      top: calc(100% + 10px);
      right: 0;
      width: 246px;
      background: rgba(255,255,255,0.98);
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      box-shadow: 0 18px 40px rgba(15, 38, 74, 0.22);
      z-index: 1080;
      overflow: hidden;
    }
    .notif-popover.open { display: block; }
    .notif-pop-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 9px 12px;
      background: #f1f7fd;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11.5px;
    }
    .notif-pop-list a {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 7px 12px;
      font-size: 11.5px;
      font-weight: 600;
      color: #334155 !important;
      text-decoration: none !important;
      border-bottom: 1px solid #f1f5f9;
    }
    .notif-pop-list a:hover { background: #eff6ff; color: #0284c7 !important; }
    .notif-pop-list a b {
      background: #e0f2fe;
      color: #0369a1;
      padding: 1px 7px;
      border-radius: 99px;
      font-size: 10.5px;
    }
    .top-logout-btn {
      width: 28px;
      height: 28px;
      border-radius: 9px;
      background: linear-gradient(145deg, #fee2e2, #fecaca);
      color: #dc2626 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      text-decoration: none !important;
      border: 1px solid rgba(254, 202, 202, 0.9);
      font-size: 12px;
    }
    .top-logout-btn:hover { background: #dc2626; color: #fff !important; }

    /* === Dashboard Page Header Row === */
    .dash-title-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .dash-title-left {
      display: flex;
      align-items: baseline;
      gap: 10px;
      flex-wrap: wrap;
    }
    .dash-title-left h1 {
      margin: 0;
      font-size: 21px;
      font-weight: 800;
      color: var(--ink-strong);
      letter-spacing: -0.3px;
    }
    .dash-subtitle {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink-muted);
    }
    .dash-title-right {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }
    .queue-mini-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 700;
      color: var(--ink-strong) !important;
      text-decoration: none !important;
      transition: transform 0.15s;
    }
    .queue-mini-pill:hover { transform: translateY(-1px); }
    .queue-mini-pill b {
      background: #e0f2fe;
      color: #0369a1;
      padding: 1px 6px;
      border-radius: 99px;
      font-size: 11px;
    }
    .queue-mini-pill.pink b { background: #fce7f3; color: #be185d; }

    /* === Shared 3D Card Container === */
    .card-3d {
      background: var(--card-surface);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      box-shadow: var(--card-shadow);
      padding: 12px 14px;
      transition: transform 0.18s ease, box-shadow 0.18s ease;
    }

    /* === Row 1: 4 Pending KPI Cards === */
    .pending-row-3d {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .kpi-card-3d {
      background: var(--card-surface);
      border: 1px solid var(--card-border);
      border-radius: 15px;
      box-shadow: var(--card-shadow);
      padding: 11px 13px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      text-decoration: none !important;
      transition: transform 0.18s ease, box-shadow 0.18s ease;
      min-height: 82px;
    }
    .kpi-card-3d:hover {
      transform: translateY(-2px);
      box-shadow: var(--card-shadow-hover);
    }
    .kpi-left {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
      flex: 1;
    }
    .kpi-label {
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .kpi-value-row {
      display: flex;
      align-items: baseline;
      gap: 7px;
      flex-wrap: wrap;
    }
    .kpi-count {
      font-size: 23px;
      font-weight: 800;
      color: var(--ink-strong);
      line-height: 1.05;
    }
    .kpi-sub {
      font-size: 10.5px;
      font-weight: 700;
      color: var(--ink-muted);
    }
    .kpi-bar-track {
      width: 100%;
      max-width: 110px;
      height: 5px;
      border-radius: 99px;
      background: rgba(203, 213, 225, 0.55);
      box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.12);
      overflow: hidden;
      margin-top: 4px;
    }
    .kpi-bar-fill {
      display: block;
      height: 100%;
      width: 28%;
      border-radius: 99px;
    }
    .kpi-bar-fill.has-items { width: 64%; }

    .kpi-medallion-outer {
      width: 50px;
      height: 50px;
      border-radius: 50%;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow:
        0 8px 16px -4px rgba(15, 42, 78, 0.18),
        inset 0 2px 3px rgba(255,255,255,0.9);
    }
    .kpi-medallion-inner {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: inset 0 1.5px 2px rgba(255,255,255,0.85);
    }

    .tone-cyan .kpi-label { color: #0284c7; }
    .tone-cyan .kpi-bar-fill { background: linear-gradient(90deg, #38bdf8, #0284c7); }
    .tone-cyan .kpi-medallion-outer { background: linear-gradient(145deg, #dff4ff, #9adcf9); }
    .tone-cyan .kpi-medallion-inner { background: linear-gradient(145deg, #f0faff, #bae6fd); color: #0284c7; }

    .tone-amber .kpi-label { color: #d97706; }
    .tone-amber .kpi-bar-fill { background: linear-gradient(90deg, #fbbf24, #d97706); }
    .tone-amber .kpi-medallion-outer { background: linear-gradient(145deg, #fff4df, #fed18a); }
    .tone-amber .kpi-medallion-inner { background: linear-gradient(145deg, #fffaf0, #fde68a); color: #d97706; }

    .tone-emerald .kpi-label { color: #059669; }
    .tone-emerald .kpi-bar-fill { background: linear-gradient(90deg, #34d399, #059669); }
    .tone-emerald .kpi-medallion-outer { background: linear-gradient(145deg, #dcfce7, #86efac); }
    .tone-emerald .kpi-medallion-inner { background: linear-gradient(145deg, #f0fdf4, #bbf7d0); color: #059669; }

    .tone-coral .kpi-label { color: #dc2626; }
    .tone-coral .kpi-bar-fill { background: linear-gradient(90deg, #fb7185, #dc2626); }
    .tone-coral .kpi-medallion-outer { background: linear-gradient(145deg, #ffe4e6, #fda4af); }
    .tone-coral .kpi-medallion-inner { background: linear-gradient(145deg, #fff1f2, #fecdd3); color: #dc2626; }

    .tone-violet .kpi-label { color: #7c3aed; }
    .tone-violet .kpi-bar-fill { background: linear-gradient(90deg, #a78bfa, #7c3aed); }
    .tone-violet .kpi-medallion-outer { background: linear-gradient(145deg, #ede9fe, #c4b5fd); }
    .tone-violet .kpi-medallion-inner { background: linear-gradient(145deg, #f5f3ff, #ddd6fe); color: #7c3aed; }

    /* === Row 2: Statistics + 3D Contribution Donut === */
    .stats-donut-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.52fr) minmax(0, 1fr);
      gap: 10px;
      margin-bottom: 10px;
    }
    .card-3d-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 9px;
      flex-wrap: wrap;
    }
    .head-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .card-3d-title {
      margin: 0;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.3px;
      text-transform: uppercase;
      color: var(--ink-strong);
    }
    .period-sub-badge {
      font-size: 10.5px;
      font-weight: 700;
      color: #0369a1;
      background: #e0f2fe;
      padding: 2px 8px;
      border-radius: 99px;
    }

    .segmented-3d {
      display: inline-flex;
      background: linear-gradient(145deg, #e2ecf6, #edf4fb);
      padding: 3px;
      border-radius: 10px;
      box-shadow: inset 0 1.5px 3px rgba(24, 58, 102, 0.14);
      gap: 2px;
    }
    .seg-btn {
      border: none;
      background: transparent;
      padding: 4px 12px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 700;
      color: #475569;
      cursor: pointer;
      transition: all 0.16s;
    }
    .seg-btn.active {
      background: linear-gradient(145deg, #ffffff, #f1f7fd);
      color: var(--ink-strong);
      box-shadow: 0 3px 8px rgba(15, 42, 78, 0.14);
    }

    .stats-table-wrap {
      overflow-x: auto;
      border-radius: 12px;
      box-shadow: inset 0 1px 2px rgba(255,255,255,0.9), 0 4px 12px rgba(15,42,78,0.06);
    }
    .stats-3d-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 12px;
      overflow: hidden;
      border-radius: 12px;
      background: rgba(255,255,255,0.75);
    }
    .stats-3d-table thead th {
      padding: 9px 10px;
      font-size: 10.5px;
      font-weight: 800;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      border: none;
      white-space: nowrap;
    }
    .th-sr, .th-svc {
      background: linear-gradient(180deg, #e7f0f9, #d7e4f2);
      color: #334155;
    }
    .th-sr { width: 58px; text-align: center; }
    .th-success {
      background: linear-gradient(180deg, #6ee79b 0%, #34c76a 100%);
      color: #ffffff;
      box-shadow: inset 0 1px 1px rgba(255,255,255,0.5);
    }
    .th-pending {
      background: linear-gradient(180deg, #fcd34d 0%, #f59e0b 100%);
      color: #ffffff;
      box-shadow: inset 0 1px 1px rgba(255,255,255,0.5);
    }
    .th-failure {
      background: linear-gradient(180deg, #fca5a5 0%, #ef4444 100%);
      color: #ffffff;
      box-shadow: inset 0 1px 1px rgba(255,255,255,0.5);
    }
    .th-total {
      background: linear-gradient(180deg, #60c5fa 0%, #0ea5e9 100%);
      color: #ffffff;
      box-shadow: inset 0 1px 1px rgba(255,255,255,0.5);
    }

    .stats-3d-table tbody td {
      padding: 10px 10px;
      border-top: 1px solid rgba(255, 255, 255, 0.85);
      font-weight: 700;
      color: #1e293b;
      white-space: nowrap;
    }
    .td-sr, .td-svc { background: rgba(248, 251, 255, 0.85); }
    .td-success { background: rgba(167, 243, 208, 0.34); color: #065f46; }
    .td-pending { background: rgba(253, 230, 138, 0.34); color: #92400e; }
    .td-failure { background: rgba(254, 202, 202, 0.36); color: #991b1b; }
    .td-total { background: rgba(186, 230, 253, 0.42); color: #075985; }
    .trend-up-icon { color: #16a34a; margin-left: 5px; font-size: 11px; }

    .svc-name-cell {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .svc-spark-bars {
      display: inline-flex;
      align-items: flex-end;
      gap: 2px;
      height: 18px;
    }
    .svc-spark-bars i {
      display: inline-block;
      width: 4px;
      border-radius: 2px 2px 0 0;
    }

    /* === Contribution 3D Donut Card === */
    .contribution-body {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 226px;
    }
    .donut-stage {
      position: relative;
      width: 300px;
      max-width: 100%;
      height: 220px;
      margin: 0 auto;
    }
    .donut-svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .donut-slice-path {
      transition: transform 0.2s ease, opacity 0.2s ease;
      transform-origin: 150px 112px;
      cursor: pointer;
    }
    .donut-slice-path:hover {
      transform: scale(1.03);
    }
    .donut-callouts {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    .donut-callout {
      position: absolute;
      background: rgba(255, 255, 255, 0.92);
      border: 1px solid rgba(255,255,255,0.98);
      box-shadow: 0 5px 12px rgba(20, 48, 86, 0.14);
      border-radius: 8px;
      padding: 3px 7px;
      font-size: 10px;
      font-weight: 700;
      color: var(--ink-strong);
      display: inline-flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
    }
    .callout-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .legend-3d-box {
      align-self: flex-end;
      width: 100%;
      margin-top: 2px;
      background: rgba(244, 249, 255, 0.9);
      border: 1px solid rgba(255,255,255,0.95);
      border-radius: 11px;
      padding: 7px 11px;
      box-shadow: inset 0 1px 1px #fff, 0 4px 10px rgba(20, 48, 86, 0.08);
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px 12px;
    }
    .legend-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 10.5px;
    }
    .legend-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--ink-muted);
      font-weight: 700;
      white-space: nowrap;
    }
    .legend-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .legend-val {
      font-size: 10.5px;
      color: var(--ink-strong);
      font-weight: 800;
      white-space: nowrap;
    }

    /* === Row 3 & Row 4: 3-Column & 2-Column Grids === */
    .three-col-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .two-col-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .mini-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 8px;
      flex-wrap: wrap;
    }
    .mini-card-head h3 {
      margin: 0;
      font-size: 12.5px;
      font-weight: 800;
      color: var(--ink-strong);
    }
    .mini-head-tools {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .mini-tabs-3d {
      display: inline-flex;
      background: #e7eff8;
      border-radius: 8px;
      padding: 2px;
      gap: 2px;
      box-shadow: inset 0 1px 2px rgba(15, 42, 78, 0.12);
    }
    .mini-tab {
      border: none;
      background: transparent;
      padding: 2px 7px;
      border-radius: 6px;
      font-size: 9.5px;
      font-weight: 800;
      color: #64748b;
      cursor: pointer;
    }
    .mini-tab.active {
      background: #ffffff;
      color: #0369a1;
      box-shadow: 0 2px 5px rgba(15, 42, 78, 0.14);
    }
    .btn-circle-3d {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      border: 1px solid rgba(255,255,255,0.95);
      background: linear-gradient(145deg, #ffffff, #e2edf8);
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      cursor: pointer;
      box-shadow: 0 3px 7px rgba(15, 42, 78, 0.1);
    }
    .btn-circle-3d:hover { color: #0284c7; }

    .mini-table-wrap {
      overflow-x: auto;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(226, 236, 248, 0.9);
    }
    .mini-table-3d {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .mini-table-3d thead th {
      background: #e9f1fa;
      color: #51657a;
      font-size: 9.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      padding: 6px 8px;
      border-bottom: 1px solid #d8e5f3;
      white-space: nowrap;
    }
    .mini-table-3d tbody td {
      padding: 5.5px 8px;
      border-top: 1px solid rgba(226, 236, 248, 0.7);
      color: #1e293b;
      white-space: nowrap;
    }
    .mini-table-3d tbody tr:hover { background: rgba(224, 242, 254, 0.35); }
    .row-total-highlight td { background: rgba(219, 234, 254, 0.45); }
    .row-margin-highlight td { background: rgba(209, 250, 229, 0.45); }

    .mini-row-link {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      color: inherit !important;
      text-decoration: none !important;
    }
    .mini-badge {
      width: 18px;
      height: 18px;
      border-radius: 5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 9.5px;
      flex-shrink: 0;
    }
    .mb-blue { background: #dbeafe; color: #2563eb; }
    .mb-teal { background: #ccfbf1; color: #0d9488; }
    .mb-indigo { background: #e0e7ff; color: #4f46e5; }
    .mb-emerald { background: #d1fae5; color: #059669; }
    .mb-slate { background: #e2e8f0; color: #334155; }
    .mb-violet { background: #ede9fe; color: #7c3aed; }
    .mb-amber { background: #fef3c7; color: #d97706; }
    .mb-rose { background: #ffe4e6; color: #e11d48; }

    /* === Top Performers === */
    .top-view-link {
      font-size: 10.5px;
      font-weight: 700;
      color: #0284c7 !important;
      text-decoration: none !important;
      background: #e0f2fe;
      padding: 2px 8px;
      border-radius: 7px;
    }
    .top-list-card.collapsed .top-list-body { display: none; }
    .top-list-body {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .top-rank-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 8px;
      border-radius: 9px;
      background: rgba(255,255,255,0.72);
      border: 1px solid rgba(226, 236, 248, 0.9);
    }
    .top-rank-left {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .rank-pill {
      width: 19px;
      height: 19px;
      border-radius: 6px;
      background: linear-gradient(145deg, #e0f2fe, #bae6fd);
      color: #0369a1;
      font-size: 10px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .op-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .top-rank-name {
      display: flex;
      flex-direction: column;
      min-width: 0;
      line-height: 1.15;
    }
    .top-rank-name strong {
      font-size: 11px;
      color: var(--ink-strong);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .top-rank-name small { font-size: 9.5px; color: var(--ink-muted); }
    .top-rank-right {
      text-align: right;
      line-height: 1.15;
      flex-shrink: 0;
    }
    .top-rank-right strong { display: block; font-size: 11px; color: #0369a1; }
    .top-rank-right small { font-size: 9.5px; color: var(--ink-muted); }
    .top-empty {
      text-align: center;
      padding: 12px 8px;
      font-size: 11px;
      color: var(--ink-muted);
      background: rgba(255,255,255,0.55);
      border-radius: 9px;
    }

    /* === Core Summary & Detail Tables === */
    .core-card-3d.accent-blue { border-top: 3px solid #2563eb; }
    .core-card-3d.accent-green { border-top: 3px solid #10b981; }
    .core-card-3d.accent-purple { border-top: 3px solid #8b5cf6; }
    .core-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid rgba(203, 213, 225, 0.45);
      padding-bottom: 6px;
      margin-bottom: 7px;
    }
    .core-card-title {
      font-size: 12px;
      font-weight: 800;
      text-transform: uppercase;
      margin: 0;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .core-link-pill {
      font-size: 10.5px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 7px;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      text-decoration: none !important;
    }
    .core-main-stat {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .core-big-rupee { font-size: 20px; font-weight: 800; color: var(--ink-strong); }
    .core-big-count { font-size: 12px; font-weight: 700; color: var(--ink-muted); }
    .core-pill-row { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px; }
    .core-mini-pill {
      background: rgba(255,255,255,0.8);
      border: 1px solid rgba(203, 213, 225, 0.65);
      border-radius: 6px;
      padding: 3px 6px;
      font-size: 10.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex: 1 1 auto;
      justify-content: center;
    }

    .detail-table-card { margin-bottom: 10px; }
    .operator-table-container {
      max-height: 360px;
      overflow-y: auto;
    }
    .table-compact { margin-bottom: 0; font-size: 11.5px; }
    .table-compact th {
      background: #eaf2fb !important;
      color: #475569;
      font-weight: 700;
      font-size: 10.5px;
      text-transform: uppercase;
      padding: 6px 8px !important;
      position: sticky;
      top: 0;
      z-index: 4;
    }
    .table-compact td { padding: 5px 8px !important; vertical-align: middle !important; }
    .table-compact tfoot td {
      background: #eaf2fb !important;
      font-weight: 800;
      border-top: 2px solid #cbd5e1 !important;
    }
    .operator-badge-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      display: inline-block;
      margin-right: 6px;
      flex-shrink: 0;
    }

    /* === Responsive Breakpoints === */
    @media (max-width: 1280px) {
      .pending-row-3d { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .stats-donut-grid { grid-template-columns: 1fr; }
      .three-col-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 991px) {
      .dash-main { padding: 10px 10px 18px 10px; }
      .mobile-nav-btn { display: inline-flex; align-items: center; justify-content: center; }
      .dash-sidebar {
        transform: translateX(-115%);
        width: var(--sidebar-expanded-w);
        transition: transform 0.24s ease;
      }
      .dash-sidebar.mobile-open {
        transform: translateX(0);
      }
      .three-col-grid { grid-template-columns: 1fr; }
      .two-col-grid { grid-template-columns: 1fr; }
    }
    @media (max-width: 640px) {
      .pending-row-3d { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .top-action-label { display: none; }
      .legend-3d-box { grid-template-columns: 1fr; }
    }
  </style>`;
}

function renderDashboardScripts(initialPeriod) {
  return `<script>
  (function () {
    function updateClock() {
      var d = new Date();
      var opts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true };
      var clockEl = document.getElementById('liveClock');
      if (clockEl) {
        clockEl.textContent = d.toLocaleTimeString('en-IN', opts);
      }
    }
    setInterval(updateClock, 1000);
    updateClock();

    var currentPeriod = '${escapeHtml(initialPeriod)}';

    // Sidebar accordion groups & mobile drawer
    var sidebar = document.getElementById('dashSidebar');
    var mobileBackdrop = document.getElementById('sbMobileBackdrop');
    var mobileTrigger = document.getElementById('mobileNavTrigger');

    if (mobileTrigger && sidebar && mobileBackdrop) {
      mobileTrigger.addEventListener('click', function () {
        sidebar.classList.toggle('mobile-open');
        mobileBackdrop.classList.toggle('show');
      });
      mobileBackdrop.addEventListener('click', function () {
        sidebar.classList.remove('mobile-open');
        mobileBackdrop.classList.remove('show');
      });
    }

    document.querySelectorAll('.sb-toggle-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var li = btn.closest('.sb-has-sub');
        if (!li) return;
        var isOpen = li.classList.toggle('open');
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    });

    // Notification popover toggle
    var bellBtn = document.getElementById('notifBellBtn');
    var notifPop = document.getElementById('notifPopover');
    if (bellBtn && notifPop) {
      bellBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = notifPop.classList.toggle('open');
        notifPop.setAttribute('aria-hidden', open ? 'false' : 'true');
      });
      document.addEventListener('click', function (e) {
        if (!notifPop.contains(e.target) && e.target !== bellBtn) {
          notifPop.classList.remove('open');
          notifPop.setAttribute('aria-hidden', 'true');
        }
      });
    }

    // Balance Statistics tab focus switcher
    var balCard = document.getElementById('balanceStatsCard');
    document.querySelectorAll('[data-bal-tab]').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        var target = tabBtn.getAttribute('data-bal-tab') || 'all';
        document.querySelectorAll('[data-bal-tab]').forEach(function (b) { b.classList.remove('active'); });
        tabBtn.classList.add('active');
        if (balCard) balCard.setAttribute('data-bal-focus', target);
      });
    });

    // Top performers card +/- collapse
    document.querySelectorAll('.js-card-collapse').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = btn.getAttribute('data-target');
        var card = targetId ? document.getElementById(targetId) : null;
        if (!card) return;
        var collapsed = card.classList.toggle('collapsed');
        btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        var icon = btn.querySelector('i');
        if (icon) {
          icon.className = collapsed ? 'fa fa-minus' : 'fa fa-plus';
        }
      });
    });

    // Safe DOM updater for Daily / Weekly / Live switch & card refresh
    function updateServiceTableAndDonut(payload) {
      if (!payload) return;
      var periodTitleMap = {
        daily: "TODAY'S STATISTICS",
        weekly: "WEEKLY STATISTICS",
        live: "LIVE STATISTICS (1H)"
      };
      var contribTitleMap = {
        daily: "TODAY'S CONTRIBUTION",
        weekly: "WEEKLY CONTRIBUTION",
        live: "LIVE CONTRIBUTION"
      };
      var heading = document.getElementById('statsPeriodHeading');
      var sub = document.getElementById('statsPeriodLabel');
      var cHeading = document.getElementById('contributionHeading');
      if (heading && periodTitleMap[payload.period]) heading.textContent = periodTitleMap[payload.period];
      if (sub && payload.periodLabel) sub.textContent = payload.periodLabel;
      if (cHeading && contribTitleMap[payload.period]) cHeading.textContent = contribTitleMap[payload.period];

      var tbody = document.querySelector('#todayStatsTable tbody');
      if (tbody && Array.isArray(payload.serviceRows)) {
        while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
        payload.serviceRows.forEach(function (row, idx) {
          var tr = document.createElement('tr');
          tr.setAttribute('data-service-row', row.key || '');

          var tdSr = document.createElement('td');
          tdSr.className = 'td-sr text-center';
          tdSr.textContent = String(idx + 1);
          tr.appendChild(tdSr);

          var tdSvc = document.createElement('td');
          tdSvc.className = 'td-svc';
          var wrap = document.createElement('div');
          wrap.className = 'svc-name-cell';
          var nameSpan = document.createElement('span');
          nameSpan.textContent = row.name || '';
          wrap.appendChild(nameSpan);
          if (row.key === 'mobile') {
            var spark = document.createElement('span');
            spark.className = 'svc-spark-bars';
            [8, 13, 10, 16, 11, 18].forEach(function (h, bIdx) {
              var bar = document.createElement('i');
              bar.style.height = h + 'px';
              bar.style.background = bIdx % 2 === 0 ? '#38bdf8' : '#16a34a';
              spark.appendChild(bar);
            });
            wrap.appendChild(spark);
          }
          tdSvc.appendChild(wrap);
          tr.appendChild(tdSvc);

          var tdOk = document.createElement('td');
          tdOk.className = 'td-success';
          var okSpan = document.createElement('span');
          okSpan.textContent = '₹' + row.successRupees + ' (' + row.successCount + ')';
          tdOk.appendChild(okSpan);
          if (row.successCount > 0) {
            var up = document.createElement('i');
            up.className = 'fa fa-line-chart trend-up-icon';
            tdOk.appendChild(up);
          }
          tr.appendChild(tdOk);

          var tdPend = document.createElement('td');
          tdPend.className = 'td-pending';
          tdPend.textContent = '₹' + row.pendingRupees + ' (' + row.pendingCount + ')';
          tr.appendChild(tdPend);

          var tdFail = document.createElement('td');
          tdFail.className = 'td-failure';
          tdFail.textContent = '₹' + row.failedRupees + ' (' + row.failedCount + ')';
          tr.appendChild(tdFail);

          var tdTot = document.createElement('td');
          tdTot.className = 'td-total';
          tdTot.textContent = '₹' + row.totalRupees + ' (' + row.totalCount + ')';
          tr.appendChild(tdTot);

          tbody.appendChild(tr);
        });
      }

      // Update Legend safely
      var legendBox = document.getElementById('contributionLegend');
      if (legendBox && Array.isArray(payload.contributionSlices)) {
        while (legendBox.firstChild) legendBox.removeChild(legendBox.firstChild);
        payload.contributionSlices.forEach(function (slice) {
          var item = document.createElement('div');
          item.className = 'legend-row';
          var lbl = document.createElement('span');
          lbl.className = 'legend-label';
          var dot = document.createElement('i');
          dot.className = 'legend-dot';
          dot.style.background = (slice.colors && slice.colors.dot) || '#38bdf8';
          var txt = document.createElement('span');
          txt.textContent = slice.name || '';
          lbl.appendChild(dot);
          lbl.appendChild(txt);
          var val = document.createElement('strong');
          val.className = 'legend-val';
          val.textContent = '₹' + slice.totalFormatted + ' (' + slice.totalCount + ')';
          item.appendChild(lbl);
          item.appendChild(val);
          legendBox.appendChild(item);
        });
      }

      // Update 3D Donut SVG arcs & callouts safely
      var svgEl = document.getElementById('contributionDonutSvg');
      if (svgEl && Array.isArray(payload.contributionSlices)) {
        var ns = 'http://www.w3.org/2000/svg';
        while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);

        var cx = 150, cy = 112, outerR = 76, innerR = 45;
        function arcPath(ox, oy, or, ir, sDeg, eDeg) {
          var rad = function (deg) { return ((deg - 90) * Math.PI) / 180; };
          var x1 = ox + or * Math.cos(rad(sDeg)), y1 = oy + or * Math.sin(rad(sDeg));
          var x2 = ox + or * Math.cos(rad(eDeg)), y2 = oy + or * Math.sin(rad(eDeg));
          var x3 = ox + ir * Math.cos(rad(eDeg)), y3 = oy + ir * Math.sin(rad(eDeg));
          var x4 = ox + ir * Math.cos(rad(sDeg)), y4 = oy + ir * Math.sin(rad(sDeg));
          var lg = (eDeg - sDeg) > 180 ? 1 : 0;
          return 'M ' + x1.toFixed(2) + ' ' + y1.toFixed(2) + ' A ' + or + ' ' + or + ' 0 ' + lg + ' 1 ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' L ' + x3.toFixed(2) + ' ' + y3.toFixed(2) + ' A ' + ir + ' ' + ir + ' 0 ' + lg + ' 0 ' + x4.toFixed(2) + ' ' + y4.toFixed(2) + ' Z';
        }

        var defs = document.createElementNS(ns, 'defs');
        var filter = document.createElementNS(ns, 'filter');
        filter.setAttribute('id', 'donutSoftShadow');
        filter.setAttribute('x', '-20%');
        filter.setAttribute('y', '-20%');
        filter.setAttribute('width', '140%');
        filter.setAttribute('height', '140%');
        var drop = document.createElementNS(ns, 'feDropShadow');
        drop.setAttribute('dx', '0');
        drop.setAttribute('dy', '10');
        drop.setAttribute('stdDeviation', '8');
        drop.setAttribute('flood-color', '#1e3a5f');
        drop.setAttribute('flood-opacity', '0.22');
        filter.appendChild(drop);
        defs.appendChild(filter);

        var centerGrad = document.createElementNS(ns, 'radialGradient');
        centerGrad.setAttribute('id', 'donutCenterGlow');
        centerGrad.setAttribute('cx', '50%');
        centerGrad.setAttribute('cy', '40%');
        centerGrad.setAttribute('r', '60%');
        var cg1 = document.createElementNS(ns, 'stop');
        cg1.setAttribute('offset', '0%');
        cg1.setAttribute('stop-color', '#ffffff');
        cg1.setAttribute('stop-opacity', '0.95');
        var cg2 = document.createElementNS(ns, 'stop');
        cg2.setAttribute('offset', '100%');
        cg2.setAttribute('stop-color', '#e2edf7');
        cg2.setAttribute('stop-opacity', '0.75');
        centerGrad.appendChild(cg1);
        centerGrad.appendChild(cg2);
        defs.appendChild(centerGrad);

        var activeSlices = payload.contributionSlices.filter(function (s) {
          return Number(String(s.totalFormatted || '0').replace(/,/g, '') || 0) > 0;
        });
        var hasData = activeSlices.length > 0;
        var drawList = hasData ? activeSlices : payload.contributionSlices.slice(0, 4);
        var arcs = [];

        if (hasData) {
          var vals = drawList.map(function (s) {
            return Math.max(0.01, Number(String(s.totalFormatted || '0').replace(/,/g, '') || 0));
          });
          var vTotal = vals.reduce(function (a, b) { return a + b; }, 0);
          var rawDegs = vals.map(function (v) { return Math.max(14, (v / vTotal) * 360); });
          var degSum = rawDegs.reduce(function (a, b) { return a + b; }, 0);
          var scale = 360 / degSum;
          var cur = 0;
          drawList.forEach(function (slice, idx) {
            var span = Math.max(10, rawDegs[idx] * scale);
            var sDeg = cur + 1.8;
            var eDeg = Math.min(cur + span - 1.8, cur + span - 0.5);
            cur += span;
            arcs.push({ slice: slice, sDeg: sDeg, eDeg: (eDeg - sDeg >= 359 ? sDeg + 358 : eDeg) });
          });
        } else {
          var step = 360 / Math.max(1, drawList.length);
          drawList.forEach(function (slice, idx) {
            arcs.push({ slice: slice, sDeg: idx * step + 2.5, eDeg: (idx + 1) * step - 2.5 });
          });
        }

        arcs.forEach(function (a, idx) {
          var lg = document.createElementNS(ns, 'linearGradient');
          lg.setAttribute('id', 'donutGradDyn_' + idx);
          lg.setAttribute('x1', '0%');
          lg.setAttribute('y1', '0%');
          lg.setAttribute('x2', '100%');
          lg.setAttribute('y2', '100%');
          var st1 = document.createElementNS(ns, 'stop');
          st1.setAttribute('offset', '0%');
          st1.setAttribute('stop-color', (a.slice.colors && a.slice.colors.start) || '#38bdf8');
          var st2 = document.createElementNS(ns, 'stop');
          st2.setAttribute('offset', '100%');
          st2.setAttribute('stop-color', (a.slice.colors && a.slice.colors.end) || '#2563eb');
          lg.appendChild(st1);
          lg.appendChild(st2);
          defs.appendChild(lg);
        });
        svgEl.appendChild(defs);

        var grp = document.createElementNS(ns, 'g');
        grp.setAttribute('filter', 'url(#donutSoftShadow)');
        grp.setAttribute('opacity', hasData ? '1' : '0.45');
        arcs.forEach(function (a) {
          var dp = document.createElementNS(ns, 'path');
          dp.setAttribute('d', arcPath(cx, cy + 9, outerR, innerR, a.sDeg, a.eDeg));
          dp.setAttribute('fill', (a.slice.colors && a.slice.colors.depth) || '#1d4ed8');
          dp.setAttribute('opacity', '0.88');
          grp.appendChild(dp);
        });
        arcs.forEach(function (a, idx) {
          var tp = document.createElementNS(ns, 'path');
          tp.setAttribute('d', arcPath(cx, cy, outerR, innerR, a.sDeg, a.eDeg));
          tp.setAttribute('fill', 'url(#donutGradDyn_' + idx + ')');
          tp.setAttribute('stroke', 'rgba(255,255,255,0.65)');
          tp.setAttribute('stroke-width', '1.2');
          tp.setAttribute('class', 'donut-slice-path');
          grp.appendChild(tp);
        });
        svgEl.appendChild(grp);

        var cHole = document.createElementNS(ns, 'circle');
        cHole.setAttribute('cx', String(cx));
        cHole.setAttribute('cy', String(cy));
        cHole.setAttribute('r', String(innerR - 4));
        cHole.setAttribute('fill', 'url(#donutCenterGlow)');
        cHole.setAttribute('stroke', 'rgba(255,255,255,0.9)');
        cHole.setAttribute('stroke-width', '1.5');
        svgEl.appendChild(cHole);

        var tLbl = document.createElementNS(ns, 'text');
        tLbl.setAttribute('x', String(cx));
        tLbl.setAttribute('y', String(cy - 4));
        tLbl.setAttribute('text-anchor', 'middle');
        tLbl.setAttribute('fill', '#64748b');
        tLbl.setAttribute('font-size', '9.5');
        tLbl.setAttribute('font-weight', '700');
        tLbl.textContent = 'TOTAL VOL';
        svgEl.appendChild(tLbl);

        var tVal = document.createElementNS(ns, 'text');
        tVal.setAttribute('id', 'donutCenterTotal');
        tVal.setAttribute('x', String(cx));
        tVal.setAttribute('y', String(cy + 13));
        tVal.setAttribute('text-anchor', 'middle');
        tVal.setAttribute('fill', '#0f2942');
        tVal.setAttribute('font-size', '12');
        tVal.setAttribute('font-weight', '800');
        var sumRs = Array.isArray(payload.serviceRows)
          ? payload.serviceRows.reduce(function (acc, r) { return acc + Number(String(r.totalRupees || '0').replace(/,/g, '') || 0); }, 0)
          : 0;
        tVal.textContent = '₹' + Math.round(sumRs).toLocaleString('en-IN');
        svgEl.appendChild(tVal);
      }

      // Update Donut Callouts
      var calloutsEl = document.getElementById('donutCallouts');
      if (calloutsEl && Array.isArray(payload.contributionSlices)) {
        var positions = [
          { x: 12, y: 88 },
          { x: 222, y: 24 },
          { x: 230, y: 78 },
          { x: 214, y: 132 }
        ];
        while (calloutsEl.firstChild) calloutsEl.removeChild(calloutsEl.firstChild);
        var hasTotal = payload.contributionSlices.some(function (s) { return s.totalCount > 0 || (s.sharePct || 0) > 0; });
        payload.contributionSlices.slice(0, 4).forEach(function (slice, idx) {
          var pos = positions[idx] || positions[3];
          var pill = document.createElement('div');
          pill.className = 'donut-callout';
          pill.style.left = pos.x + 'px';
          pill.style.top = pos.y + 'px';
          var dot = document.createElement('span');
          dot.className = 'callout-dot';
          dot.style.background = (slice.colors && slice.colors.dot) || '#38bdf8';
          var label = document.createElement('span');
          label.textContent = slice.name + (hasTotal ? ' (' + Number(slice.sharePct || 0).toFixed(1) + '%)' : '');
          pill.appendChild(dot);
          pill.appendChild(label);
          calloutsEl.appendChild(pill);
        });
      }
    }

    async function loadPeriodData(period) {
      currentPeriod = period;
      try {
        var res = await fetch('/admin/dashboard?format=json&period=' + encodeURIComponent(period), {
          credentials: 'same-origin',
          headers: { 'Accept': 'application/json' }
        });
        if (!res.ok) return;
        var json = await res.json();
        updateServiceTableAndDonut(json);
      } catch (_) {}
    }

    document.querySelectorAll('.seg-btn[data-period]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var period = btn.getAttribute('data-period') || 'daily';
        document.querySelectorAll('.seg-btn[data-period]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        loadPeriodData(period);
      });
    });

    if (mainRefresh) {
      mainRefresh.addEventListener('click', function () {
        location.reload();
      });
    }
    document.querySelectorAll('.js-card-refresh').forEach(function (btn) {
      btn.addEventListener('click', function () {
        location.reload();
      });
    });

    // Logout handler
    document.addEventListener('click', async function (e) {
      var btn = e.target.closest('#logout-button, .exchange-strip-logout');
      if (btn) {
        e.preventDefault();
        try {
          var res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
          var data = await res.json().catch(function () { return {}; });
          if (data && data.redirect) {
            window.location.href = data.redirect;
            return;
          }
        } catch (_) {}
        window.location.href = '/admin/login';
      }
    });

    // Dashboard Excel / CSV Export
    function escapeCsv(val) {
      if (val === null || val === undefined) return '""';
      var s = String(val).replace(/\\r\\n/g, ' ').replace(/[\\r\\n]/g, ' ').replace(/\\s+/g, ' ').trim();
      return '"' + s.replace(/"/g, '""') + '"';
    }

    function exportDashboardExcel(triggerBtn) {
      try {
        var csv = '\\uFEFF';
        csv += escapeCsv('ADMIN DASHBOARD REPORT') + '\\r\\n';
        csv += escapeCsv('Generated At') + ',' + escapeCsv(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })) + '\\r\\n\\r\\n';

        document.querySelectorAll('table').forEach(function (table, idx) {
          var card = table.closest('.card-3d');
          var titleEl = card ? card.querySelector('h2, h3') : null;
          var title = titleEl ? titleEl.textContent.trim() : ('Table ' + (idx + 1));
          csv += escapeCsv('--- [' + title + '] ---') + '\\r\\n';
          table.querySelectorAll('tr').forEach(function (tr) {
            var cells = [];
            tr.querySelectorAll('th, td').forEach(function (cell) {
              cells.push(escapeCsv(cell.textContent.replace(/\\s+/g, ' ').trim()));
            });
            if (cells.length) csv += cells.join(',') + '\\r\\n';
          });
          csv += '\\r\\n';
        });

        var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'Admin_Dashboard_' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);

        if (triggerBtn) {
          var orig = triggerBtn.innerHTML;
          triggerBtn.innerHTML = '<i class="fa fa-check"></i> <span>Downloaded!</span>';
          setTimeout(function () { triggerBtn.innerHTML = orig; }, 2000);
        }
      } catch (err) {
        console.error('[Dashboard Export Error]', err);
      }
    }

    var excelBtn = document.getElementById('exchange-global-excel-download');
    if (excelBtn) {
      excelBtn.addEventListener('click', function () {
        exportDashboardExcel(excelBtn);
      });
    }

    // Auto-refresh every 45 seconds for live command center
    setInterval(function () {
      loadPeriodData(currentPeriod);
    }, 45000);
  })();
  </script>`;
}

function renderAdminDashboardHtml(data) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no">
  <title>Admin Live Dashboard - ${escapeHtml(data.websiteName)}</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  ${renderDashboardStyles()}
</head>
<body class="dash-3d-body">
  <div class="dash-shell">
    ${renderCompactHoverSidebar(data.websiteName, '/admin/')}

    <main class="dash-main">
      ${renderTopUtilityBar(data)}

      <div class="dash-title-bar">
        <div class="dash-title-left">
          <h1>Dashboard</h1>
          <span class="dash-subtitle">Admin Dashboard &amp; Live Command Center</span>
        </div>
        <div class="dash-title-right">
          <a href="/admin/payment/fund-request" class="queue-mini-pill pill-3d" title="View Pending Wallet Topup Requests">
            <i class="fa fa-money text-success"></i>
            <span>Pending Fund Requests</span>
            <b>${data.pending.payments.count}</b>
          </a>
        </div>
      </div>

      ${renderPendingRow(data)}
      ${renderStatsAndDonutSection(data)}
      ${renderThreeColumnStats(data)}
      ${renderTopPerformersRow(data)}
      ${renderDetailedOperationsSection(data)}
    </main>
  </div>

  <script src="/assets/js/jquery-3.5.1.min.js"></script>
  <script src="/assets/plugins/bootstrap/js/bootstrap.bundle.min.js"></script>
  <script src="/auth-client.js"></script>
  ${renderDashboardScripts(data.periodInfo.period)}
</body>
</html>`;
}

function renderAdminShellPage({
  title = 'Admin Panel',
  activePath = '/admin/',
  websiteName = 'Easy Recharge Solution',
  adminName = 'Admin',
  bodyHtml = '',
  extraCss = '',
  extraScripts = '',
}) {
  const istDateStr = new Date().toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const topBarData = {
    adminName,
    istDateStr,
    whatsappConnected: true,
    pending: {
      recharges: { count: 0 },
      complaints: { count: 0 },
      payments: { count: 0 },
      kyc: { count: 0 },
    },
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  ${renderDashboardStyles()}
  <style>
    .dash-main { padding: 7px 12px 14px 92px; }
    .dash-topbar { margin-bottom: 6px; }
    ${extraCss}
  </style>
</head>
<body class="dash-3d-body">
  <div class="dash-shell">
    ${renderCompactHoverSidebar(websiteName, activePath)}

    <main class="dash-main">
      ${renderTopUtilityBar(topBarData)}
      ${bodyHtml}
    </main>
  </div>

  <script src="/assets/js/jquery-3.5.1.min.js"></script>
  <script src="/assets/plugins/bootstrap/js/bootstrap.min.js"></script>
  <script src="/auth-client.js"></script>
  <script>
  (function () {
    function updateClock() {
      var d = new Date();
      var opts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true };
      var clockEl = document.getElementById('liveClock');
      if (clockEl) clockEl.textContent = d.toLocaleTimeString('en-IN', opts);
    }
    setInterval(updateClock, 1000);
    updateClock();

    var sidebar = document.getElementById('dashSidebar');
    var mobileBackdrop = document.getElementById('sbMobileBackdrop');
    var mobileTrigger = document.getElementById('mobileNavTrigger');
    if (mobileTrigger && sidebar && mobileBackdrop) {
      mobileTrigger.addEventListener('click', function () {
        sidebar.classList.toggle('mobile-open');
        mobileBackdrop.classList.toggle('show');
      });
      mobileBackdrop.addEventListener('click', function () {
        sidebar.classList.remove('mobile-open');
        mobileBackdrop.classList.remove('show');
      });
    }
    document.querySelectorAll('.sb-toggle-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var li = btn.closest('.sb-has-sub');
        if (!li) return;
        var isOpen = li.classList.toggle('open');
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    });

    var bellBtn = document.getElementById('notifBellBtn');
    var notifPop = document.getElementById('notifPopover');
    if (bellBtn && notifPop) {
      bellBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = notifPop.classList.toggle('open');
        notifPop.setAttribute('aria-hidden', open ? 'false' : 'true');
      });
      document.addEventListener('click', function (e) {
        if (!notifPop.contains(e.target) && e.target !== bellBtn) {
          notifPop.classList.remove('open');
          notifPop.setAttribute('aria-hidden', 'true');
        }
      });
    }

    var excelBtn = document.getElementById('exchange-global-excel-download');
    if (excelBtn) {
      excelBtn.addEventListener('click', function () {
        var rows = [];
        document.querySelectorAll('table tr').forEach(function (tr) {
          var cols = [];
          tr.querySelectorAll('th, td').forEach(function (c) {
            cols.push('"' + c.textContent.replace(/\\s+/g, ' ').trim().replace(/"/g, '""') + '"');
          });
          if (cols.length) rows.push(cols.join(','));
        });
        if (!rows.length) return;
        var blob = new Blob(['\\uFEFF' + rows.join('\\r\\n')], { type: 'text/csv;charset=utf-8;' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'Report_' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      });
    }
  })();
  </script>
  ${extraScripts}
</body>
</html>`;
}

module.exports = {
  renderAdminDashboardHtml,
  renderAdminShellPage,
  renderCompactHoverSidebar,
  renderDashboardStyles,
};
