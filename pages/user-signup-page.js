'use strict';

/**
 * Consumer ("USER") instant WhatsApp OTP Signup / Login page (/signup, /register).
 * Entering 10 mobile digits triggers WhatsApp OTP automatically; entering the 6-digit
 * OTP verifies and redirects directly to /recharge.
 */

const { escapeHtml } = require('../lib/page-utils');

function renderUserSignupPageHtml({ websiteName = 'Easy Recharge Solution' } = {}) {
  const safeSiteName = escapeHtml(websiteName || 'Easy Recharge Solution');

  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Quick Recharge Sign Up - ${safeSiteName}</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root {
      --bg-canvas: radial-gradient(circle at 14% 12%, #f4f9ff 0%, #e4eff9 50%, #dce9f5 100%);
      --card-surface: linear-gradient(155deg, rgba(255, 255, 255, 0.96) 0%, rgba(242, 248, 254, 0.92) 100%);
      --card-shadow:
        0 22px 46px -14px rgba(21, 52, 92, 0.22),
        0 6px 16px -4px rgba(21, 52, 92, 0.08),
        inset 0 2px 2px rgba(255, 255, 255, 1);
      --ink-strong: #0b2545;
      --ink-muted: #5b7087;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body {
      min-height: 100vh;
      margin: 0;
      padding: 20px 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--bg-canvas) fixed;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
      color: var(--ink-strong);
    }
    .signup-card-3d {
      width: 100%;
      max-width: 420px;
      border-radius: 22px;
      padding: 28px 26px 22px;
      background: var(--card-surface);
      border: 1px solid rgba(255, 255, 255, 0.96);
      border-top: 3px solid #0284c7;
      box-shadow: var(--card-shadow);
    }
    .signup-brand {
      text-align: center;
      margin-bottom: 16px;
    }
    .signup-brand img {
      max-height: 46px;
      max-width: 180px;
      object-fit: contain;
      margin-bottom: 6px;
    }
    .signup-brand h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 800;
      color: #0b2545;
    }
    .signup-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-top: 6px;
      padding: 3px 11px;
      border-radius: 999px;
      background: #e0f2fe;
      color: #0369a1;
      font-size: 11px;
      font-weight: 800;
    }
    .signup-sub {
      margin: 10px 0 18px;
      font-size: 13px;
      color: var(--ink-muted);
      text-align: center;
      font-weight: 600;
    }
    .field-lbl {
      display: block;
      font-size: 12px;
      font-weight: 700;
      color: #334e68;
      margin-bottom: 6px;
    }
    .phone-shell {
      display: flex;
      align-items: center;
      background: #ffffff;
      border: 1.5px solid #cbdcf0;
      border-radius: 12px;
      overflow: hidden;
      height: 46px;
      margin-bottom: 12px;
      box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.05);
    }
    .phone-shell:focus-within {
      border-color: #0284c7;
      box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14);
    }
    .phone-prefix {
      padding: 0 12px;
      height: 100%;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: #f0f7ff;
      color: #0369a1;
      font-size: 13px;
      font-weight: 800;
      border-right: 1px solid #d4e3f3;
    }
    .phone-input {
      flex: 1;
      border: none;
      outline: none;
      padding: 0 12px;
      font-size: 15px;
      font-weight: 700;
      color: #0b2545;
      letter-spacing: 0.5px;
      background: transparent;
    }
    .otp-wrap {
      margin-top: 6px;
      margin-bottom: 14px;
    }
    .otp-input {
      width: 100%;
      height: 48px;
      border-radius: 12px;
      border: 1.5px solid #cbdcf0;
      background: #ffffff;
      text-align: center;
      font-size: 20px;
      font-weight: 800;
      letter-spacing: 8px;
      color: #0b2545;
      outline: none;
    }
    .otp-input:focus {
      border-color: #059669;
      box-shadow: 0 0 0 3px rgba(5, 150, 105, 0.15);
    }
    .btn-primary-3d {
      width: 100%;
      height: 44px;
      border: none;
      border-radius: 999px;
      background: linear-gradient(145deg, #2563eb 0%, #0284c7 100%);
      color: #ffffff;
      font-size: 14px;
      font-weight: 800;
      cursor: pointer;
      box-shadow: 0 10px 20px -8px rgba(37, 99, 235, 0.45);
    }
    .btn-primary-3d:disabled { opacity: 0.65; cursor: not-allowed; }
    .resend-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: 10px;
      font-size: 12px;
      font-weight: 700;
      color: var(--ink-muted);
    }
    .link-btn {
      background: none;
      border: none;
      padding: 0;
      color: #0284c7;
      font-weight: 800;
      cursor: pointer;
      text-decoration: underline;
    }
    .link-btn:disabled { color: #94a3b8; cursor: not-allowed; text-decoration: none; }
    .status-box {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 10px;
      font-size: 12.5px;
      font-weight: 700;
      display: none;
    }
    .status-box.ok { display: block; background: #ecfdf5; border: 1px solid #86efac; color: #065f46; }
    .status-box.err { display: block; background: #fff1f2; border: 1px solid #fda4af; color: #be123c; }
    .status-box.info { display: block; background: #eff6ff; border: 1px solid #93c5fd; color: #1d4ed8; }
    .signup-footer {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid #dbe7f4;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 700;
    }
    .signup-footer a { color: #0284c7; text-decoration: none; }
    .signup-footer a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main class="signup-card-3d">
    <div class="signup-brand">
      <img src="/api/logo" alt="${safeSiteName}" onerror="this.style.display='none';">
      <h1>${safeSiteName}</h1>
      <span class="signup-pill"><i class="fa fa-whatsapp"></i> WhatsApp Instant Signup (USER)</span>
    </div>
    <p class="signup-sub">Enter your 10-digit mobile number. OTP is sent automatically on WhatsApp.</p>

    <form id="quickUserSignupForm" autocomplete="off">
      <label class="field-lbl" for="qsMobile">Mobile Number (WhatsApp)</label>
      <div class="phone-shell">
        <span class="phone-prefix"><i class="fa fa-whatsapp text-success"></i> +91</span>
        <input id="qsMobile" type="tel" inputmode="numeric" maxlength="10" class="phone-input" placeholder="Enter 10-digit mobile" required autofocus>
      </div>

      <label class="field-lbl" for="qsReferralCode">Referral Code <span style="font-weight:500;color:#64748b;">(Optional)</span></label>
      <div class="phone-shell" style="height:40px;">
        <span class="phone-prefix" style="font-size:12px;"><i class="fa fa-gift text-primary"></i></span>
        <input id="qsReferralCode" type="text" maxlength="24" class="phone-input" style="font-size:13.5px;letter-spacing:0.06em;text-transform:uppercase;" placeholder="Enter referral code if any">
      </div>

      <div id="qsOtpSection" class="otp-wrap" hidden>
        <label class="field-lbl" for="qsOtp">Enter 6-Digit WhatsApp OTP</label>
        <input id="qsOtp" type="tel" inputmode="numeric" maxlength="6" class="otp-input" placeholder="------">
        <div class="resend-row">
          <span id="qsOtpHint">OTP sent on WhatsApp</span>
          <button type="button" id="qsResendBtn" class="link-btn" disabled>Resend OTP</button>
        </div>
      </div>

      <button type="submit" id="qsSubmitBtn" class="btn-primary-3d">
        <i class="fa fa-paper-plane"></i> Send WhatsApp OTP
      </button>

      <div id="qsStatus" class="status-box" role="status" aria-live="polite"></div>
    </form>

    <div class="signup-footer">
      <a href="/"><i class="fa fa-home"></i> Back to Home</a>
      <a href="/user/login"><i class="fa fa-sign-in"></i> API User Login</a>
    </div>
  </main>

  <script>
    (function () {
      var mobileEl = document.getElementById('qsMobile');
      var refCodeEl = document.getElementById('qsReferralCode');
      var otpSection = document.getElementById('qsOtpSection');
      try {
        var qsUrlParams = new URLSearchParams(window.location.search || '');
        var urlRef = String(qsUrlParams.get('ref') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (urlRef) {
          try { localStorage.setItem('er_ref_code', urlRef); } catch (_) {}
        } else {
          try { urlRef = String(localStorage.getItem('er_ref_code') || '').trim().toUpperCase(); } catch (_) {}
        }
        if (refCodeEl && urlRef) refCodeEl.value = urlRef;
      } catch (_) {}
      var otpEl = document.getElementById('qsOtp');
      var submitBtn = document.getElementById('qsSubmitBtn');
      var resendBtn = document.getElementById('qsResendBtn');
      var hintEl = document.getElementById('qsOtpHint');
      var statusEl = document.getElementById('qsStatus');
      var formEl = document.getElementById('quickUserSignupForm');

      var otpSentForMobile = '';
      var isSending = false;
      var isVerifying = false;
      var cooldownTimer = null;

      function setStatus(type, msg) {
        if (!statusEl) return;
        statusEl.className = 'status-box ' + type;
        statusEl.textContent = msg;
      }

      function startCooldown(seconds) {
        if (cooldownTimer) clearInterval(cooldownTimer);
        var left = seconds || 30;
        resendBtn.disabled = true;
        resendBtn.textContent = 'Resend in ' + left + 's';
        cooldownTimer = setInterval(function () {
          left -= 1;
          if (left <= 0) {
            clearInterval(cooldownTimer);
            cooldownTimer = null;
            resendBtn.disabled = false;
            resendBtn.textContent = 'Resend OTP';
          } else {
            resendBtn.textContent = 'Resend in ' + left + 's';
          }
        }, 1000);
      }

      async function triggerSendOtp(force) {
        var digits = String(mobileEl.value || '').replace(/\\D/g, '').slice(0, 10);
        mobileEl.value = digits;
        if (!/^[6-9]\\d{9}$/.test(digits)) {
          if (force) setStatus('err', 'Please enter a valid 10-digit mobile number.');
          return;
        }
        if (isSending) return;
        if (!force && otpSentForMobile === digits) return;

        isSending = true;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Sending WhatsApp OTP...';
        setStatus('info', 'Sending OTP on WhatsApp to +91 ' + digits + '...');

        try {
          var res = await fetch('/api/auth/user-otp/send', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mobile: digits }),
          });
          var data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not send WhatsApp OTP.');

          otpSentForMobile = digits;
          otpSection.hidden = false;
          hintEl.textContent = 'Sent on WhatsApp to +91 ' + digits;
          submitBtn.innerHTML = '<i class="fa fa-check-circle"></i> Verify OTP &amp; Open Recharge';
          setStatus('ok', data.message || 'OTP sent on WhatsApp.');
          startCooldown(data.cooldownSeconds || 30);
          otpEl.focus();
        } catch (err) {
          setStatus('err', err.message || 'Failed to send OTP.');
          submitBtn.innerHTML = '<i class="fa fa-paper-plane"></i> Send WhatsApp OTP';
        } finally {
          isSending = false;
          submitBtn.disabled = false;
        }
      }

      async function triggerVerifyOtp() {
        var digits = String(mobileEl.value || '').replace(/\\D/g, '').slice(0, 10);
        var otp = String(otpEl.value || '').replace(/\\D/g, '').slice(0, 6);
        otpEl.value = otp;

        if (!/^[6-9]\\d{9}$/.test(digits)) {
          setStatus('err', 'Please enter a valid 10-digit mobile number.');
          mobileEl.focus();
          return;
        }
        if (!/^\\d{6}$/.test(otp)) {
          setStatus('err', 'Please enter the 6-digit WhatsApp OTP.');
          otpEl.focus();
          return;
        }
        if (isVerifying) return;

        isVerifying = true;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Verifying OTP...';

        try {
          var res = await fetch('/api/auth/user-otp/verify', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              mobile: digits,
              otp: otp,
              portal: 'web',
              referralCode: refCodeEl ? String(refCodeEl.value || '').trim().toUpperCase() : '',
            }),
          });
          var data = await res.json();
          if (!res.ok) throw new Error(data.error || 'OTP verification failed.');

          setStatus('ok', data.message || 'Verified! Opening Recharge...');
          window.location.assign(data.redirect || '/recharge');
        } catch (err) {
          setStatus('err', err.message || 'Invalid OTP.');
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa fa-check-circle"></i> Verify OTP &amp; Open Recharge';
          isVerifying = false;
        }
      }

      mobileEl.addEventListener('input', function () {
        var digits = String(mobileEl.value || '').replace(/\\D/g, '').slice(0, 10);
        mobileEl.value = digits;
        if (digits.length === 10 && /^[6-9]\\d{9}$/.test(digits)) {
          triggerSendOtp(false);
        }
      });

      otpEl.addEventListener('input', function () {
        var otp = String(otpEl.value || '').replace(/\\D/g, '').slice(0, 6);
        otpEl.value = otp;
        if (otp.length === 6 && otpSentForMobile) {
          triggerVerifyOtp();
        }
      });

      resendBtn.addEventListener('click', function () {
        triggerSendOtp(true);
      });

      formEl.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (otpSection.hidden || !otpSentForMobile) {
          triggerSendOtp(true);
        } else {
          triggerVerifyOtp();
        }
      });
    })();
  </script>
</body>
</html>`;
}

module.exports = { renderUserSignupPageHtml };
