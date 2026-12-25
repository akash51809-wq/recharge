'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderUserNavigation } = require('../config/user-panel-menu');
const { addPanelChrome } = require('../lib/panel-chrome');

module.exports = function createUserPlaceholderPages({ db }) {
  async function sendUserPanelPage(user, page, response) {
    const currentPath = page.path || '/dashboard';
    const title = escapeHtml(page.title || 'User Page');
    const section = escapeHtml(page.section || 'API User Panel');

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/css/style.css">
  <link rel="stylesheet" href="/assets/css/dark.css">
  <link rel="stylesheet" href="/assets/css/skins.css">
  <link rel="stylesheet" href="/assets/css/icons.css">
</head>
<body class="app">
  <div class="page">
    <div class="page-main">
      ${renderUserNavigation('single', currentPath)}
      <main class="main-content">
        <div class="container-fluid px-3 pt-3">
          <div class="page-header d-flex justify-content-between align-items-center mb-3">
            <h4 class="page-title mb-0 font-weight-bold">${title}</h4>
            <span class="text-muted small">${section}</span>
          </div>
          <div class="card shadow-sm border-0">
            <div class="card-body py-5 text-center text-muted">
              <h5 class="text-dark font-weight-bold mb-1">${title}</h5>
              <p class="mb-0 small">Menu linked successfully. UI and implementation pending.</p>
            </div>
          </div>
        </div>
      </main>
    </div>
  </div>
</body>
</html>`;

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    });
    response.end(await addPanelChrome(html, { role: 'user', userId: user?.id, db, currentPath }));
  }

  return { sendUserPanelPage };
};
