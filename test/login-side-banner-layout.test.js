'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const vm = require('node:vm');
const createAdminStaticUi = require('../pages/admin-static-ui');

test('Login 3D Split Layout: Full left banner area, centered right 3D card, no scroll, and portal isolation', async () => {
  const adminUiRoot = path.resolve(__dirname, '../ADMIN UI/HTML/zendash/HTML-LTR/Horizontal-Light');
  const adminAssetsRoot = path.resolve(__dirname, '../ADMIN UI/HTML/zendash/assets');

  const mockDb = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          website_name: 'Easy Recharge Solution',
          has_side_image: true,
          login_side_image_enabled: true,
          has_popup: false,
          login_popup_enabled: false,
        }],
      };
    },
  };

  const { serveAdminUi } = createAdminStaticUi({
    fs,
    fsp,
    path,
    adminUiRoot,
    adminAssetsRoot,
    sendJson: () => {},
    db: mockDb,
  });

  let capturedHtml = '';
  let capturedHeaders = {};
  const mockResponse = {
    writeHead(code, headers) {
      assert.equal(code, 200);
      capturedHeaders = headers;
    },
    end(html) {
      capturedHtml = html ? html.toString('utf8') : '';
    },
  };

  const served = await serveAdminUi('/user/login', 'GET', mockResponse);
  assert.equal(served, true, 'Must serve user login page');

  // 1. Security headers
  assert.equal(capturedHeaders['x-content-type-options'], 'nosniff');
  assert.equal(capturedHeaders['x-frame-options'], 'DENY');

  // 2. Left full banner area & right centered 3D card split
  assert.match(capturedHtml, /class="login-split-shell"/i);
  assert.match(capturedHtml, /class="login-left-banner-pane d-none d-md-flex"/i);
  assert.match(capturedHtml, /class="login-right-pane"/i);
  assert.match(capturedHtml, /class="login-card-3d"/i);

  // Left pane appears before right pane in DOM flex row
  const leftIdx = capturedHtml.indexOf('login-left-banner-pane');
  const rightIdx = capturedHtml.indexOf('login-right-pane');
  assert.ok(leftIdx > 0 && rightIdx > leftIdx, 'Left banner pane must precede right login card pane');

  // 3. Prevents page scroll on desktop and uses 100vh split layout
  assert.match(capturedHtml, /html,\s*body\.login-3d-body[\s\S]*overflow:\s*hidden\s*!important/i);
  assert.match(capturedHtml, /\.login-split-shell[\s\S]*height:\s*100vh/i);

  // 4. Loads /api/login-side-image cleanly across left banner frame
  assert.match(capturedHtml, /class="login-side-banner-img"/i);
  assert.match(capturedHtml, /src="\/api\/login-side-image"/i);
  assert.match(capturedHtml, /\.login-side-banner-img[\s\S]*object-fit:\s*cover/i);

  // 5. Reference login card controls & auth-client.js hooks
  assert.match(capturedHtml, /<h2>Login to Your Account<\/h2>/i);
  assert.match(capturedHtml, /id="login-form"/i);
  assert.match(capturedHtml, /id="login-user-id"/i);
  assert.match(capturedHtml, /id="login-password"/i);
  assert.match(capturedHtml, /id="toggle-login-password"/i);
  assert.match(capturedHtml, /id="login-remember-me"/i);
  assert.match(capturedHtml, /Forgot Password\?/i);
  assert.match(capturedHtml, /href="\/forgot-password"/i);
  assert.match(capturedHtml, /Sign Up Now/i);
  assert.match(capturedHtml, /href="\/register"/i);
  assert.match(capturedHtml, /Your Data is 100% Secure/i);
  assert.match(capturedHtml, /src="\/auth-client\.js"/i);

  // Validate inline JS syntax
  for (const m of capturedHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    new vm.Script(m[1]);
  }

  // 6. Verify /admin/login shares exact split layout, omits Sign Up Now, and points forgot password to /admin/forgot-password
  let adminHtml = '';
  const adminRes = {
    writeHead(code) { assert.equal(code, 200); },
    end(html) {
      adminHtml = html ? html.toString('utf8') : '';
    },
  };
  const adminServed = await serveAdminUi('/admin/login', 'GET', adminRes);
  assert.equal(adminServed, true, 'Must serve admin login page');
  assert.match(adminHtml, /<h2>Admin Login<\/h2>/i);
  assert.match(adminHtml, /<title>Admin Login - Easy Recharge Solution<\/title>/i);
  assert.equal(adminHtml.includes('login-exchange-ribbon'), false, 'Exchange ribbon must be removed');
  assert.equal(adminHtml.includes('login-brand-logo'), false, 'Exchange logo must be removed from login card');
  assert.match(adminHtml, /class="login-side-banner-img"/i);
  assert.match(adminHtml, /class="login-left-banner-pane d-none d-md-flex"/i);
  assert.match(adminHtml, /href="\/admin\/forgot-password"/i);
  assert.equal(adminHtml.includes('Sign Up Now'), false, 'Admin login must not show Sign Up Now button');
  assert.equal(adminHtml.includes("Don't have an account"), false, 'Admin login must not show sign up link');
});

test('Login 3D Split Layout: Handles unconfigured banner placeholder, disabled side banner, and escapes popup URLs', async () => {
  const adminUiRoot = path.resolve(__dirname, '../ADMIN UI/HTML/zendash/HTML-LTR/Horizontal-Light');
  const adminAssetsRoot = path.resolve(__dirname, '../ADMIN UI/HTML/zendash/assets');

  // Case A: No uploaded banner yet (future admin upload feature)
  const noImgDb = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          website_name: 'Exchange Pro',
          has_side_image: false,
          login_side_image_enabled: true,
          has_popup: true,
          login_popup_enabled: true,
          login_popup_link: 'javascript:alert(1)',
        }],
      };
    },
  };

  const { serveAdminUi } = createAdminStaticUi({
    fs,
    fsp,
    path,
    adminUiRoot,
    adminAssetsRoot,
    sendJson: () => {},
    db: noImgDb,
  });

  let htmlNoImg = '';
  await serveAdminUi('/user/login', 'GET', {
    writeHead() {},
    end(h) { htmlNoImg = h ? h.toString('utf8') : ''; },
  });

  assert.match(htmlNoImg, /id="loginBannerFallback"/i);
  assert.match(htmlNoImg, /Banner Image Area/i);
  assert.match(htmlNoImg, /id="loginNoticeModal"/i);
  assert.ok(!htmlNoImg.includes('javascript:alert(1)'), 'Unsafe popup javascript: URL must be stripped');

  // Case B: Side image disabled -> centers login card cleanly
  const disabledImgDb = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          website_name: 'Exchange Pro',
          has_side_image: false,
          login_side_image_enabled: false,
          has_popup: false,
          login_popup_enabled: false,
        }],
      };
    },
  };

  const uiDisabled = createAdminStaticUi({
    fs,
    fsp,
    path,
    adminUiRoot,
    adminAssetsRoot,
    sendJson: () => {},
    db: disabledImgDb,
  });

  let htmlDisabled = '';
  await uiDisabled.serveAdminUi('/user/login', 'GET', {
    writeHead() {},
    end(h) { htmlDisabled = h ? h.toString('utf8') : ''; },
  });

  assert.match(htmlDisabled, /class="login-right-pane centered-only"/i);
  assert.equal(htmlDisabled.includes('<section class="login-left-banner-pane'), false);
});
