'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

module.exports = function createAdminPlaceholderPages() {
  async function sendAdminPlaceholderPage(admin, page, response) {
    const currentPath = page.path || '/admin/';
    const title = escapeHtml(page.title || 'Admin Page');
    const section = escapeHtml(page.section || 'Admin Panel');

    const html = renderAdminShellPage({
      title: `${page.title || 'Admin Page'} - Admin Panel`,
      activePath: currentPath,
      adminName: admin?.name || admin?.username || 'Admin',
      bodyHtml: `
        <div class="card-3d" style="padding: 16px;">
          <div class="d-flex justify-content-between align-items-center border-bottom pb-2 mb-3">
            <h5 class="mb-0 font-weight-bold" style="color:#0f2942;">${title}</h5>
            <span class="text-muted small font-weight-bold">${section}</span>
          </div>
          <div class="py-5 text-center text-muted">
            <h5 class="text-dark font-weight-bold mb-1">${title}</h5>
            <p class="mb-0 small">Menu linked successfully. UI and implementation pending.</p>
          </div>
        </div>
      `,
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

  return { sendAdminPlaceholderPage };
};
