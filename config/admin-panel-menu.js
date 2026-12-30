'use strict';

const { escapeHtml } = require('../lib/page-utils');

const ADMIN_PANEL_MENU = [
  { label: 'Dashboard', path: '/admin/', icon: 'fa fa-tachometer' },
  {
    label: 'Reports',
    path: '#',
    icon: 'fa fa-bar-chart',
    items: [
      { label: 'Recharge Report', path: '/admin/reports/recharge-report' },
      { label: 'Live Recharge Report', path: '/admin/reports/live-recharge' },
      { label: 'Pending Recharge Report', path: '/admin/reports/pending-recharge', newTab: true },
      { label: 'Recharge Log', path: '/admin/reports/recharge-log' },
      { label: 'Complain Report', path: '/admin/reports/complain-report' },
    ],
  },
  {
    label: 'Routings',
    path: '#',
    icon: 'fa fa-random',
    items: [
      { label: 'General Routing', path: '/admin/routings/general' },
      { label: 'Special Routing', path: '/admin/routings/special' },
    ],
  },
  {
    label: 'Users',
    path: '#',
    icon: 'fa fa-users',
    items: [
      { label: 'Add Users', path: '/admin/users/add' },
      { label: 'Users List', path: '/admin/users/list' },
      { label: 'Delete User List', path: '/admin/users/deleted' },
      { label: 'Login History', path: '/admin/users/login-history' },
    ],
  },
  {
    label: 'Payments',
    path: '#',
    icon: 'fa fa-credit-card',
    items: [
      { label: 'Fund Transfer', path: '/admin/payments/fund-transfer' },
      { label: 'Fund Transfer Report', path: '/admin/payments/fund-transfer-report' },
      { label: 'Pending Fund Request', path: '/admin/payments/pending-fund-request' },
      { label: 'Credit/Debit Note', path: '/admin/payments/credit-debit-note' },
      { label: 'Manage Bank Detail', path: '/admin/payments/manage-bank-detail' },
    ],
  },
  {
    label: 'Accounts',
    path: '#',
    icon: 'fa fa-book',
    items: [
      { label: 'Payment Report', path: '/admin/accounts/payment-report' },
      { label: 'Ledger', path: '/admin/accounts/ledger' },
      { label: 'Admin Profit', path: '/admin/accounts/admin-profit' },
    ],
  },
  { label: 'Credit', path: '/admin/credit', icon: 'fa fa-university' },
  {
    label: 'APIS',
    path: '#',
    icon: 'fa fa-plug',
    items: [
      { label: 'Add API / Quick API', path: '/admin/apis/add' },
      { label: 'API List', path: '/admin/apis/list' },
      { label: 'Plan API', path: '/admin/apis/plan-api' },
    ],
  },
  {
    label: 'Operator',
    path: '#',
    icon: 'fa fa-mobile',
    items: [
      { label: 'Add Operator', path: '/admin/operator/add' },
      { label: 'Operator List', path: '/admin/operator/list' },
    ],
  },
  {
    label: 'Extra',
    path: '#',
    icon: 'fa fa-sliders',
    alignRight: true,
    items: [
      { label: 'Send Mobile App Notification', path: '/admin/extra/send-mobile-notification' },
      { label: 'Send Bulk Email', path: '/admin/extra/send-bulk-email' },
      { label: 'Send Bulk WhatsApp', path: '/admin/extra/send-bulk-whatsapp' },
      { label: 'Message Logs', path: '/admin/extra/message-logs' },
    ],
  },
  {
    label: 'Settings',
    path: '#',
    icon: 'fa fa-cogs',
    alignRight: true,
    items: [
      { label: 'General Setting', path: '/admin/settings/general' },
      { label: 'Website Setting', path: '/admin/settings/website' },
      { label: 'Payment', path: '/admin/settings/payment' },
      { label: 'Email', path: '/admin/settings/email' },
      { label: 'WhatsApp', path: '/admin/settings/whatsapp' },
      { label: 'Notifications', path: '/admin/settings/notifications' },
    ],
  },
  {
    label: 'B2C Setting',
    path: '#',
    icon: 'fa fa-shopping-bag',
    alignRight: true,
    items: [
      { label: 'Margin', path: '/admin/b2c-setting/margin' },
      { label: 'Referal', path: '/admin/b2c-setting/referral' },
    ],
  },
  {
    label: 'Shopping',
    path: '#',
    icon: 'fa fa-shopping-cart',
    alignRight: true,
    items: [
      { label: 'Add product', path: '/admin/shopping/add-product' },
      { label: 'Show products', path: '/admin/shopping/show-products' },
    ],
  },
];

const ADMIN_PANEL_PAGES = new Map();
for (const item of ADMIN_PANEL_MENU) {
  if (item.path && item.path !== '#') {
    ADMIN_PANEL_PAGES.set(item.path, { title: item.label, section: 'Admin Panel', path: item.path });
  }
  for (const child of item.items || []) {
    ADMIN_PANEL_PAGES.set(child.path, { title: child.label, section: item.label, path: child.path });
  }
}
ADMIN_PANEL_PAGES.set('/admin', { title: 'Dashboard', section: 'Admin Panel', path: '/admin/' });
ADMIN_PANEL_PAGES.set('/admin/dashboard', { title: 'Dashboard', section: 'Admin Panel', path: '/admin/' });
ADMIN_PANEL_PAGES.set('/admin/index.html', { title: 'Dashboard', section: 'Admin Panel', path: '/admin/' });

function renderAdminMenuList(activePath = '') {
  return ADMIN_PANEL_MENU.map((item) => {
    const label = escapeHtml(item.label);
    const iconHtml = item.icon ? `<i class="${item.icon} menu-icon mr-1"></i>` : '';
    if (!item.items?.length) {
      const isHome = item.path === '/admin/';
      const activeClass = (activePath === item.path || (isHome && (activePath === '/admin' || activePath === '/admin/dashboard')) || (!isHome && activePath.startsWith(item.path))) ? ' active' : '';
      return `<li aria-haspopup="true"><a class="font-weight-bold${activeClass}" style="font-weight:700" href="${item.path}">${iconHtml}${label}</a></li>`;
    }
    const hasActiveChild = item.items.some((c) => activePath && activePath.startsWith(c.path));
    const activeClass = hasActiveChild ? ' active' : '';
    const subMenuClass = item.alignRight ? 'sub-menu sub-menu-right' : 'sub-menu';
    const children = item.items.map((child) => {
      const childActive = activePath === child.path ? ' active text-primary' : '';
      const targetAttr = child.newTab ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<li aria-haspopup="true"><a class="font-weight-bold${childActive}" style="font-weight:700" href="${child.path}"${targetAttr}>${escapeHtml(child.label)}</a></li>`;
    }).join('');
    return `<li aria-haspopup="true"><a href="${item.path}" class="sub-icon font-weight-bold${activeClass}" style="font-weight:700">${iconHtml}${label} <i class="fa fa-angle-down horizontal-icon"></i></a><ul class="${subMenuClass}">${children}</ul></li>`;
  }).join('');
}

function renderAdminNavigation(activePath = '') {
  const entries = renderAdminMenuList(activePath);
  return `<!-- Horizontal-menu -->
  <div class="sticky">
    <div class="horizontal-main hor-menu clearfix">
      <div class="horizontal-mainwrapper container-fluid px-2 clearfix">
        <nav class="horizontalMenu clearfix">
          <ul class="horizontalMenu-list">${entries}</ul>
        </nav>
      </div>
    </div>
  </div>
  <!-- Horizontal-menu end -->
  <style>
    .sticky .horizontal-main {
      width: 100% !important;
      background: #29327f !important;
      margin: 0 !important;
      padding: 0 !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1) !important;
    }
    .sticky .horizontal-mainwrapper {
      width: 100% !important;
      max-width: 100% !important;
      padding-left: 12px !important;
      padding-right: 12px !important;
      margin: 0 auto !important;
    }
    .sticky .horizontalMenu {
      display: block !important;
      width: 100% !important;
    }
    @media (min-width: 992px) {
      .sticky .horizontalMenu > .horizontalMenu-list {
        display: flex !important;
        flex-wrap: nowrap !important;
        align-items: center !important;
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        list-style: none !important;
        gap: 2px !important;
      }
      .sticky .horizontalMenu > .horizontalMenu-list > li {
        float: none !important;
        position: relative !important;
        flex: 0 0 auto !important;
      }
      .sticky .horizontalMenu > .horizontalMenu-list > li > a {
        padding: 10px 9px !important;
        white-space: nowrap !important;
        color: #cbd5e1 !important;
        text-decoration: none !important;
        line-height: 1.3 !important;
      }
      .sticky .horizontalMenu > .horizontalMenu-list > li > a:hover,
      .sticky .horizontalMenu > .horizontalMenu-list > li > a.active {
        color: #ffffff !important;
        background: rgba(255, 255, 255, 0.12) !important;
        border-radius: 4px;
      }
      .sticky .horizontalMenu > .horizontalMenu-list > li:hover > ul.sub-menu {
        display: block !important;
        opacity: 1 !important;
        visibility: visible !important;
      }
    }
    .horizontalMenu-list > li > a {
      font-weight: 700 !important;
      font-size: 12.5px !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 4px !important;
    }
    .horizontalMenu-list > li > a > i.menu-icon,
    .horizontalMenu-list > li > a > i.fa,
    .horizontalMenu-list > li > a > i.horizontal-icon {
      font-family: FontAwesome !important;
      font-style: normal !important;
      font-weight: normal !important;
      font-size: 13px !important;
      line-height: 1 !important;
      margin: 0 !important;
      vertical-align: middle !important;
    }
    .horizontalMenu-list .sub-menu {
      text-align: left !important;
      min-width: 220px !important;
      background: #ffffff !important;
      border-radius: 8px !important;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16) !important;
      padding: 6px 0 !important;
    }
    .horizontalMenu-list .sub-menu.sub-menu-right {
      right: 0 !important;
      left: auto !important;
    }
    .horizontalMenu-list .sub-menu li,
    .horizontalMenu-list .sub-menu > li {
      text-align: left !important;
      list-style: none !important;
    }
    .horizontalMenu-list .sub-menu li a,
    .horizontalMenu-list .sub-menu a {
      font-weight: 700 !important;
      font-size: 13px !important;
      color: #334155 !important;
      letter-spacing: 0.1px !important;
      display: block !important;
      width: 100% !important;
      text-align: left !important;
      padding: 7px 14px !important;
      white-space: nowrap !important;
    }
    .horizontalMenu-list .sub-menu li a:hover,
    .horizontalMenu-list .sub-menu a:hover {
      font-weight: 700 !important;
      color: #2563eb !important;
      background: #eff6ff !important;
      text-align: left !important;
    }
    .horizontalMenu-list .sub-menu li a.active,
    .horizontalMenu-list .sub-menu a.active {
      font-weight: 800 !important;
      color: #2563eb !important;
      background: #eff6ff !important;
      text-align: left !important;
    }
  </style>`;
}

module.exports = { ADMIN_PANEL_MENU, ADMIN_PANEL_PAGES, renderAdminMenuList, renderAdminNavigation };
