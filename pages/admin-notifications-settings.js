'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const DEFAULT_PORTAL_NOTIFICATION_EVENTS = [
  {
    event_key: 'new_user_creation',
    title: 'New User Create',
    description: 'Sent automatically when Admin creates a new user account.',
    category: 'User Management',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Welcome {{name}}! Your {{app_name}} account is ready. User ID: {{username}}, Password: {{password}}. Login: {{login_url}}',
    email_subject: 'Welcome to {{app_name}} - Your Account Details',
    email_template: 'Dear {{name}},\n\nYour account ({{firm_name}}) has been created on {{app_name}}.\n\nLogin ID: {{username}}\nMobile: {{mobile}}\nEmail: {{email}}\nPassword: {{password}}\nUser Type: {{user_type}}\nLogin URL: {{login_url}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Welcome to {{app_name}}, *{{name}}*!\n\nYour account for *{{firm_name}}* is now active.\n• Login ID: {{username}}\n• Password: {{password}}\n• User Type: {{user_type}}\n• Portal: {{login_url}}',
    mobile_title: 'Welcome to {{app_name}}',
    mobile_template: 'Hello {{name}}, your account ({{username}}) has been created successfully on {{app_name}}.',
    allowed_keywords: ['name', 'firm_name', 'username', 'mobile', 'email', 'password', 'user_type', 'login_url', 'app_name'],
    sort_order: 1,
  },
  {
    event_key: 'login_otp',
    title: 'Login OTP',
    description: 'OTP sent when Login OTP security verification is enabled.',
    category: 'Authentication',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: false,
    sms_template: 'Your {{app_name}} Login OTP is {{otp}}. Valid for {{expiry_minutes}} minutes. Do not share with anyone.',
    email_subject: 'Your Verification Code - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour Login OTP is: {{otp}}\nValid for {{expiry_minutes}} minutes.\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Security Notice: Your {{app_name}} Login OTP is *{{otp}}*. Valid for {{expiry_minutes}} minutes. Do not share with anyone.',
    mobile_title: 'Login OTP Verification',
    mobile_template: 'Your {{app_name}} Login OTP is {{otp}}. Valid for {{expiry_minutes}} minutes.',
    allowed_keywords: ['name', 'username', 'otp', 'expiry_minutes', 'app_name'],
    sort_order: 2,
  },
  {
    event_key: 'admin_password_reset',
    title: 'New Password Created by Admin',
    description: 'Sent when Admin sets or resets a user password from Users List.',
    category: 'Authentication',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Dear {{name}}, Admin updated your {{app_name}} password for User ID {{username}}. New Password: {{password}}.',
    email_subject: 'Password Updated by Admin - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour account password on {{app_name}} has been updated by Administrator.\n\nUser ID: {{username}}\nNew Password: {{password}}\nDate & Time: {{date_time}}\nLogin URL: {{login_url}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Dear *{{name}}*, your password on {{app_name}} has been updated by Admin.\n• User ID: {{username}}\n• New Password: {{password}}\n• Time: {{date_time}}',
    mobile_title: 'Password Updated by Admin',
    mobile_template: 'Admin updated your password for {{username}} on {{app_name}} at {{date_time}}.',
    allowed_keywords: ['name', 'username', 'password', 'date_time', 'login_url', 'app_name'],
    sort_order: 3,
  },
  {
    event_key: 'forgot_password',
    title: 'Forgot Password Via Website',
    description: 'OTP sent when user requests password reset on Forgot Password page.',
    category: 'Authentication',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: false,
    sms_template: 'Your {{app_name}} Password Reset OTP is {{reset_otp}}. Valid for {{expiry_minutes}} minutes.',
    email_subject: 'Password Reset OTP - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour Password Reset OTP is: {{reset_otp}}\nValid for {{expiry_minutes}} minutes.\nReset Link: {{reset_url}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Dear *{{name}}*, your {{app_name}} Password Reset OTP is *{{reset_otp}}*. Valid for {{expiry_minutes}} minutes.',
    mobile_title: 'Password Reset OTP',
    mobile_template: 'Your {{app_name}} Password Reset OTP is {{reset_otp}}.',
    allowed_keywords: ['name', 'reset_otp', 'reset_url', 'expiry_minutes', 'app_name'],
    sort_order: 4,
  },
  {
    event_key: 'change_password',
    title: 'Change Password',
    description: 'Confirmation sent when a user changes their account password.',
    category: 'Authentication',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Alert: Your {{app_name}} password for {{username}} was changed on {{date_time}}. Contact admin if not you.',
    email_subject: 'Password Changed Successfully - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour password for User ID {{username}} on {{app_name}} was changed on {{date_time}}.\n\nIf you did not perform this change, contact Admin immediately.\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Security Alert: Your {{app_name}} password for *{{username}}* was changed on {{date_time}}.',
    mobile_title: 'Password Changed',
    mobile_template: 'Your {{app_name}} password for {{username}} was changed on {{date_time}}.',
    allowed_keywords: ['name', 'username', 'date_time', 'app_name'],
    sort_order: 5,
  },
  {
    event_key: 'payment_request_added',
    title: 'Payment Request Added',
    description: 'Sent when a user submits a new wallet fund/payment request.',
    category: 'Payments',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Dear {{name}}, your payment request of Rs {{amount}} (UTR: {{utr}}) is submitted on {{app_name}}.',
    email_subject: 'Payment Request Submitted - Rs {{amount}} ({{app_name}})',
    email_template: 'Dear {{name}},\n\nWe received your payment request.\n\nAmount: Rs {{amount}}\nBank: {{bank_name}}\nUTR/Ref: {{utr}}\nRequest ID: {{request_id}}\nTime: {{date_time}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Payment Request Received on {{app_name}}!\n• Name: {{name}}\n• Amount: Rs {{amount}}\n• Bank: {{bank_name}}\n• UTR: {{utr}}\n• Time: {{date_time}}',
    mobile_title: 'Payment Request Submitted',
    mobile_template: 'Your payment request of Rs {{amount}} (UTR: {{utr}}) has been submitted.',
    allowed_keywords: ['name', 'username', 'amount', 'utr', 'bank_name', 'request_id', 'date_time', 'app_name'],
    sort_order: 6,
  },
  {
    event_key: 'payment_request_accepted',
    title: 'Payment Request Accept',
    description: 'Sent when Admin approves a payment request and credits wallet.',
    category: 'Payments',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Approved! Rs {{amount}} credited to your {{app_name}} wallet (UTR: {{utr}}). Bal: Rs {{current_balance}}.',
    email_subject: 'Payment Request Approved - Rs {{amount}} Credited ({{app_name}})',
    email_template: 'Dear {{name}},\n\nYour payment request of Rs {{amount}} (UTR: {{utr}}) has been APPROVED.\n\nUpdated Balance: Rs {{current_balance}}\nRemark: {{remark}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Payment Approved on {{app_name}}!\n• Amount Credited: Rs {{amount}}\n• UTR: {{utr}}\n• Wallet Balance: Rs {{current_balance}}\n• Remark: {{remark}}',
    mobile_title: 'Payment Request Approved',
    mobile_template: 'Rs {{amount}} (UTR: {{utr}}) approved & credited! Balance: Rs {{current_balance}}.',
    allowed_keywords: ['name', 'username', 'amount', 'utr', 'current_balance', 'remark', 'date_time', 'app_name'],
    sort_order: 7,
  },
  {
    event_key: 'payment_request_rejected',
    title: 'Payment Request Reject',
    description: 'Sent when Admin rejects a pending payment request.',
    category: 'Payments',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Rejected: Your {{app_name}} payment request of Rs {{amount}} (UTR: {{utr}}) was rejected. Note: {{remark}}',
    email_subject: 'Payment Request Rejected - Rs {{amount}} ({{app_name}})',
    email_template: 'Dear {{name}},\n\nYour payment request of Rs {{amount}} (UTR: {{utr}}) has been REJECTED.\n\nReason: {{remark}}\nCurrent Balance: Rs {{current_balance}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Payment Request Rejected on {{app_name}}.\n• Amount: Rs {{amount}}\n• UTR: {{utr}}\n• Reason: {{remark}}',
    mobile_title: 'Payment Request Rejected',
    mobile_template: 'Your payment request of Rs {{amount}} (UTR: {{utr}}) was rejected: {{remark}}',
    allowed_keywords: ['name', 'username', 'amount', 'utr', 'current_balance', 'remark', 'date_time', 'app_name'],
    sort_order: 8,
  },
  {
    event_key: 'credit_note',
    title: 'Credit Note',
    description: 'Sent when Admin manually credits wallet via Credit/Debit Note.',
    category: 'Accounts',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Credit Note: Rs {{amount}} credited to your {{app_name}} wallet. Bal: Rs {{current_balance}}. Note: {{remark}}',
    email_subject: 'Credit Note - Rs {{amount}} Credited ({{app_name}})',
    email_template: 'Dear {{name}},\n\nA Credit Note of Rs {{amount}} has been credited to your {{app_name}} wallet.\n\nUpdated Balance: Rs {{current_balance}}\nRemark: {{remark}}\nTime: {{date_time}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Credit Note on {{app_name}}!\n• Credited: Rs {{amount}}\n• New Balance: Rs {{current_balance}}\n• Remark: {{remark}}\n• Time: {{date_time}}',
    mobile_title: 'Wallet Credited (Credit Note)',
    mobile_template: 'Rs {{amount}} credited to your wallet. Balance: Rs {{current_balance}}. ({{remark}})',
    allowed_keywords: ['name', 'username', 'amount', 'current_balance', 'remark', 'date_time', 'app_name'],
    sort_order: 9,
  },
  {
    event_key: 'debit_note',
    title: 'Debit Note',
    description: 'Sent when Admin manually debits wallet via Credit/Debit Note.',
    category: 'Accounts',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Debit Note: Rs {{amount}} debited from your {{app_name}} wallet. Bal: Rs {{current_balance}}. Note: {{remark}}',
    email_subject: 'Debit Note - Rs {{amount}} Debited ({{app_name}})',
    email_template: 'Dear {{name}},\n\nA Debit Note of Rs {{amount}} has been debited from your {{app_name}} wallet.\n\nUpdated Balance: Rs {{current_balance}}\nRemark: {{remark}}\nTime: {{date_time}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Debit Note on {{app_name}}!\n• Debited: Rs {{amount}}\n• New Balance: Rs {{current_balance}}\n• Remark: {{remark}}\n• Time: {{date_time}}',
    mobile_title: 'Wallet Debited (Debit Note)',
    mobile_template: 'Rs {{amount}} debited from your wallet. Balance: Rs {{current_balance}}. ({{remark}})',
    allowed_keywords: ['name', 'username', 'amount', 'current_balance', 'remark', 'date_time', 'app_name'],
    sort_order: 10,
  },
  {
    event_key: 'complain_solved',
    title: 'Complain Solved',
    description: 'Sent when Admin resolves/accepts/rejects a recharge complaint.',
    category: 'Support',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Complain {{status}} for {{number}} (Rs {{amount}}, Ref: {{ref_id}}). Note: {{remark}} - {{app_name}}',
    email_subject: 'Complaint Update ({{status}}) - {{number}} ({{app_name}})',
    email_template: 'Dear {{name}},\n\nYour complaint for recharge {{number}} (Rs {{amount}}, Ref ID: {{ref_id}}) has been resolved.\n\nStatus: {{status}}\nAdmin Remark: {{remark}}\nWallet Balance: Rs {{current_balance}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Complaint Resolved on {{app_name}}!\n• Number: {{number}}\n• Amount: Rs {{amount}}\n• Ref ID: {{ref_id}}\n• Status: {{status}}\n• Remark: {{remark}}',
    mobile_title: 'Complaint {{status}}',
    mobile_template: 'Your complaint for {{number}} (Rs {{amount}}) is {{status}}. Remark: {{remark}}',
    allowed_keywords: ['name', 'username', 'number', 'amount', 'ref_id', 'status', 'remark', 'current_balance', 'date_time', 'app_name'],
    sort_order: 11,
  },
  {
    event_key: 'low_balance_notification',
    title: 'Low Balance Notification',
    description: 'Sent when wallet balance hits user or admin low-balance threshold.',
    category: 'Wallet & Alerts',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Low Balance: {{app_name}} balance is Rs {{current_balance}} (limit Rs {{threshold_amount}}). Top up: {{topup_url}}',
    email_subject: 'Low Balance Warning - {{app_name}} Account {{username}}',
    email_template: 'Dear {{name}},\n\nYour wallet balance has reached Rs {{current_balance}}, which is at or below your alert limit of Rs {{threshold_amount}}.\n\nPlease top up at: {{topup_url}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Low Balance Alert ({{app_name}}): Dear *{{name}}*, your wallet balance is *Rs {{current_balance}}* (limit Rs {{threshold_amount}}). Top up: {{topup_url}}',
    mobile_title: 'Low Wallet Balance Alert',
    mobile_template: 'Your balance is Rs {{current_balance}} (below Rs {{threshold_amount}}). Please add funds.',
    allowed_keywords: ['name', 'username', 'current_balance', 'threshold_amount', 'topup_url', 'app_name'],
    sort_order: 12,
  },
  {
    event_key: 'daily_morning_message',
    title: 'Daily Morning Message',
    description: 'Automated daily morning greeting & wallet summary sent to active users.',
    category: 'Daily Broadcast',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: false,
    whatsapp_enabled: false,
    mobile_enabled: false,
    sms_template: 'Good Morning {{name}}! Your {{app_name}} wallet balance on {{date}} is Rs {{wallet_balance}}. Happy Business!',
    email_subject: 'Good Morning from {{app_name}} - {{date}}',
    email_template: 'Good Morning {{name}} ({{firm_name}}),\n\nWishing you a great business day ahead on {{date}}!\n\nUser ID: {{username}}\nCurrent Wallet Balance: Rs {{wallet_balance}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Good Morning *{{name}}* ({{firm_name}})!\nDate: {{date}}\nYour current {{app_name}} wallet balance is *Rs {{wallet_balance}}*. Have a great business day!',
    mobile_title: 'Good Morning - {{app_name}}',
    mobile_template: 'Good Morning {{name}}! Wallet balance on {{date}}: Rs {{wallet_balance}}.',
    allowed_keywords: ['name', 'firm_name', 'username', 'wallet_balance', 'date', 'app_name'],
    sort_order: 13,
  },
  {
    event_key: 'kyc_verified',
    title: 'KYC Verified',
    description: 'Sent when Admin approves/verifies a user KYC submission.',
    category: 'KYC',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Congratulations {{name}}! Your {{app_name}} KYC has been verified & approved.',
    email_subject: 'KYC Verified Successfully - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour KYC verification for account {{username}} on {{app_name}} has been APPROVED on {{date_time}}.\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'KYC Verified on {{app_name}}!\nDear *{{name}}*, your KYC for {{username}} is now *APPROVED* ({{date_time}}).',
    mobile_title: 'KYC Verified & Approved',
    mobile_template: 'Congratulations {{name}}! Your KYC verification is approved.',
    allowed_keywords: ['name', 'username', 'date_time', 'app_name'],
    sort_order: 14,
  },
  {
    event_key: 'kyc_rejected',
    title: 'KYC Rejected',
    description: 'Sent when Admin rejects a user KYC application with reason.',
    category: 'KYC',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'KYC Rejected for {{username}} on {{app_name}}. Reason: {{reason}}. Please re-submit.',
    email_subject: 'KYC Application Rejected - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour KYC application for {{username}} on {{app_name}} was rejected.\n\nReason: {{reason}}\nPlease re-submit corrected documents.\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'KYC Rejected on {{app_name}}.\nDear *{{name}}*, your KYC was rejected.\n• Reason: {{reason}}\nPlease re-submit correct documents.',
    mobile_title: 'KYC Application Rejected',
    mobile_template: 'Your KYC was rejected. Reason: {{reason}}. Please re-submit.',
    allowed_keywords: ['name', 'username', 'reason', 'date_time', 'app_name'],
    sort_order: 15,
  },
  {
    event_key: 'login_notification',
    title: 'Login Notification',
    description: 'Security alert sent when a user logs into the portal.',
    category: 'Authentication',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: false,
    sms_template: 'Login Alert: {{username}} logged into {{app_name}} from IP {{ip_address}} at {{date_time}}.',
    email_subject: 'New Login Alert - {{app_name}}',
    email_template: 'Dear {{name}},\n\nA new login was detected on your {{app_name}} account ({{username}}).\n\nIP Address: {{ip_address}}\nDevice: {{device}}\nTime: {{date_time}}\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Login Alert ({{app_name}}): Account *{{username}}* logged in from IP {{ip_address}} ({{device}}) at {{date_time}}.',
    mobile_title: 'New Account Login',
    mobile_template: 'Login detected from IP {{ip_address}} ({{device}}) at {{date_time}}.',
    allowed_keywords: ['name', 'username', 'ip_address', 'device', 'date_time', 'app_name'],
    sort_order: 16,
  },
  {
    event_key: 'margin_change_notification',
    title: 'Margin Change Notification',
    description: 'Sent when Admin updates operator margin rates for a user.',
    category: 'User Management',
    recipient_type: 'user',
    sms_enabled: false,
    email_enabled: true,
    whatsapp_enabled: true,
    mobile_enabled: true,
    sms_template: 'Margin Updated: Admin updated {{updated_count}} operator margin(s) on {{app_name}}. View in My Margin.',
    email_subject: 'Operator Margin Updated - {{app_name}}',
    email_template: 'Dear {{name}},\n\nYour operator margin slabs on {{app_name}} have been updated by Administrator on {{date_time}}.\n\nUpdated Operators: {{updated_count}}\nSummary: {{margin_summary}}\n\nYou can view your latest rates in the My Margin section.\n\nRegards,\n{{app_name}}',
    whatsapp_template: 'Margin Update on {{app_name}}!\nDear *{{name}}*, Admin updated *{{updated_count}}* operator margin(s) at {{date_time}}.\n{{margin_summary}}',
    mobile_title: 'Operator Margins Updated',
    mobile_template: 'Admin updated {{updated_count}} operator margin(s) on {{app_name}}.',
    allowed_keywords: ['name', 'username', 'updated_count', 'margin_summary', 'date_time', 'app_name'],
    sort_order: 17,
  },
];

/**
 * Admin Notification Settings Page (`/admin/settings/notifications`).
 * Compact Frosted Ice-Blue 3D table with creative small ON/OFF switches for
 * SMS, Email, WhatsApp, and Mobile Notification, plus multi-channel template editor with keywords.
 */
module.exports = function createAdminNotificationsSettingsPage({
  db,
  sendJson,
  httpError,
}) {
  async function ensureNotificationEventsTable() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_notification_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        event_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'general',
        recipient_type TEXT NOT NULL DEFAULT 'user' CHECK (recipient_type IN ('user', 'admin')),
        sms_enabled BOOLEAN NOT NULL DEFAULT false,
        email_enabled BOOLEAN NOT NULL DEFAULT true,
        whatsapp_enabled BOOLEAN NOT NULL DEFAULT true,
        mobile_enabled BOOLEAN NOT NULL DEFAULT false,
        sms_template TEXT NOT NULL DEFAULT '',
        email_subject TEXT NOT NULL DEFAULT '',
        email_template TEXT NOT NULL DEFAULT '',
        whatsapp_template TEXT NOT NULL DEFAULT '',
        mobile_title TEXT NOT NULL DEFAULT '',
        mobile_template TEXT NOT NULL DEFAULT '',
        allowed_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
        sort_order INT NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true,
        last_daily_sent_date TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE admin_notification_events ADD COLUMN IF NOT EXISTS last_daily_sent_date TEXT DEFAULT '';
      CREATE INDEX IF NOT EXISTS idx_admin_notif_events_sort ON admin_notification_events(sort_order ASC, title ASC);
    `);

    for (const ev of DEFAULT_PORTAL_NOTIFICATION_EVENTS) {
      await db.query(
        `INSERT INTO admin_notification_events (
           event_key, title, description, category, recipient_type,
           sms_enabled, email_enabled, whatsapp_enabled, mobile_enabled,
           sms_template, email_subject, email_template, whatsapp_template,
           mobile_title, mobile_template, allowed_keywords, sort_order, is_active
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12, $13,
           $14, $15, $16::jsonb, $17, true
         )
         ON CONFLICT (event_key) DO UPDATE SET
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          category = EXCLUDED.category,
          allowed_keywords = EXCLUDED.allowed_keywords,
          sort_order = EXCLUDED.sort_order`,
        [
          ev.event_key,
          ev.title,
          ev.description,
          ev.category,
          ev.recipient_type,
          ev.sms_enabled,
          ev.email_enabled,
          ev.whatsapp_enabled,
          ev.mobile_enabled,
          ev.sms_template,
          ev.email_subject,
          ev.email_template,
          ev.whatsapp_template,
          ev.mobile_title,
          ev.mobile_template,
          JSON.stringify(ev.allowed_keywords || []),
          ev.sort_order,
        ],
      ).catch(() => {});
    }
  }

  async function listNotificationEvents() {
    await ensureNotificationEventsTable();
    const res = await db.query(
      `SELECT id, event_key, title, description, category, recipient_type,
              sms_enabled, email_enabled, whatsapp_enabled, mobile_enabled,
              sms_template, email_subject, email_template, whatsapp_template,
              mobile_title, mobile_template, allowed_keywords, sort_order, updated_at
       FROM admin_notification_events
       WHERE is_active = true
       ORDER BY sort_order ASC, title ASC`,
    );
    return res.rows || [];
  }

  async function sendAdminNotificationsSettingsPage(admin, response) {
    const events = await listNotificationEvents();

    const renderMiniSwitch = (eventKey, channel, checked, iconClass, shortLabel) => `
      <label class="ns-pill-switch ${checked ? 'is-on' : 'is-off'}" data-ev="${escapeHtml(eventKey)}" data-ch="${escapeHtml(channel)}" title="Toggle ${escapeHtml(shortLabel)}">
        <input type="checkbox" class="ns-toggle-chk" data-ev="${escapeHtml(eventKey)}" data-ch="${escapeHtml(channel)}" ${checked ? 'checked' : ''}>
        <span class="ns-pill-dot"></span>
        <span class="ns-pill-txt"><i class="${escapeHtml(iconClass)} mr-1"></i>${checked ? 'ON' : 'OFF'}</span>
      </label>`;

    const rowsHtml = events.length
      ? events.map((ev, idx) => `
          <tr data-event-row="${escapeHtml(ev.event_key)}">
            <td class="text-center font-weight-bold text-muted" style="width:58px;">${idx + 1}</td>
            <td>
              <div class="ns-ev-title">${escapeHtml(ev.title)}</div>
              <div class="ns-ev-desc">${escapeHtml(ev.description || ev.category || '')}</div>
            </td>
            <td class="text-center">${renderMiniSwitch(ev.event_key, 'sms', Boolean(ev.sms_enabled), 'fa fa-commenting', 'SMS')}</td>
            <td class="text-center">${renderMiniSwitch(ev.event_key, 'email', Boolean(ev.email_enabled), 'fa fa-envelope', 'Email')}</td>
            <td class="text-center">${renderMiniSwitch(ev.event_key, 'whatsapp', Boolean(ev.whatsapp_enabled), 'fa fa-whatsapp', 'WhatsApp')}</td>
            <td class="text-center">${renderMiniSwitch(ev.event_key, 'mobile', Boolean(ev.mobile_enabled), 'fa fa-mobile', 'Mobile Notification')}</td>
            <td class="text-center" style="width:96px;">
              <button type="button" class="ns-btn-edit" data-edit-event="${escapeHtml(ev.event_key)}">
                <i class="fa fa-pencil"></i> Edit
              </button>
            </td>
          </tr>`).join('')
      : '<tr><td colspan="7" class="text-center py-4 text-muted font-weight-bold">No notification triggers configured.</td></tr>';

    const eventsJsonSafe = JSON.stringify(events).replace(/</g, '\\u003c');

    const extraCss = `
      .ns-wrap { width: 100%; padding: 0; }
      .ns-alert {
        display: none; padding: 7px 12px; border-radius: 9px;
        font-size: 12px; font-weight: 800; margin-bottom: 9px;
      }
      .ns-alert.show { display: flex; align-items: center; justify-content: space-between; }
      .ns-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
      .ns-alert.err { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; }

      .ns-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
      }
      .ns-card-head {
        padding: 8px 14px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; font-size: 12.5px; font-weight: 800;
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
      }

      .ns-table { width: 100%; margin: 0; border-collapse: collapse; }
      .ns-table thead th {
        background: #eaf2fb; color: #365270; font-size: 10.5px; font-weight: 800;
        text-transform: uppercase; letter-spacing: 0.35px; padding: 9px 10px;
        border-bottom: 1.5px solid #d5e4f3; white-space: nowrap;
      }
      .ns-table tbody td {
        padding: 9px 10px; border-bottom: 1px solid #e6eff8; vertical-align: middle;
      }
      .ns-table tbody tr:hover { background: rgba(240, 248, 255, 0.85); }
      .ns-table tbody tr:last-child td { border-bottom: none; }

      .ns-ev-title { font-size: 13px; font-weight: 800; color: #0f2942; }
      .ns-ev-desc { font-size: 11px; font-weight: 600; color: #5b7896; margin-top: 1px; }

      /* Creative compact ON/OFF pill switches */
      .ns-pill-switch {
        position: relative; display: inline-flex; align-items: center; gap: 5px;
        min-width: 62px; height: 24px; padding: 2px 8px 2px 5px;
        border-radius: 99px; cursor: pointer; margin: 0; user-select: none;
        font-size: 10px; font-weight: 800; letter-spacing: 0.3px;
        border: 1px solid transparent; transition: all 0.18s ease;
        box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.08), 0 2px 6px -3px rgba(15, 23, 42, 0.25);
      }
      .ns-pill-switch input { position: absolute; opacity: 0; width: 0; height: 0; }
      .ns-pill-dot {
        width: 15px; height: 15px; border-radius: 50%; flex-shrink: 0;
        background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.18s ease;
      }
      .ns-pill-switch.is-off {
        background: linear-gradient(145deg, #e2e8f0, #cbd5e1);
        color: #475569; border-color: #cbd5e1;
      }
      .ns-pill-switch.is-on {
        background: linear-gradient(135deg, #10b981, #059669);
        color: #fff; border-color: #059669;
        flex-direction: row-reverse; padding: 2px 5px 2px 8px;
      }
      .ns-pill-txt { display: inline-flex; align-items: center; line-height: 1; }

      .ns-btn-edit {
        border: none; border-radius: 8px; padding: 5px 12px;
        background: linear-gradient(135deg, #38bdf8, #0284c7);
        color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;
        box-shadow: 0 4px 10px -4px rgba(2, 132, 199, 0.55);
        display: inline-flex; align-items: center; gap: 5px;
      }
      .ns-btn-edit:hover { transform: translateY(-1px); }

      /* Edit Modal */
      .ns-modal {
        position: fixed; inset: 0; z-index: 1080; display: none;
        align-items: center; justify-content: center; padding: 16px;
        background: rgba(15, 41, 66, 0.48); backdrop-filter: blur(3px);
      }
      .ns-modal.open { display: flex; }
      .ns-modal-card {
        width: min(760px, 100%); max-height: 92vh; display: flex; flex-direction: column;
        background: #ffffff; border-radius: 14px; border-top: 3px solid #0284c7;
        box-shadow: 0 24px 60px rgba(15, 41, 66, 0.28); overflow: hidden;
      }
      .ns-modal-head {
        padding: 10px 16px; background: linear-gradient(135deg, #f0f7ff, #e2effb);
        border-bottom: 1px solid #d5e4f3;
        display: flex; align-items: center; justify-content: space-between;
      }
      .ns-modal-head h5 { margin: 0; font-size: 14px; font-weight: 800; color: #0f2942; }
      .ns-modal-body { padding: 12px 16px; overflow-y: auto; }

      .ns-kw-box {
        background: #f4f9ff; border: 1px solid #cbe0f5; border-radius: 9px;
        padding: 8px 10px; margin-bottom: 10px;
      }
      .ns-kw-title { font-size: 10.5px; font-weight: 800; color: #0369a1; text-transform: uppercase; margin-bottom: 5px; }
      .ns-kw-list { display: flex; flex-wrap: wrap; gap: 5px; }
      .ns-kw-chip {
        border: 1px solid #93c5fd; background: #fff; color: #0369a1;
        border-radius: 99px; padding: 2px 9px; font-size: 11px; font-weight: 800;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace; cursor: pointer;
      }
      .ns-kw-chip:hover { background: #0284c7; color: #fff; border-color: #0284c7; }

      .ns-tabs { display: flex; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
      .ns-tab {
        border: 1px solid #cbd9e8; background: #f8fbff; color: #365270;
        border-radius: 8px; padding: 5px 12px; font-size: 11.5px; font-weight: 800; cursor: pointer;
        display: inline-flex; align-items: center; gap: 5px;
      }
      .ns-tab.active {
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; border-color: transparent;
      }
      .ns-pane { display: none; }
      .ns-pane.active { display: block; }

      .ns-fld-lbl {
        display: flex; align-items: center; justify-content: space-between;
        font-size: 11px; font-weight: 800; color: #264362; margin-bottom: 4px;
      }
      .ns-input, .ns-textarea {
        width: 100%; border-radius: 8px; border: 1px solid #cbd9e8; background: #fff;
        color: #0f2942; font-size: 12.5px; font-weight: 600; padding: 7px 10px; outline: none;
      }
      .ns-textarea { min-height: 125px; resize: vertical; line-height: 1.45; }
      .ns-input:focus, .ns-textarea:focus {
        border-color: #0284c7; box-shadow: 0 0 0 2.5px rgba(2, 132, 199, 0.16);
      }
      .ns-modal-foot {
        padding: 10px 16px; background: #f8fbff; border-top: 1px solid #d5e4f3;
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
      }
      .ns-btn-save {
        border: none; border-radius: 8px; padding: 7px 18px;
        background: linear-gradient(135deg, #059669, #047857);
        color: #fff; font-size: 12px; font-weight: 800; cursor: pointer;
      }
      .ns-btn-close {
        border: 1px solid #cbd9e8; border-radius: 8px; padding: 7px 14px;
        background: #fff; color: #365270; font-size: 12px; font-weight: 800; cursor: pointer;
      }
    `;

    const bodyHtml = `
      <div class="ns-wrap">
        <div id="nsAlert" class="ns-alert" role="status" aria-live="polite"></div>

        <section class="ns-card" aria-label="Admin Notification Rules">
          <div class="ns-card-head">
            <span><i class="fa fa-bell mr-1"></i> Notification Settings &amp; Message Templates</span>
            <span style="font-size:10.5px;opacity:0.92;">${events.length} Active Trigger(s)</span>
          </div>

          <div class="table-responsive">
            <table class="ns-table">
              <thead>
                <tr>
                  <th class="text-center">Sr No</th>
                  <th>Notification Type</th>
                  <th class="text-center">SMS</th>
                  <th class="text-center">Email</th>
                  <th class="text-center">WhatsApp</th>
                  <th class="text-center">Mobile Notification</th>
                  <th class="text-center">Action</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </section>
      </div>

      <div class="ns-modal" id="nsEditModal" role="dialog" aria-modal="true" aria-labelledby="nsModalTitle">
        <div class="ns-modal-card">
          <div class="ns-modal-head">
            <h5 id="nsModalTitle">Edit Notification Content</h5>
            <button type="button" class="close" data-ns-close aria-label="Close">&times;</button>
          </div>
          <form id="nsEditForm" autocomplete="off" style="display:flex;flex-direction:column;min-height:0;">
            <input type="hidden" id="nsEditEventKey">
            <div class="ns-modal-body">
              <div class="ns-kw-box">
                <div class="ns-kw-title"><i class="fa fa-tags mr-1"></i> Click Keyword to Insert into Active Box</div>
                <div class="ns-kw-list" id="nsKeywordChips"></div>
              </div>

              <div class="ns-tabs">
                <button type="button" class="ns-tab active" data-ns-tab="pane-sms"><i class="fa fa-commenting"></i> SMS</button>
                <button type="button" class="ns-tab" data-ns-tab="pane-email"><i class="fa fa-envelope"></i> Email</button>
                <button type="button" class="ns-tab" data-ns-tab="pane-wa"><i class="fa fa-whatsapp"></i> WhatsApp</button>
                <button type="button" class="ns-tab" data-ns-tab="pane-mobile"><i class="fa fa-mobile"></i> Mobile Notification</button>
              </div>

              <div class="ns-pane active" id="pane-sms">
                <div class="mb-2 d-flex align-items-center justify-content-between">
                  <span class="ns-fld-lbl mb-0">SMS Message Content</span>
                  <span id="nsSmsCount" style="font-size:10.5px;font-weight:800;color:#64748b;">0 / 160 chars</span>
                </div>
                <textarea id="nsSmsTemplate" class="ns-textarea ns-editor" maxlength="160" placeholder="Enter SMS template with {{keywords}}..."></textarea>
              </div>

              <div class="ns-pane" id="pane-email">
                <div class="mb-2">
                  <label class="ns-fld-lbl" for="nsEmailSubject">Email Subject</label>
                  <input id="nsEmailSubject" type="text" class="ns-input ns-editor" maxlength="200" placeholder="Enter Email Subject...">
                </div>
                <div>
                  <label class="ns-fld-lbl" for="nsEmailTemplate">Email Content</label>
                  <textarea id="nsEmailTemplate" class="ns-textarea ns-editor" placeholder="Enter Email content with {{keywords}}..."></textarea>
                </div>
              </div>

              <div class="ns-pane" id="pane-wa">
                <label class="ns-fld-lbl" for="nsWaTemplate">WhatsApp Message Content</label>
                <textarea id="nsWaTemplate" class="ns-textarea ns-editor" placeholder="Enter WhatsApp message with {{keywords}}..."></textarea>
              </div>

              <div class="ns-pane" id="pane-mobile">
                <div class="mb-2">
                  <label class="ns-fld-lbl" for="nsMobileTitle">Mobile Notification Title</label>
                  <input id="nsMobileTitle" type="text" class="ns-input ns-editor" maxlength="140" placeholder="Enter Mobile App Notification Title...">
                </div>
                <div>
                  <label class="ns-fld-lbl" for="nsMobileTemplate">Mobile Notification Content</label>
                  <textarea id="nsMobileTemplate" class="ns-textarea ns-editor" placeholder="Enter Mobile Notification message with {{keywords}}..."></textarea>
                </div>
              </div>
            </div>

            <div class="ns-modal-foot">
              <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                <label class="mb-0 font-weight-bold" style="font-size:11.5px;color:#264362;"><input type="checkbox" id="nsModSmsEn" class="mr-1">SMS</label>
                <label class="mb-0 font-weight-bold" style="font-size:11.5px;color:#264362;"><input type="checkbox" id="nsModEmailEn" class="mr-1">Email</label>
                <label class="mb-0 font-weight-bold" style="font-size:11.5px;color:#264362;"><input type="checkbox" id="nsModWaEn" class="mr-1">WhatsApp</label>
                <label class="mb-0 font-weight-bold" style="font-size:11.5px;color:#264362;"><input type="checkbox" id="nsModMobileEn" class="mr-1">Mobile Notif</label>
              </div>
              <div style="display:flex;gap:7px;">
                <button type="button" class="ns-btn-close" data-ns-close>Close</button>
                <button type="submit" id="nsSaveBtn" class="ns-btn-save"><i class="fa fa-check mr-1"></i> Save Template</button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <script id="nsEventsJson" type="application/json">${eventsJsonSafe}</script>
    `;

    const extraScripts = `
      <script>
        (function () {
          var eventsList = [];
          try { eventsList = JSON.parse(document.getElementById('nsEventsJson').textContent || '[]'); } catch (_) {}
          var eventsByKey = {};
          eventsList.forEach(function (ev) { eventsByKey[ev.event_key] = ev; });

          var alertEl = document.getElementById('nsAlert');
          var modal = document.getElementById('nsEditModal');
          var activeEditor = document.getElementById('nsSmsTemplate');
          var smsEl = document.getElementById('nsSmsTemplate');
          var smsCountEl = document.getElementById('nsSmsCount');

          function showAlert(ok, msg) {
            alertEl.textContent = msg;
            alertEl.className = 'ns-alert show ' + (ok ? 'ok' : 'err');
          }

          function syncSwitchVisual(eventKey, channel, enabled) {
            var wrap = document.querySelector('.ns-pill-switch[data-ev="' + eventKey + '"][data-ch="' + channel + '"]');
            if (!wrap) return;
            var chk = wrap.querySelector('input');
            var txt = wrap.querySelector('.ns-pill-txt');
            var iconCls = { sms: 'fa fa-commenting', email: 'fa fa-envelope', whatsapp: 'fa fa-whatsapp', mobile: 'fa fa-mobile' }[channel] || 'fa fa-bell';
            if (chk) chk.checked = Boolean(enabled);
            wrap.classList.toggle('is-on', Boolean(enabled));
            wrap.classList.toggle('is-off', !enabled);
            if (txt) txt.innerHTML = '<i class="' + iconCls + ' mr-1"></i>' + (enabled ? 'ON' : 'OFF');
          }

          function updateSmsCounter() {
            if (smsEl && smsCountEl) {
              smsCountEl.textContent = String((smsEl.value || '').length) + ' / 160 chars';
            }
          }
          if (smsEl) smsEl.addEventListener('input', updateSmsCounter);

          document.querySelectorAll('.ns-editor').forEach(function (el) {
            el.addEventListener('focus', function () { activeEditor = el; });
          });

          document.querySelectorAll('.ns-toggle-chk').forEach(function (chk) {
            chk.addEventListener('change', async function () {
              var evKey = chk.getAttribute('data-ev');
              var channel = chk.getAttribute('data-ch');
              var nextVal = chk.checked;
              syncSwitchVisual(evKey, channel, nextVal);

              try {
                var res = await fetch('/api/admin/settings/notifications/toggle', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ eventKey: evKey, channel: channel, enabled: nextVal })
                });
                var data = await res.json();
                if (!res.ok || !data.ok) throw new Error(data.error || 'Toggle update failed.');
                if (eventsByKey[evKey]) {
                  eventsByKey[evKey][channel + '_enabled'] = nextVal;
                }
                showAlert(true, (eventsByKey[evKey]?.title || evKey) + ' (' + channel.toUpperCase() + ') turned ' + (nextVal ? 'ON' : 'OFF') + '.');
              } catch (err) {
                syncSwitchVisual(evKey, channel, !nextVal);
                showAlert(false, err.message || 'Could not update channel toggle.');
              }
            });
          });

          document.querySelectorAll('[data-ns-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              document.querySelectorAll('[data-ns-tab]').forEach(function (b) { b.classList.remove('active'); });
              document.querySelectorAll('.ns-pane').forEach(function (p) { p.classList.remove('active'); });
              btn.classList.add('active');
              var pane = document.getElementById(btn.getAttribute('data-ns-tab'));
              if (pane) {
                pane.classList.add('active');
                var firstEd = pane.querySelector('textarea, input');
                if (firstEd) activeEditor = firstEd;
              }
            });
          });

          function openEditModal(evKey) {
            var ev = eventsByKey[evKey];
            if (!ev) return;
            document.getElementById('nsEditEventKey').value = ev.event_key;
            document.getElementById('nsModalTitle').textContent = 'Edit Templates — ' + ev.title;
            document.getElementById('nsSmsTemplate').value = ev.sms_template || '';
            document.getElementById('nsEmailSubject').value = ev.email_subject || '';
            document.getElementById('nsEmailTemplate').value = ev.email_template || '';
            document.getElementById('nsWaTemplate').value = ev.whatsapp_template || '';
            document.getElementById('nsMobileTitle').value = ev.mobile_title || '';
            document.getElementById('nsMobileTemplate').value = ev.mobile_template || '';
            document.getElementById('nsModSmsEn').checked = Boolean(ev.sms_enabled);
            document.getElementById('nsModEmailEn').checked = Boolean(ev.email_enabled);
            document.getElementById('nsModWaEn').checked = Boolean(ev.whatsapp_enabled);
            document.getElementById('nsModMobileEn').checked = Boolean(ev.mobile_enabled);
            updateSmsCounter();

            var kwWrap = document.getElementById('nsKeywordChips');
            kwWrap.innerHTML = '';
            var kws = Array.isArray(ev.allowed_keywords) ? ev.allowed_keywords : [];
            kws.forEach(function (kw) {
              var b = document.createElement('button');
              b.type = 'button';
              b.className = 'ns-kw-chip';
              b.textContent = '{{' + kw + '}}';
              b.addEventListener('click', function () {
                var target = activeEditor || document.getElementById('nsSmsTemplate');
                var token = '{{' + kw + '}}';
                var start = target.selectionStart || 0;
                var end = target.selectionEnd || 0;
                var val = target.value || '';
                target.value = val.slice(0, start) + token + val.slice(end);
                target.focus();
                if (typeof target.setSelectionRange === 'function') {
                  target.setSelectionRange(start + token.length, start + token.length);
                }
                updateSmsCounter();
              });
              kwWrap.appendChild(b);
            });

            modal.classList.add('open');
          }

          document.querySelectorAll('[data-edit-event]').forEach(function (btn) {
            btn.addEventListener('click', function () { openEditModal(btn.getAttribute('data-edit-event')); });
          });
          document.querySelectorAll('[data-ns-close]').forEach(function (btn) {
            btn.addEventListener('click', function () { modal.classList.remove('open'); });
          });

          document.getElementById('nsEditForm').addEventListener('submit', async function (e) {
            e.preventDefault();
            var evKey = document.getElementById('nsEditEventKey').value;
            var saveBtn = document.getElementById('nsSaveBtn');
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';

            var payload = {
              sms_enabled: document.getElementById('nsModSmsEn').checked,
              email_enabled: document.getElementById('nsModEmailEn').checked,
              whatsapp_enabled: document.getElementById('nsModWaEn').checked,
              mobile_enabled: document.getElementById('nsModMobileEn').checked,
              sms_template: document.getElementById('nsSmsTemplate').value.trim(),
              email_subject: document.getElementById('nsEmailSubject').value.trim(),
              email_template: document.getElementById('nsEmailTemplate').value.trim(),
              whatsapp_template: document.getElementById('nsWaTemplate').value.trim(),
              mobile_title: document.getElementById('nsMobileTitle').value.trim(),
              mobile_template: document.getElementById('nsMobileTemplate').value.trim()
            };

            try {
              var res = await fetch('/api/admin/settings/notifications/' + encodeURIComponent(evKey), {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
              });
              var data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save template.');
              eventsByKey[evKey] = data.template;
              syncSwitchVisual(evKey, 'sms', data.template.sms_enabled);
              syncSwitchVisual(evKey, 'email', data.template.email_enabled);
              syncSwitchVisual(evKey, 'whatsapp', data.template.whatsapp_enabled);
              syncSwitchVisual(evKey, 'mobile', data.template.mobile_enabled);
              modal.classList.remove('open');
              showAlert(true, data.message || 'Notification template saved successfully.');
            } catch (err) {
              showAlert(false, err.message || 'Failed to save template.');
            } finally {
              saveBtn.disabled = false;
              saveBtn.innerHTML = '<i class="fa fa-check mr-1"></i> Save Template';
            }
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Notifications Settings - Admin Panel',
      activePath: '/admin/settings/notifications',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
      extraScripts,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });
    response.end(html);
  }

  async function handleToggleNotificationChannel(request, response, input = {}) {
    await ensureNotificationEventsTable();
    const eventKey = String(input.eventKey || '').trim();
    const channel = String(input.channel || '').trim().toLowerCase();
    const enabled = Boolean(input.enabled);
    if (!eventKey) throw httpError('Event key is required.', 400);

    const colMap = {
      sms: 'sms_enabled',
      email: 'email_enabled',
      whatsapp: 'whatsapp_enabled',
      mobile: 'mobile_enabled',
    };
    const col = colMap[channel];
    if (!col) throw httpError('Channel must be sms, email, whatsapp, or mobile.', 400);

    const res = await db.query(
      `UPDATE admin_notification_events
       SET ${col} = $1, updated_at = now()
       WHERE event_key = $2
       RETURNING id, event_key, title, sms_enabled, email_enabled, whatsapp_enabled, mobile_enabled, updated_at`,
      [enabled, eventKey],
    );
    if (!res.rowCount) throw httpError('Notification event not found.', 404);
    sendJson(response, 200, { ok: true, channel, enabled, updated: res.rows[0] });
  }

  async function handleSaveNotificationTemplate(request, response, eventKey, input = {}) {
    await ensureNotificationEventsTable();
    if (!eventKey) throw httpError('Event key is required.', 400);

    const res = await db.query(
      `UPDATE admin_notification_events
       SET sms_enabled = $1,
           email_enabled = $2,
           whatsapp_enabled = $3,
           mobile_enabled = $4,
           sms_template = $5,
           email_subject = $6,
           email_template = $7,
           whatsapp_template = $8,
           mobile_title = $9,
           mobile_template = $10,
           updated_at = now()
       WHERE event_key = $11
       RETURNING *`,
      [
        Boolean(input.sms_enabled),
        Boolean(input.email_enabled),
        Boolean(input.whatsapp_enabled),
        Boolean(input.mobile_enabled),
        String(input.sms_template ?? '').trim().slice(0, 160),
        String(input.email_subject ?? '').trim().slice(0, 200),
        String(input.email_template ?? '').trim(),
        String(input.whatsapp_template ?? '').trim(),
        String(input.mobile_title ?? '').trim().slice(0, 140),
        String(input.mobile_template ?? '').trim(),
        eventKey,
      ],
    );
    if (!res.rowCount) throw httpError('Notification event not found.', 404);
    sendJson(response, 200, {
      ok: true,
      message: 'Notification template saved successfully.',
      template: res.rows[0],
    });
  }

  return {
    sendAdminNotificationsSettingsPage,
    handleToggleNotificationChannel,
    handleSaveNotificationTemplate,
    listNotificationEvents,
    ensureNotificationEventsTable,
    DEFAULT_PORTAL_NOTIFICATION_EVENTS,
  };
};
