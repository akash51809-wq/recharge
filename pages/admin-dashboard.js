'use strict';

const {
  fetchAdminDashboardData,
  serializeDashboardJson,
  normalizePeriod,
} = require('../lib/admin-dashboard-data');
const { renderAdminDashboardHtml } = require('../lib/admin-dashboard-ui');

module.exports = function createAdminDashboardPage({
  db,
  formatMinorUnits,
  sendJson,
  httpError,
}) {
  async function sendAdminDashboardPage(admin, response, searchParams = new URLSearchParams()) {
    if (!admin || admin.role !== 'admin') {
      throw typeof httpError === 'function'
        ? httpError('Admin access required.', 403)
        : Object.assign(new Error('Admin access required.'), { statusCode: 403 });
    }

    const params = searchParams instanceof URLSearchParams
      ? searchParams
      : new URLSearchParams(searchParams || '');
    const period = normalizePeriod(params.get('period'));
    const format = String(params.get('format') || '').trim().toLowerCase();

    const data = await fetchAdminDashboardData({
      db,
      formatMinorUnits,
      period,
      admin,
    });

    if (format === 'json' && typeof sendJson === 'function') {
      sendJson(response, 200, serializeDashboardJson(data));
      return;
    }

    const html = renderAdminDashboardHtml(data);

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    });
    response.end(html);
  }

  return { sendAdminDashboardPage };
};
