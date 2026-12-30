'use strict';

/*
 * Easy Recharge - Mobile Recharge Portal Single-File API Core
 *
 * File Structure:
 *  1. Configuration       : Environment variables, host, port, and request limits
 *  2. Shared Security     : Security headers, bounded JSON parsing, standard errors
 *  3. Route Handlers      : Allow-listed API routes and business logic
 *  4. Admin UI            : ADMIN UI Horizontal-Light template served at /admin
 *  5. Server Pipeline     : Request inspection, routing, and logging
 *  6. Startup / Shutdown  : Server bootstrap and graceful shutdown
 *
 * Request Flow:
 * Client -> Security Headers -> URL / Method Verification -> Allow-list Route -> Response
 * On Error -> Safe Error Response; internal details logged to server log only.
 *
 * Security:
 * - Only explicit allow-listed routes execute; no arbitrary file access or code execution.
 * - Bounded JSON request size; Content-Type and payload validity verified.
 * - Security headers enforced; user input never returned as unescaped HTML.
 * - Logs exclude request bodies, query strings, and credentials.
 * - Binds to configurable host/port. Add HTTPS reverse proxy, auth, and rate limiting in production.
 *
 * Architecture Guidelines:
 * - Role-based access control (RBAC) enforced server-side on every route.
 * - All recharge, order, and wallet records bound to owner user IDs.
 * - Argon2id hashing for passwords; AES-256-GCM encryption for sensitive mobile/secrets.
 * - Upstream provider credentials kept exclusively in server secrets.
 * - Throttling, OTP challenges, session revocation, and audit logs enforced.
 * - Production deployments require TLS/HTTPS termination and encrypted storage.
 * - Idempotency, transaction state validation, limits, and provider verification on recharge flow.
 * - Webhooks and callback deliveries secured with HMAC and dual verification.
 */

const http = require('node:http');
const { URL } = require('node:url');
const crypto = require('node:crypto');
const argon2 = require('argon2');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');

// Load environment variables from .env if present
try {
  if (typeof process.loadEnvFile === 'function' && fs.existsSync('.env')) {
    process.loadEnvFile();
  }
} catch (_) {}

const { createSupabaseDbPool, createSupabaseClientInstance, getDatabaseUrl } = require('./lib/supabase');
const createUserDashboardPage = require('./pages/user-dashboard');
const createUserPlaceholderPage = require('./pages/user-placeholder');
const createUserRechargeReportPage = require('./pages/user-recharge-report');
const createUserPendingRechargeReportPage = require('./pages/user-pending-recharge-report');
const createUserRefundRechargeReportPage = require('./pages/user-refund-recharge-report');
const createUserMyMarginPage = require('./pages/user-my-margin');
const createUserComplaintReportPage = require('./pages/user-complaint-report');
const createUserRechargeLogPage = require('./pages/user-recharge-log');
const createUserApiDocumentPage = require('./pages/user-api-document');
const createAdminPlaceholderPages = require('./pages/admin-placeholder');
const createUserFundOrderPage = require('./pages/user-fund-order');
const createUserWalletTopupPage = require('./pages/user-wallet-topup');
const createUserPaymentRequestPage = require('./pages/user-payment-request');
const createUserLedgerPage = require('./pages/user-ledger');
const createUserApiConfigurationsPage = require('./pages/user-api-configurations');
const createUserProfilePage = require('./pages/user-profile');
const createUserNotificationsPage = require('./pages/user-notifications');
const createUserChangePasswordPage = require('./pages/user-change-password');
const createUserBuyerMarginPage = require('./pages/user-buyer-margin');
const createUserBuyerPurchaseTxnPage = require('./pages/user-buyer-purchase-txn');
const createAdminDisputesPage = require('./pages/admin-disputes');
const createAdminFundRequestsPage = require('./pages/admin-fund-requests');
const createAdminFundTransferPage = require('./pages/admin-fund-transfer');
const createAdminFundTransferReportPage = require('./pages/admin-fund-transfer-report');
const createAdminCreditDebitNotePage = require('./pages/admin-credit-debit-note');
const createAdminBankListPage = require('./pages/admin-bank-list');
const createAdminCreateOperatorPage = require('./pages/admin-create-operator');
const createAdminShowOperatorsPage = require('./pages/admin-show-operators');
const createAdminUserListPage = require('./pages/admin-user-list');
const createAdminUserAddPage = require('./pages/admin-user-add');
const createAdminUserMarginPage = require('./pages/admin-user-margin');
const createAdminServiceSettingsPage = require('./pages/admin-service-settings');
const createAdminWhatsappSettingsPage = require('./pages/admin-whatsapp-settings');
const createAdminStaticUi = require('./pages/admin-static-ui');
const createUserFundStatementPage = require('./pages/user-fund-statement');
const createUserBuyerRechargeDisputePage = require('./pages/user-buyer-recharge-dispute');
const createUserBuyerPurchaseRefundPage = require('./pages/user-buyer-purchase-refund');
const createUserBuyerOperatorWisePurchasePage = require('./pages/user-buyer-operator-wise-purchase');
const createUserReportAccountStatementPage = require('./pages/user-report-account-statement');
const createUserInvoicePages = require('./pages/user-invoice');
const createAdminInvoicePage = require('./pages/admin-invoice');
const createAdminRechargeReportPage = require('./pages/admin-recharge-report');
const createAdminEarningPage = require('./pages/admin-earning');
const createAdminRefundReportPage = require('./pages/admin-refund-report');
const createAdminFakeComplaintRatioReportPage = require('./pages/admin-fake-complaint-ratio-report');
const createAdminComplaintReportPage = require('./pages/admin-complaint-report');
const createAdminUserSendMsgLogPage = require('./pages/admin-user-send-msg-log');
const createAdminRechargeLogPage = require('./pages/admin-recharge-log');
const createAdminDailySalesReportPage = require('./pages/admin-daily-sales-report');
const createAdminBuyerDaybookPage = require('./pages/admin-buyer-daybook');
const createAdminBuyerLedgerPage = require('./pages/admin-buyer-ledger');
const createAdminWalletUpdatePage = require('./pages/admin-wallet-update');
const createAdminUserLoginHistoryPage = require('./pages/admin-user-login-history');
const createUserIpLogPage = require('./pages/user-ip-log');
const createAdminWebsiteSettingsPage = require('./pages/admin-website-settings');
const createAdminWebsitePage = require('./pages/admin-website-page');
const createAdminNotificationsPage = require('./pages/admin-notifications');
const createAdminNotificationsSettingsPage = require('./pages/admin-notifications-settings');
const createAdminSendBulkWhatsappPage = require('./pages/admin-send-bulk-whatsapp');
const createAdminSendBulkEmailPage = require('./pages/admin-send-bulk-email');
const createAdminIncomingSmsPage = require('./pages/admin-incoming-sms');
const createAdminAllBuyerMarginPage = require('./pages/admin-all-buyer-margin');
const createAdminDashboardPage = require('./pages/admin-dashboard');
const { checkAndDeactivateInactiveUsers } = require('./lib/user-inactivity-service');
const {
  calculateGstAmounts,
  syncMonthlyInvoices,
  getLastMonthYear,
} = require('./lib/invoice-utils');
const {
  processIncomingSms,
  parseIncomingBankSms,
  autoMatchPendingFundRequestOnSubmission,
  getIncomingSmsConfig,
} = require('./lib/incoming-sms-service');
const createAdminApiSettingPage = require('./pages/admin-api-setting');
const createAdminApiAddPage = require('./pages/admin-api-add');
const createAdminGeneralSettingsPage = require('./pages/admin-general-settings');
const createAdminB2cMarginPage = require('./pages/admin-b2c-margin');
const createAdminB2cReferralPage = require('./pages/admin-b2c-referral');
const createAdminShoppingAddProductPage = require('./pages/admin-shopping-add-product');
const createAdminShoppingShowProductsPage = require('./pages/admin-shopping-show-products');
const { getB2cQuoteForUser, executeB2cWalletRecharge } = require('./lib/b2c-margin-service');
const { ensureB2cReferralSchema, evaluateAndCreditReferralReward, getUserReferralSummary } = require('./lib/b2c-referral-service');
const { ensureShoppingProductsSchema } = require('./lib/shopping-product-service');
const {
  processPendingAutoSuccess,
  reconcileSupplierOrderCallback,
} = require('./lib/auto-success-service');
const createAdminRechargeRouter = require('./lib/admin-recharge-router');
const createAdminApiListPage = require('./pages/admin-api-list');
const createAdminGeneralRoutingsPage = require('./pages/admin-general-routings');
const createAdminAccountsLedgerPage = require('./pages/admin-accounts-ledger');
const createAdminPlanApiPage = require('./pages/admin-plan-api');
const {
  DEFAULT_DEVELOPER_APIS,
  seedDeveloperApiTemplates,
  applyTemplateCredentials,
} = require('./lib/developer-api-presets');
const createUserKycPage = require('./pages/user-kyc');
const createAdminKycListPage = require('./pages/admin-kyc-list');
const {
  getWalletMode,
  getUserWalletData,
} = require('./lib/wallet-helper');
const createFrontLandingPage = require('./pages/front-landing-page');
const { getCachedSetting, invalidateWebsiteSettingsCache } = require('./lib/website-settings-cache');
const { getDefaultLogoSvg, getDefaultFaviconSvg, getDefaultDashboardBannerSvg } = require('./lib/default-brand-assets');
const { redisService } = require('./lib/redis-service');
const { hashApiToken, maskApiToken, generateRawApiToken } = require('./lib/api-token-utils');
const { createUserOtpAuth } = require('./lib/user-otp-auth');
const createUserRechargePage = require('./pages/user-recharge');
const { renderUserSignupPageHtml } = require('./pages/user-signup-page');
const { createMobileApi } = require('./lib/mobile-api');
const { parseUserAgent, resolveLocation, resolveLocationAsync } = require('./lib/user-agent-parser');
const createSystemChartPage = require('./pages/system-chart');
const { sendNotFoundPage } = require('./pages/not-found');
const createUserSettingIpPage = require('./pages/user-setting-ip');
const createUserSettingCallbackPage = require('./pages/user-setting-callback');

function isApiRequest(request, url) {
  if (!url) return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/webservices/api/')) {
    return true;
  }
  const accept = String(request.headers?.accept || '');
  if (accept.includes('application/json') && !accept.includes('text/html')) {
    return true;
  }
  return false;
}
const { calculateTransactionMargin } = require('./lib/margin-calculator');
const { executeStockApiCall, extractValueByPath } = require('./lib/stock-api-helper');
const { assertSafePublicUrl } = require('./lib/ssrf-filter');
const createBuyerApiService = require('./lib/buyer-api-service');
const {
  sendWhatsappNotification,
  sendWhatsappMediaNotification,
  resolveUserWhatsappDestination,
  sendEmailNotification,
  sendBulkEmailBatch,
  logSentMessage,
  DEFAULT_NOTIFICATION_TEMPLATES,
  seedNotificationTemplates,
  sendNotificationEvent,
  formatBulkPersonalizedText,
  sendDailyMorningNotifications,
} = require('./lib/notification-service');
const { fetchOperatorLookup, fetchEzytmRoffer, fetchBrowsePlans, seedDefaultRechargePlans } = require('./lib/plan-api-service');
const { escapeHtml } = require('./lib/page-utils');
const { getClientIp } = require('./lib/client-ip');
const baileysWhatsappService = require('./lib/baileys-whatsapp-service');

// 1) Configuration: PORT and HOST can be configured via environment variables.
const PORT = parsePort(process.env.PORT, 3000);
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' || process.env.RENDER ? '0.0.0.0' : '0.0.0.0');
const MAX_JSON_BYTES = 1_000_000; // Maximum JSON body: 1 MB
const REQUEST_TIMEOUT_MS = 15_000;
const ADMIN_UI_ROOT = path.resolve(__dirname, 'ADMIN UI/HTML/zendash/HTML-LTR/Horizontal-Light');
const ADMIN_ASSETS_ROOT = path.resolve(__dirname, 'ADMIN UI/HTML/zendash/assets');
const DATABASE_URL = getDatabaseUrl();
const APP_SECRET = process.env.APP_SECRET || (process.env.NODE_ENV === 'production' ? '' : '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
let ADMIN_BOOTSTRAP_PASSWORD = process.env.ADMIN_BOOTSTRAP_PASSWORD || (process.env.NODE_ENV === 'production' ? undefined : 'Admin@123');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const SESSION_COOKIE = 'exchange_session';
const ADMIN_SESSION_COOKIE = 'exchange_admin_session';
const SESSION_DURATION_SECONDS = 12 * 60 * 60;
const authRateLimits = new Map();

let cachedPublicServerIp = '';
async function resolvePublicServerIp() {
  try {
    const res = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const data = await res.json();
      if (data && data.ip) {
        cachedPublicServerIp = String(data.ip).trim();
      }
    }
  } catch {}
}
resolvePublicServerIp();

function getServerIp() {
  const envIp = process.env.SERVER_PUBLIC_IP || process.env.SERVER_IP;
  if (envIp) return envIp;
  if (cachedPublicServerIp) return cachedPublicServerIp;
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

// Supabase PostgreSQL Pool & Supabase Client
const db = createSupabaseDbPool();
const supabase = createSupabaseClientInstance();

const { sendUserDashboard } = createUserDashboardPage({ db, adminUiRoot: ADMIN_UI_ROOT });
const { sendUserRechargePage } = createUserRechargePage({ db });
const { sendUserPanelPage } = createUserPlaceholderPage({ db });
const { sendUserRechargeReportPage } = createUserRechargeReportPage({ db, decryptMobile, formatMinorUnits });
const { sendUserPendingRechargeReportPage } = createUserPendingRechargeReportPage({ db, decryptMobile, formatMinorUnits });
const { sendUserRefundRechargeReportPage } = createUserRefundRechargeReportPage({ db, decryptMobile, formatMinorUnits });
const { sendUserMyMarginPage } = createUserMyMarginPage({ db, formatMinorUnits, getGeneralSettings });
const { sendUserComplaintReportPage } = createUserComplaintReportPage({ db, formatMinorUnits, decryptMobile });
const { sendUserRechargeLogPage } = createUserRechargeLogPage({ db, decryptMobile });
const { sendUserApiDocumentPage } = createUserApiDocumentPage({ db });
const { sendAdminPlaceholderPage } = createAdminPlaceholderPages({ db });
const { sendUserFundOrderPage } = createUserFundOrderPage({ db, formatMinorUnits, fundFieldHash, decryptFundField, httpError });
const { sendWalletTopupRequestPage } = createUserWalletTopupPage({ db, formatMinorUnits, getGeneralSettings });
const { sendUserPaymentRequestPage } = createUserPaymentRequestPage({ db, formatMinorUnits, decryptFundField, getGeneralSettings });
const { sendUserLedgerPage } = createUserLedgerPage({ db, formatMinorUnits });
const {
  sendUserApiConfigurationsPage,
  handleGenerateApiTokenEndpoint,
  handleSaveUserApiConfigurations,
} = createUserApiConfigurationsPage({ db, assertSafePublicUrl, sendJson, httpError });
const {
  sendUserProfilePage,
  handleSaveUserProfile,
} = createUserProfilePage({ db, decryptMobile, sendJson, httpError });
const {
  sendUserNotificationsPage,
  handleSaveUserNotifications,
} = createUserNotificationsPage({ db, decryptMobile, formatMinorUnits, getGeneralSettings, sendJson, httpError });
const {
  sendUserChangePasswordPage,
  handleUserChangePassword,
} = createUserChangePasswordPage({ db, argon2, sendJson, httpError, sendNotificationEvent, decryptServiceConfig, decryptMobile });
const {
  sendUserBuyerMarginPage,
  createBuyerMargin,
  updateBuyerMargin,
  setBuyerMarginActive,
  deleteBuyerMargin,
} = createUserBuyerMarginPage({ db, formatMinorUnits, getSession, readJson, checkSameOrigin, httpError, sendJson, allowRate });
const { sendUserBuyerPurchaseTxnPage } = createUserBuyerPurchaseTxnPage({ db, formatMinorUnits, decryptMobile });
const { sendAdminDisputesPage } = createAdminDisputesPage({ db, formatMinorUnits, decryptMobile });
const { forwardRechargeToAdmin } = createAdminRechargeRouter({
  db,
  executeStockApiCall,
  extractValueByPath,
  decryptServiceConfig,
});
const {
  handleBuyerRecharge,
  handleBuyerStatus,
  handleBuyerBalance,
  handleBuyerDispute,
  handleBuyerOperators,
  handleBuyerOperatorLookup,
  handleGetCredentials,
  dispatchBuyerCallback,
  clearGeneralSettingsCache: clearBuyerGeneralSettingsCache,
} = createBuyerApiService({ db, formatMinorUnits, encryptMobile, decryptMobile, decryptServiceConfig, fetchOperatorLookup, sendJson, httpError, forwardRechargeToAdmin });
const { sendAdminFundRequestsPage } = createAdminFundRequestsPage({ db, formatMinorUnits, decryptFundField });
const { sendAdminFundTransferPage, handleAdminFundTransfer } = createAdminFundTransferPage({
  db,
  formatMinorUnits,
  encryptFundField,
  decryptFundField,
  fundFieldHash,
  decryptMobile,
  decryptServiceConfig,
  sendNotificationEvent,
  sendJson,
  httpError,
});
const { sendAdminFundTransferReportPage } = createAdminFundTransferReportPage({
  db,
  formatMinorUnits,
  decryptFundField,
});
const { sendAdminCreditDebitNotePage, handleAdminCreditDebitNote } = createAdminCreditDebitNotePage({
  db,
  formatMinorUnits,
  decryptMobile,
  decryptServiceConfig,
  sendNotificationEvent,
  sendJson,
  httpError,
});
const { sendAdminBankListPage } = createAdminBankListPage({ db });
const { sendAdminCreateOperatorPage } = createAdminCreateOperatorPage({});
const { sendAdminShowOperatorsPage } = createAdminShowOperatorsPage({ db, formatMinorUnits });
const { sendAdminUserListPage, sendAdminDeletedUsersPage } = createAdminUserListPage({ db, formatMinorUnits, decryptMobile, normalizeIndianMobile, lookupMobile });
const { sendAdminUserAddPage, handleAdminCreateUser } = createAdminUserAddPage({ db, encryptMobile, normalizeIndianMobile, lookupMobile, argon2, sendNotificationEvent, decryptServiceConfig, sendJson, httpError });
const { sendAdminUserMarginPage, handleSaveAdminUserMargins } = createAdminUserMarginPage({ db, sendJson, httpError, sendNotificationEvent, decryptServiceConfig, decryptMobile });
const {
  sendAdminServiceSettingsPage,
  handleGetServices,
  handleSaveGeneralSettings,
  handleSaveEmailSettings,
  handleTestEmail,
  handleSaveSmsSettings,
  handleTestSms,
  handleSaveWhatsappSettings,
  handleTestWhatsapp,
  handleBaileysStatus,
  handleBaileysConnect,
  handleBaileysLogout,
  handleSavePlanApiSettings,
  handleTestPlanApi,
  handleTestPlanApiRoffer,
  handleSaveMarginDifferenceSettings,
  handleSaveIncomingSmsSettings,
  handleSaveNotificationSettings,
  handleRunInactivityCheck,
} = createAdminServiceSettingsPage({ db, encryptServiceConfig, decryptServiceConfig, sendJson, httpError });
const { sendAdminWhatsappSettingsPage } = createAdminWhatsappSettingsPage({ db });
const {
  sendAdminApiAddPage,
  handleParseApiDocument,
  handleTestAdminApiBalance,
  handleSaveAdminApiConnection,
  handleSupplierCallbackWebhook,
} = createAdminApiAddPage({
  db,
  encryptServiceConfig,
  executeStockApiCall,
  assertSafePublicUrl,
  applyTemplateCredentials,
  DEFAULT_DEVELOPER_APIS,
  getGeneralSettings,
  dispatchBuyerCallback,
  reconcileSupplierOrderCallback,
  sendJson,
  httpError,
});
const {
  sendAdminGeneralSettingsPage,
  handleSaveAdminGeneralSettings,
} = createAdminGeneralSettingsPage({
  db,
  encryptServiceConfig,
  decryptServiceConfig,
  invalidateGeneralSettingsCache: () => {
    cachedGeneralSettings = null;
    cachedGeneralSettingsAt = 0;
    if (typeof clearBuyerGeneralSettingsCache === 'function') clearBuyerGeneralSettingsCache();
  },
  sendJson,
  httpError,
});
const {
  sendAdminB2cMarginPage,
  handleBulkSaveB2cDefaults,
  handleSaveB2cRule,
  handleToggleB2cRule,
  handleDeleteB2cRule,
  handlePreviewB2cRule,
} = createAdminB2cMarginPage({ db, sendJson, httpError });
const {
  sendAdminB2cReferralPage,
  handleSaveB2cReferralSettings,
} = createAdminB2cReferralPage({ db, sendJson, httpError });
const {
  sendAdminAddProductPage,
  handleSaveShoppingProduct,
  handleToggleShoppingProduct,
  handleDeleteShoppingProduct,
} = createAdminShoppingAddProductPage({ db, sendJson, httpError });
const { sendAdminShowProductsPage } = createAdminShoppingShowProductsPage({ db });
const {
  sendAdminWebsitePage,
  handleSaveWebsiteContactSettings,
} = createAdminWebsitePage({
  db,
  invalidateWebsiteSettingsCache,
  sendJson,
  httpError,
});
const {
  sendAdminGeneralRoutingsPage,
  handleSaveGeneralRouting,
  handleUpdateGeneralRoutingStatus,
  handleDeleteGeneralRouting,
} = createAdminGeneralRoutingsPage({ db, sendJson, httpError });
const {
  sendAdminApiListPage,
  handleCheckAdminApiBalance,
  handleToggleAdminApiStatus,
  handleUpdateAdminApiConnection,
  handleUpdateAdminApiOpcodes,
  handleDeleteAdminApiConnection,
} = createAdminApiListPage({
  db,
  executeStockApiCall,
  assertSafePublicUrl,
  sendJson,
  httpError,
});
const { serveAdminUi } = createAdminStaticUi({ fs, fsp, path, adminUiRoot: ADMIN_UI_ROOT, adminAssetsRoot: ADMIN_ASSETS_ROOT, sendJson, db });
const { sendUserKycPage } = createUserKycPage({ db });
const { sendAdminKycListPage } = createAdminKycListPage({ db, decryptMobile });
const { serveApkDownload, handleMobileDashboard } = createMobileApi({
  db,
  getUserWalletData,
  redisService,
  sendJson,
});
const { sendUserFundStatementPage } = createUserFundStatementPage({ db, formatMinorUnits });
const { sendUserBuyerRechargeDisputePage } = createUserBuyerRechargeDisputePage({ db, formatMinorUnits, decryptMobile });
const { sendUserBuyerPurchaseRefundPage } = createUserBuyerPurchaseRefundPage({ db, formatMinorUnits, decryptMobile });
const { sendUserBuyerOperatorWisePurchasePage } = createUserBuyerOperatorWisePurchasePage({ db, formatMinorUnits });
const { sendUserReportAccountStatementPage } = createUserReportAccountStatementPage({ db, formatMinorUnits });
const { sendUserInvoicePage } = createUserInvoicePages({ db, formatMinorUnits });
const { sendAdminInvoicePage } = createAdminInvoicePage({ db, formatMinorUnits });
const {
  sendAdminRechargeReportPage,
  sendAdminPendingRechargeReportPage,
  handleGetPendingRechargeData,
  sendAdminLiveRechargeReportPage,
  handleGetLiveRechargeData,
  handleMarkFailed,
  handleMarkSuccess,
  handleUpdateOpeId,
  handleResendCallback,
  handleGetLog,
  handleRaiseDispute,
} = createAdminRechargeReportPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
  dispatchBuyerCallback,
  getGeneralSettings,
});
const { sendAdminEarningPage } = createAdminEarningPage({
  db,
  formatMinorUnits,
  decryptMobile,
  decryptServiceConfig,
  sendJson,
  httpError,
});
const { sendAdminRefundReportPage } = createAdminRefundReportPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
});
const { sendAdminRechargeLogPage } = createAdminRechargeLogPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
});
const { sendAdminAccountsLedgerPage } = createAdminAccountsLedgerPage({
  db,
  formatMinorUnits,
});
const {
  sendAdminPlanApiPage,
  handleParsePlanApiDocument,
  handleSavePlanApi,
  handleSavePlanApiSwitching,
  handleDeletePlanApi,
} = createAdminPlanApiPage({
  db,
  encryptServiceConfig,
  decryptServiceConfig,
  assertSafePublicUrl,
  sendJson,
  httpError,
});
const { sendAdminFakeComplaintRatioReportPage } = createAdminFakeComplaintRatioReportPage({
  db,
  formatMinorUnits,
  sendJson,
  httpError,
});
const { sendAdminComplaintReportPage } = createAdminComplaintReportPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
});
const { sendAdminUserSendMsgLogPage, handleResendMsg } = createAdminUserSendMsgLogPage({
  db,
  decryptServiceConfig,
  sendJson,
  httpError,
});
const { sendAdminDailySalesReportPage } = createAdminDailySalesReportPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
});
const { sendAdminBuyerDaybookPage } = createAdminBuyerDaybookPage({
  db,
  formatMinorUnits,
  sendJson,
  httpError,
});
const { sendAdminBuyerLedgerPage } = createAdminBuyerLedgerPage({
  db,
  formatMinorUnits,
  sendJson,
  httpError,
});
const { sendAdminAllBuyerMarginPage } = createAdminAllBuyerMarginPage({
  db,
  formatMinorUnits,
  decryptMobile,
  sendJson,
  httpError,
});
const { sendAdminWalletUpdatePage } = createAdminWalletUpdatePage({
  db,
  formatMinorUnits,
  decryptFundField,
  sendJson,
  httpError,
});
const { sendAdminUserLoginHistoryPage } = createAdminUserLoginHistoryPage({
  db,
  sendJson,
  httpError,
});
const { sendUserIpLogPage } = createUserIpLogPage({
  db,
  sendJson,
  httpError,
});
const {
  sendAdminWebsiteSettingsPage,
  handleSaveWebsiteSettings,
} = createAdminWebsiteSettingsPage({
  db,
  sendJson,
  httpError,
});
const {
  sendAdminNotificationsPage,
} = createAdminNotificationsPage({
  db,
});
const {
  sendAdminNotificationsSettingsPage,
  handleToggleNotificationChannel,
  handleSaveNotificationTemplate,
  listNotificationEvents,
} = createAdminNotificationsSettingsPage({ db, sendJson, httpError });
const {
  sendAdminSendBulkWhatsappPage,
} = createAdminSendBulkWhatsappPage({
  db,
  decryptMobile,
});
const {
  sendAdminSendBulkEmailPage,
} = createAdminSendBulkEmailPage({
  db,
});
const {
  sendAdminIncomingSmsPage,
} = createAdminIncomingSmsPage({
  db,
  decryptServiceConfig,
  formatMinorUnits,
});
const {
  sendAdminApiSettingPage,
} = createAdminApiSettingPage({
  db,
  httpError,
  sendJson,
});
const { sendFrontLandingPage, getWebsiteSettings } = createFrontLandingPage({
  db,
  sendJson,
});
const { sendUserWhatsappOtp, verifyUserWhatsappOtp } = createUserOtpAuth({
  db,
  normalizeIndianMobile,
  lookupMobile,
  encryptMobile,
  otpDigest,
  constantTimeEqual,
  allowRate,
  clientAddress,
  checkSameOrigin,
  readJson,
  sendJson,
  httpError,
  argon2,
  crypto,
  SESSION_DURATION_SECONDS,
  sessionCookie,
  sendNotificationEvent,
  sendWhatsappNotification,
  decryptServiceConfig,
  baileysWhatsappService,
  getClientIp,
  parseUserAgent,
  resolveLocationAsync,
});
const { sendUserSettingIpPage } = createUserSettingIpPage({ db, decryptMobile });
const { sendUserSettingCallbackPage } = createUserSettingCallbackPage({ db, decryptMobile });
const { sendSystemChartPage } = createSystemChartPage();
const { sendAdminDashboardPage } = createAdminDashboardPage({
  db,
  formatMinorUnits,
  sendJson,
  httpError,
});

// Initial PostgreSQL portal schema. Passwords stored exclusively as password hash.
// Monetary amounts stored in minor currency units as BIGINT (never floating point).
const DATABASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT,
    name TEXT,
    email TEXT,
    phone_ciphertext BYTEA,
    phone_lookup_hash TEXT,
    parent_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    address TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'pending')),
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_ciphertext BYTEA;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_lookup_hash TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS parent_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS pincode TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS state TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
  UPDATE users SET username = 'u' || substr(replace(id::text, '-', ''), 1, 12) WHERE username IS NULL;
  UPDATE users SET name = 'User' WHERE name IS NULL;
  ALTER TABLE users ALTER COLUMN username SET NOT NULL;
  ALTER TABLE users ALTER COLUMN name SET NOT NULL;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS business_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS api_token TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS api_token_hash TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS api_token_preview TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS callback_url TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type TEXT DEFAULT 'API';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'P2P';
  CREATE UNIQUE INDEX IF NOT EXISTS users_api_token_unique ON users (api_token) WHERE api_token IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS users_api_token_hash_unique ON users (api_token_hash) WHERE api_token_hash IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (lower(username));
  CREATE UNIQUE INDEX IF NOT EXISTS users_phone_lookup_unique ON users (phone_lookup_hash) WHERE phone_lookup_hash IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email)) WHERE email IS NOT NULL;
  CREATE INDEX IF NOT EXISTS users_parent_user_idx ON users (parent_user_id) WHERE parent_user_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS otp_challenges (
    phone_lookup_hash TEXT PRIMARY KEY,
    otp_hash BYTEA NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'signup',
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    consumed_at TIMESTAMPTZ
  );
  ALTER TABLE otp_challenges ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'signup';
  ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;

  CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash BYTEA NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
  );
  ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS impersonated_by UUID REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now();
  ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
  ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS closing_at TIMESTAMPTZ;
  ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS logout_reason TEXT;
  CREATE INDEX IF NOT EXISTS user_sessions_user_active_idx ON user_sessions (user_id, expires_at) WHERE revoked_at IS NULL;

  CREATE TABLE IF NOT EXISTS user_login_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    username TEXT NOT NULL,
    name TEXT,
    role TEXT,
    ip_address TEXT,
    user_agent TEXT,
    device_type TEXT,
    device_name TEXT,
    os_name TEXT,
    browser_name TEXT,
    browser_version TEXT,
    location TEXT,
    status TEXT NOT NULL DEFAULT 'success',
    failure_reason TEXT,
    session_token_hash BYTEA,
    login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    logout_at TIMESTAMPTZ,
    details JSONB
  );
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_user_id ON user_login_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_login_at ON user_login_logs(login_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_status ON user_login_logs(status);
  ALTER TABLE user_login_logs ADD COLUMN IF NOT EXISTS logout_reason TEXT;
  ALTER TABLE user_login_logs ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

  CREATE TABLE IF NOT EXISTS wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, currency),
    UNIQUE (id, user_id)
  );
  INSERT INTO wallets (user_id, currency)
    SELECT id, 'INR' FROM users WHERE role = 'user'
    ON CONFLICT (user_id, currency) DO NOTHING;

  CREATE TABLE IF NOT EXISTS wallet_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_id UUID NOT NULL,
    user_id UUID NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor <> 0),
    entry_type TEXT NOT NULL CHECK (entry_type IN ('credit', 'debit', 'refund', 'adjustment')),
    reference_type TEXT NOT NULL,
    reference_id UUID,
    idempotency_key TEXT NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (wallet_id, user_id) REFERENCES wallets(id, user_id) ON DELETE RESTRICT,
    UNIQUE (wallet_id, idempotency_key)
  );
  ALTER TABLE wallet_entries ADD COLUMN IF NOT EXISTS description TEXT;
  CREATE INDEX IF NOT EXISTS wallet_entries_user_created_idx ON wallet_entries (user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS wallet_fund_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    bank_code TEXT NOT NULL CHECK (bank_code IN ('axis')),
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('NEFT', 'RTGS', 'IMPS', 'UPI', 'Cash in Bank', 'Bank Transfer', 'Cash Deposit')),
    wallet_type TEXT NOT NULL DEFAULT 'Prepaid' CHECK (wallet_type IN ('Prepaid')),
    proof_mime TEXT CHECK (proof_mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
    proof_data BYTEA,
    source_account_ciphertext BYTEA,
    source_account_hash TEXT,
    transaction_id_ciphertext BYTEA,
    transaction_id_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    review_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at TIMESTAMPTZ,
    CHECK ((proof_data IS NULL) = (proof_mime IS NULL))
  );
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS source_account_ciphertext BYTEA;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS source_account_hash TEXT;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS transaction_id_ciphertext BYTEA;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS transaction_id_hash TEXT;
  CREATE INDEX IF NOT EXISTS wallet_fund_requests_user_created_idx ON wallet_fund_requests (user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS wallet_fund_requests_status_created_idx ON wallet_fund_requests (status, created_at DESC);
  CREATE INDEX IF NOT EXISTS wallet_fund_requests_account_hash_idx ON wallet_fund_requests (user_id, source_account_hash);
  CREATE INDEX IF NOT EXISTS wallet_fund_requests_transaction_hash_idx ON wallet_fund_requests (user_id, transaction_id_hash);

  CREATE TABLE IF NOT EXISTS admin_bank_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bank_name TEXT NOT NULL,
    branch_name TEXT,
    account_holder TEXT NOT NULL,
    account_number TEXT NOT NULL,
    ifsc_code TEXT NOT NULL,
    billing_info TEXT DEFAULT '24×7 Auto Billing',
    cash_deposit_charges NUMERIC(10,2) DEFAULT 0.00,
    upi_id TEXT,
    qr_image_url TEXT,
    bank_logo_url TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  ALTER TABLE wallet_fund_requests DROP CONSTRAINT IF EXISTS wallet_fund_requests_bank_code_check;
  ALTER TABLE wallet_fund_requests DROP CONSTRAINT IF EXISTS wallet_fund_requests_payment_mode_check;
  ALTER TABLE wallet_fund_requests ADD CONSTRAINT wallet_fund_requests_payment_mode_check
    CHECK (payment_mode IN ('NEFT', 'RTGS', 'IMPS', 'UPI', 'Cash in Bank', 'Bank Transfer', 'Cash Deposit'));
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS bank_account_id UUID REFERENCES admin_bank_accounts(id) ON DELETE SET NULL;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS bank_name TEXT;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS deposit_account TEXT;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS txn_date DATE;
  ALTER TABLE wallet_fund_requests ADD COLUMN IF NOT EXISTS user_remark TEXT;

  ALTER TABLE admin_bank_accounts ADD COLUMN IF NOT EXISTS logo_data BYTEA;
  ALTER TABLE admin_bank_accounts ADD COLUMN IF NOT EXISTS logo_mime TEXT;
  ALTER TABLE admin_bank_accounts ADD COLUMN IF NOT EXISTS qr_data BYTEA;
  ALTER TABLE admin_bank_accounts ADD COLUMN IF NOT EXISTS qr_mime TEXT;

  CREATE TABLE IF NOT EXISTS operator_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_name TEXT NOT NULL,
    service_type TEXT NOT NULL CHECK (service_type IN ('Mobile Recharge', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'Insurance', 'FASTag', 'Other')),
    operator_code TEXT NOT NULL,
    minimum_amount_minor BIGINT NOT NULL CHECK (minimum_amount_minor >= 0),
    maximum_amount_minor BIGINT NOT NULL CHECK (maximum_amount_minor > 0),
    stop_amounts_minor BIGINT[] NOT NULL DEFAULT '{}',
    operator_number_length SMALLINT CHECK (operator_number_length BETWEEN 1 AND 30),
    bill_payment_parameters JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'active',
    deleted_at TIMESTAMPTZ,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (maximum_amount_minor >= minimum_amount_minor)
  );
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS logo_data BYTEA;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS logo_mime TEXT;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS minimum_margin_percent NUMERIC(5,2) DEFAULT 0.00;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS maximum_margin_percent NUMERIC(5,2) DEFAULT 100.00;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS check_r_offer BOOLEAN DEFAULT false;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS heavy_refresh BOOLEAN DEFAULT false;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS edit_amount BOOLEAN DEFAULT false;
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS api_status TEXT DEFAULT 'active';
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS retail_status TEXT DEFAULT 'active';
  ALTER TABLE operator_definitions ADD COLUMN IF NOT EXISTS traffic_status TEXT DEFAULT 'START';
  CREATE UNIQUE INDEX IF NOT EXISTS operator_definitions_code_lower_unique ON operator_definitions (lower(operator_code));

  CREATE TABLE IF NOT EXISTS recharge_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_name TEXT NOT NULL,
    operator_code TEXT,
    circle_name TEXT NOT NULL DEFAULT 'All',
    category TEXT NOT NULL DEFAULT 'Popular',
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    validity TEXT DEFAULT '',
    data_benefit TEXT DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS recharge_plans_lookup_idx ON recharge_plans (lower(operator_name), lower(circle_name), is_active);

  CREATE TABLE IF NOT EXISTS b2c_margin_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id UUID REFERENCES operator_definitions(id) ON DELETE CASCADE,
    operator_name TEXT NOT NULL,
    service_type TEXT NOT NULL DEFAULT 'Mobile Recharge',
    amounts_spec TEXT NOT NULL DEFAULT '',
    margin_flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (margin_flat_minor >= 0),
    commission_percent NUMERIC(8,4) NOT NULL DEFAULT 0 CHECK (commission_percent >= 0 AND commission_percent <= 100),
    cashback_flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (cashback_flat_minor >= 0),
    cashback_percent NUMERIC(8,4) NOT NULL DEFAULT 0 CHECK (cashback_percent >= 0 AND cashback_percent <= 100),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS b2c_margin_rules_op_idx ON b2c_margin_rules (operator_id, is_active);
  CREATE INDEX IF NOT EXISTS b2c_margin_rules_op_name_idx ON b2c_margin_rules (lower(operator_name), is_active);

  CREATE UNIQUE INDEX IF NOT EXISTS wallet_fund_requests_txn_hash_unique ON wallet_fund_requests (transaction_id_hash) WHERE transaction_id_hash IS NOT NULL;

  CREATE TABLE IF NOT EXISTS incoming_sms_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender TEXT,
    raw_message TEXT NOT NULL,
    sim_slot TEXT DEFAULT '0',
    parsed_amount_minor BIGINT,
    parsed_utr TEXT,
    parsed_bank TEXT,
    match_status TEXT NOT NULL DEFAULT 'unmatched',
    matched_fund_request_id UUID REFERENCES wallet_fund_requests(id) ON DELETE SET NULL,
    matched_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    processed_at TIMESTAMPTZ,
    auto_approval_note TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS incoming_sms_logs_created_idx ON incoming_sms_logs (created_at DESC);
  CREATE INDEX IF NOT EXISTS incoming_sms_logs_utr_idx ON incoming_sms_logs (parsed_utr);
  CREATE INDEX IF NOT EXISTS incoming_sms_logs_status_idx ON incoming_sms_logs (match_status);

  CREATE TABLE IF NOT EXISTS buyer_margin_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    operator_id UUID NOT NULL REFERENCES operator_definitions(id) ON DELETE RESTRICT,
    api_name TEXT NOT NULL DEFAULT 'Recharge API',
    circle_name TEXT NOT NULL,
    amount_type TEXT NOT NULL CHECK (amount_type IN ('all', 'range', 'fixed')),
    amount_min_minor BIGINT,
    amount_max_minor BIGINT,
    commission_percent NUMERIC(7,4) NOT NULL CHECK (commission_percent BETWEEN 0 AND 100),
    required_min_roffer_minor BIGINT NOT NULL DEFAULT 0 CHECK (required_min_roffer_minor >= 0),
    limit_minor BIGINT NOT NULL DEFAULT 0 CHECK (limit_minor >= 0),
    limit_type TEXT NOT NULL DEFAULT 'daily' CHECK (limit_type IN ('daily', 'monthly', 'lifetime', 'unlimited')),
    with_gst BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT false,
    is_admin_approved BOOLEAN NOT NULL DEFAULT true,
    is_roffer TEXT NOT NULL DEFAULT 'all' CHECK (is_roffer IN ('all', 'roffer_only', 'no_roffer')),
    operator_code TEXT,
    limit_used_minor BIGINT NOT NULL DEFAULT 0 CHECK (limit_used_minor >= 0),
    margin_type TEXT NOT NULL DEFAULT 'percent',
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
      (amount_type = 'all' AND amount_min_minor IS NULL AND amount_max_minor IS NULL) OR
      (amount_type = 'range' AND amount_min_minor IS NOT NULL AND amount_min_minor >= 0 AND amount_max_minor >= amount_min_minor) OR
      (amount_type = 'fixed' AND amount_min_minor IS NOT NULL AND amount_min_minor >= 0 AND amount_max_minor = amount_min_minor)
    )
  );
  ALTER TABLE buyer_margin_settings ADD COLUMN IF NOT EXISTS margin_type TEXT NOT NULL DEFAULT 'percent';
  CREATE INDEX IF NOT EXISTS buyer_margin_user_created_idx ON buyer_margin_settings (user_id, created_at DESC) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS buyer_margin_user_active_idx ON buyer_margin_settings (user_id, is_active) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS recharge_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    mobile_ciphertext BYTEA NOT NULL,
    operator_code TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'processing', 'successful', 'failed', 'refunded')),
    idempotency_key TEXT NOT NULL,
    provider_reference TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, idempotency_key)
  );
  DROP INDEX IF EXISTS recharge_provider_reference_unique;
  CREATE INDEX IF NOT EXISTS recharge_provider_reference_idx ON recharge_orders (provider_reference) WHERE provider_reference IS NOT NULL;

  CREATE INDEX IF NOT EXISTS recharge_orders_user_created_idx ON recharge_orders (user_id, created_at DESC);
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS mobile_number TEXT;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS circle_name TEXT DEFAULT 'All';
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS operator_name TEXT;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS operator_id UUID REFERENCES operator_definitions(id) ON DELETE SET NULL;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS margin_minor BIGINT DEFAULT 0;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS cost_minor BIGINT DEFAULT 0;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS response_payload JSONB DEFAULT '{}'::jsonb;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS with_gst BOOLEAN DEFAULT false;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_status TEXT DEFAULT 'none';
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_reason TEXT DEFAULT '';
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_created_at TIMESTAMPTZ;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_resolved_at TIMESTAMPTZ;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_resolved_by UUID REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS dispute_resolution_note TEXT DEFAULT '';
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS callback_status TEXT DEFAULT 'none';
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS callback_attempts INT DEFAULT 0;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS callback_last_sent_at TIMESTAMPTZ;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS callback_response TEXT;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS buyer_margin_percent NUMERIC(8,4) DEFAULT 0;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS request_received_at TIMESTAMPTZ;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS response_at TIMESTAMPTZ;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS duration_ms INT;
  ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS admin_api_id UUID;

  CREATE INDEX IF NOT EXISTS idx_recharge_orders_operator_created ON recharge_orders (operator_id, created_at DESC) WHERE operator_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_recharge_orders_pending_api ON recharge_orders (admin_api_id) WHERE status IN ('pending', 'processing', 'in_process');
  CREATE INDEX IF NOT EXISTS idx_recharge_orders_status ON recharge_orders (status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_recharge_orders_mobile ON recharge_orders (mobile_number) WHERE mobile_number IS NOT NULL;

  CREATE TABLE IF NOT EXISTS recharge_disputes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES recharge_orders(id) ON DELETE CASCADE,
    buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    dispute_code TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
    resolution_note TEXT,
    resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS recharge_disputes_order_idx ON recharge_disputes (order_id);
  CREATE INDEX IF NOT EXISTS recharge_disputes_buyer_idx ON recharge_disputes (buyer_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS recharge_disputes_status_idx ON recharge_disputes (status, created_at DESC);

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id UUID,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx ON admin_audit_logs (created_at DESC);

  CREATE TABLE IF NOT EXISTS admin_service_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_key TEXT UNIQUE NOT NULL,
    is_enabled BOOLEAN DEFAULT false,
    config_ciphertext BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  UPDATE admin_service_settings SET is_enabled = true WHERE service_key = 'whatsapp' AND is_enabled = false;

  CREATE TABLE IF NOT EXISTS user_whitelisted_ips (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ip_address TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, ip_address)
  );
  CREATE INDEX IF NOT EXISTS user_whitelisted_ips_user_idx ON user_whitelisted_ips (user_id);
  UPDATE user_whitelisted_ips SET status = 'approved' WHERE status = 'active';

  CREATE TABLE IF NOT EXISTS buyer_gst_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month_year TEXT NOT NULL,
    topup_amount_minor BIGINT NOT NULL DEFAULT 0,
    taxable_amount_minor BIGINT NOT NULL DEFAULT 0,
    cgst_amount_minor BIGINT NOT NULL DEFAULT 0,
    sgst_amount_minor BIGINT NOT NULL DEFAULT 0,
    igst_amount_minor BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, month_year)
  );
  CREATE INDEX IF NOT EXISTS buyer_gst_invoices_user_idx ON buyer_gst_invoices (user_id, month_year);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS gst_number TEXT;

  CREATE TABLE IF NOT EXISTS user_login_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    username TEXT NOT NULL,
    name TEXT,
    role TEXT,
    ip_address TEXT,
    user_agent TEXT,
    device_type TEXT,
    device_name TEXT,
    os_name TEXT,
    browser_name TEXT,
    browser_version TEXT,
    location TEXT,
    status TEXT NOT NULL DEFAULT 'success',
    failure_reason TEXT,
    session_token_hash BYTEA,
    login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    logout_at TIMESTAMPTZ,
    details JSONB
  );
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_user_id ON user_login_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_login_at ON user_login_logs(login_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_login_logs_status ON user_login_logs(status);
  ALTER TABLE user_login_logs ADD COLUMN IF NOT EXISTS logout_reason TEXT;
  ALTER TABLE user_login_logs ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

  CREATE TABLE IF NOT EXISTS website_settings (
    id INT PRIMARY KEY DEFAULT 1,
    website_name TEXT NOT NULL DEFAULT 'Easy Recharge Solution',
    website_tagline TEXT DEFAULT 'India''s Leading B2B Multi-Recharge API Platform',
    logo_data BYTEA,
    logo_mime TEXT,
    logo_url TEXT,
    favicon_data BYTEA,
    favicon_mime TEXT,
    favicon_url TEXT,
    support_phone TEXT DEFAULT '+91 98765 43210',
    support_whatsapp TEXT DEFAULT '+91 98765 43210',
    support_email TEXT DEFAULT 'support@easyrechargesolution.com',
    office_address TEXT DEFAULT 'Cyber City, Tower B, Sector 62, Noida, Uttar Pradesh, India - 201309',
    working_hours TEXT DEFAULT '24x7 Customer & API Support',
    footer_about TEXT DEFAULT 'Empowering telecom retailers and API partners across India with lightning-fast multi-recharge services, unified prepaid wallet, and bank-grade APIs.',
    social_telegram TEXT DEFAULT 'https://t.me/easyrechargesolution',
    meta_title TEXT DEFAULT 'Easy Recharge Solution | B2B Multi-Recharge API Platform',
    meta_description TEXT DEFAULT 'Instant Mobile, DTH & Utility Recharge API Platform with 99.99% uptime.',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  INSERT INTO website_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS news_ticker TEXT DEFAULT 'Welcome to Easy Recharge Solution! Fast automated recharge execution and 24x7 real-time settlement.';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS news_ticker_enabled BOOLEAN DEFAULT TRUE;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_banner_enabled BOOLEAN DEFAULT TRUE;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_banner_data BYTEA;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_banner_mime TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_banner_url TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_side_image_data BYTEA;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_side_image_mime TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_side_image_enabled BOOLEAN DEFAULT TRUE;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_popup_enabled BOOLEAN DEFAULT TRUE;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_popup_image_data BYTEA;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_popup_image_mime TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS login_popup_link TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_popup_enabled BOOLEAN DEFAULT TRUE;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_popup_image_data BYTEA;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_popup_image_mime TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_popup_link TEXT;
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS dashboard_popup_frequency TEXT DEFAULT 'session';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS whatsapp_group_id TEXT DEFAULT '';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS whatsapp_group_no TEXT DEFAULT '';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_facebook TEXT DEFAULT '';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_youtube TEXT DEFAULT '';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_instagram TEXT DEFAULT '';
  ALTER TABLE website_settings ADD COLUMN IF NOT EXISTS social_whatsapp_channel TEXT DEFAULT '';
  UPDATE website_settings SET login_popup_enabled = TRUE WHERE login_popup_image_data IS NOT NULL AND login_popup_enabled IS NOT TRUE;
  UPDATE website_settings SET dashboard_popup_enabled = TRUE WHERE dashboard_popup_image_data IS NOT NULL AND dashboard_popup_enabled IS NOT TRUE;

  CREATE TABLE IF NOT EXISTS admin_notification_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    recipient_type TEXT NOT NULL DEFAULT 'user' CHECK (recipient_type IN ('user', 'admin')),
    whatsapp_enabled BOOLEAN NOT NULL DEFAULT true,
    email_enabled BOOLEAN NOT NULL DEFAULT true,
    sms_enabled BOOLEAN NOT NULL DEFAULT true,
    whatsapp_template TEXT NOT NULL DEFAULT '',
    sms_template TEXT NOT NULL DEFAULT '',
    email_subject TEXT NOT NULL DEFAULT '',
    email_template TEXT NOT NULL DEFAULT '',
    allowed_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_admin_notification_templates_key ON admin_notification_templates(event_key);
  CREATE INDEX IF NOT EXISTS idx_admin_notification_templates_sort ON admin_notification_templates(sort_order);
  ALTER TABLE admin_notification_templates ADD COLUMN IF NOT EXISTS sms_enabled BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE admin_notification_templates ADD COLUMN IF NOT EXISTS sms_template TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS kyc_status TEXT NOT NULL DEFAULT 'not_submitted';

  CREATE TABLE IF NOT EXISTS user_kyc (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gst_number TEXT,
    aadhar_number TEXT NOT NULL,
    aadhar_front_data TEXT NOT NULL,
    aadhar_back_data TEXT NOT NULL,
    pan_number TEXT NOT NULL,
    pan_card_data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    rejection_reason TEXT,
    reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT user_kyc_user_unique UNIQUE (user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_user_kyc_status ON user_kyc(status, submitted_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_kyc_user_id ON user_kyc(user_id);

  CREATE TABLE IF NOT EXISTS user_sent_msg_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    user_name TEXT,
    recipient TEXT NOT NULL,
    msg_type TEXT NOT NULL,
    platform TEXT NOT NULL,
    content TEXT NOT NULL,
    subject TEXT,
    status TEXT DEFAULT 'sent',
    response_payload JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_user_sent_msg_logs_created_at ON user_sent_msg_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_sent_msg_logs_user_id ON user_sent_msg_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_sent_msg_logs_platform ON user_sent_msg_logs(platform);
  CREATE INDEX IF NOT EXISTS idx_user_sent_msg_logs_msg_type ON user_sent_msg_logs(msg_type);


  CREATE TABLE IF NOT EXISTS developer_api_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    developer_name TEXT DEFAULT '',
    service_type TEXT DEFAULT 'Mobile Recharge',
    description TEXT DEFAULT '',
    is_active BOOLEAN DEFAULT true,
    required_parameters JSONB NOT NULL DEFAULT '[]'::jsonb,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_developer_api_templates_active ON developer_api_templates (is_active, name);
`;

async function enforceSupabaseSecurityHardening(client) {
  // Enforce Row-Level Security on all public tables and revoke public API roles (anon, authenticated)
  // to protect against unauthorized Supabase PostgREST access (Supabase Security Advisor)
  await client.query(`
    DO $$
    DECLARE
      r RECORD;
    BEGIN
      FOR r IN (
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public' AND NOT rowsecurity
        ORDER BY tablename
      ) LOOP
        EXECUTE 'ALTER TABLE public.' || quote_ident(r.tablename) || ' ENABLE ROW LEVEL SECURITY;';
      END LOOP;

      REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM PUBLIC;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM PUBLIC;

      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
        REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM anon;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM anon;
      END IF;

      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;
        REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM authenticated;
      END IF;

      EXECUTE 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ' || quote_ident(current_user);
    END $$;
  `);
}

async function initializeDatabase() {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl) {
    throw new Error('DATABASE_URL or SUPABASE_DB_URL is not set. Please set the Supabase PostgreSQL Connection String in the .env file.');
  }
  if (!/^[a-f0-9]{64}$/i.test(APP_SECRET)) {
    throw new Error('APP_SECRET must be configured as a 32-byte hex secret (64 hex characters).');
  }
  const MAX_INIT_ATTEMPTS = 4;
  for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt += 1) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(789456123)');
      await client.query(DATABASE_SCHEMA);
      await seedNotificationTemplates(client);
      await seedDeveloperApiTemplates(client);
      await enforceSupabaseSecurityHardening(client);
      await client.query('COMMIT');
      break;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      const isDeadlock = error && (error.code === '40P01' || /deadlock detected/i.test(String(error.message || '')));
      if (isDeadlock && attempt < MAX_INIT_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }
  await migratePlaintextApiTokens();
  await applyStoredProcedureSecurityPatch();
  await bootstrapAdmin();
  await seedPlanApiConfig();
  await seedDefaultRechargePlans(db).catch((err) => console.warn('[Recharge Plans Seed Warning]', err.message));
  await ensureB2cReferralSchema(db).catch((err) => console.warn('[B2C Referral Init Warning]', err.message));
  await ensureShoppingProductsSchema(db).catch((err) => console.warn('[Shopping Schema Init Warning]', err.message));
}

async function migratePlaintextApiTokens() {
  try {
    const res = await db.query('SELECT id, api_token FROM users WHERE api_token IS NOT NULL');
    for (const row of res.rows || []) {
      const raw = String(row.api_token || '').trim();
      if (!raw) continue;
      const tokenHash = hashApiToken(raw);
      const tokenPreview = maskApiToken(raw);
      await db.query(
        `UPDATE users
         SET api_token = NULL,
             api_token_hash = COALESCE(api_token_hash, $2),
             api_token_preview = COALESCE(api_token_preview, $3),
             updated_at = now()
         WHERE id = $1`,
        [row.id, tokenHash, tokenPreview],
      );
    }
  } catch (err) {
    console.warn('[API Token Migration Warning]:', err.message);
  }
}

async function applyStoredProcedureSecurityPatch() {
  try {
    await db.query(`
      CREATE OR REPLACE FUNCTION sp_recharge_pre_debit(
        p_buyer_id uuid,
        p_amount_minor bigint,
        p_ref_id text,
        p_mobile_number text,
        p_is_separate boolean
      )
      RETURNS TABLE (
        ok boolean,
        error_code text,
        error_message text,
        wallet_id uuid,
        post_debit_balance bigint
      )
      LANGUAGE plpgsql
      AS $fn$
      DECLARE
        v_wallet wallets%ROWTYPE;
        v_cur_bal bigint;
        v_post_bal bigint;
        v_entry_id uuid;
      BEGIN
        IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
          RETURN QUERY SELECT false, 'ERR_INVALID_AMOUNT', 'Invalid recharge amount.', NULL::uuid, 0::bigint;
          RETURN;
        END IF;

        IF p_ref_id IS NULL OR length(btrim(p_ref_id)) = 0 THEN
          RETURN QUERY SELECT false, 'ERR_INVALID_REF_ID', 'Transaction reference ID is required.', NULL::uuid, 0::bigint;
          RETURN;
        END IF;

        SELECT * INTO v_wallet
        FROM wallets
        WHERE user_id = p_buyer_id AND currency = 'INR'
        FOR UPDATE;

        IF NOT FOUND THEN
          RETURN QUERY SELECT false, 'ERR_WALLET_NOT_FOUND', 'Wallet account not found.', NULL::uuid, 0::bigint;
          RETURN;
        END IF;

        IF p_is_separate THEN
          v_cur_bal := COALESCE(v_wallet.buyer_balance_minor, 0);
        ELSE
          v_cur_bal := COALESCE(v_wallet.balance_minor, 0);
        END IF;

        IF EXISTS (
          SELECT 1 FROM recharge_orders
          WHERE user_id = p_buyer_id AND idempotency_key = p_ref_id
        ) OR EXISTS (
          SELECT 1 FROM wallet_entries
          WHERE wallet_id = v_wallet.id AND idempotency_key = 'rech_deb_' || p_ref_id
        ) THEN
          RETURN QUERY SELECT false, 'DUPLICATE_REF_ID', 'Duplicate transaction reference id', v_wallet.id, v_cur_bal;
          RETURN;
        END IF;

        IF v_cur_bal < p_amount_minor THEN
          RETURN QUERY SELECT false, '128',
            CASE WHEN p_is_separate THEN 'FAILED- Insufficient Fund in Buyer Wallet' ELSE 'FAILED- Insufficient Fund' END,
            v_wallet.id, v_cur_bal;
          RETURN;
        END IF;

        v_post_bal := v_cur_bal - p_amount_minor;

        INSERT INTO wallet_entries (
          wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
        ) VALUES (
          v_wallet.id, p_buyer_id, p_amount_minor, 'debit', 'recharge_order', 'rech_deb_' || p_ref_id, 'Recharge Debit: ' || p_mobile_number
        )
        ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_entry_id;

        IF v_entry_id IS NULL THEN
          RETURN QUERY SELECT false, 'DUPLICATE_REF_ID', 'Duplicate transaction reference id', v_wallet.id, v_cur_bal;
          RETURN;
        END IF;

        IF p_is_separate THEN
          UPDATE wallets
          SET buyer_balance_minor = v_post_bal,
              balance_minor = GREATEST(0, balance_minor - p_amount_minor),
              updated_at = now()
          WHERE id = v_wallet.id;
        ELSE
          UPDATE wallets
          SET balance_minor = v_post_bal,
              buyer_balance_minor = v_post_bal,
              updated_at = now()
          WHERE id = v_wallet.id;
        END IF;

        RETURN QUERY SELECT true, '0', 'Pre-debit successful', v_wallet.id, v_post_bal;
      END;
      $fn$;
      REVOKE ALL ON FUNCTION sp_recharge_pre_debit(uuid, bigint, text, text, boolean) FROM PUBLIC;
      DO $perm$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          REVOKE ALL ON FUNCTION sp_recharge_pre_debit(uuid, bigint, text, text, boolean) FROM anon;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          REVOKE ALL ON FUNCTION sp_recharge_pre_debit(uuid, bigint, text, text, boolean) FROM authenticated;
        END IF;
        EXECUTE 'GRANT EXECUTE ON FUNCTION sp_recharge_pre_debit(uuid, bigint, text, text, boolean) TO ' || quote_ident(current_user);
      END $perm$;
    `);
  } catch (err) {
    console.warn('[SP Patch Warning]:', err.message);
  }
}

function deriveKey(purpose) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(APP_SECRET, 'hex'), Buffer.alloc(0), Buffer.from(`exchange:${purpose}`), 32));
}

async function bootstrapAdmin() {
  const bootstrapPassword = ADMIN_BOOTSTRAP_PASSWORD;
  ADMIN_BOOTSTRAP_PASSWORD = undefined;
  delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!bootstrapPassword) return;
  const existing = await db.query("SELECT id FROM users WHERE lower(username) = 'admin'");
  if (existing.rowCount) return;
  const hash = await argon2.hash(bootstrapPassword, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  await db.query(
    "INSERT INTO users (username, name, password_hash, role) VALUES ('admin', 'Administrator', $1, 'admin') ON CONFLICT DO NOTHING",
    [hash],
  );
  console.log('Initial admin account created.');
}

function parsePort(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT value must be an integer between 1 and 65535.');
  }
  return port;
}

// 2) Shared response and security headers. Untrusted HTML never rendered in JSON responses.
function redirectTo(response, location, statusCode = 302) {
  response.writeHead(statusCode, {
    location,
    'cache-control': 'no-store',
  });
  response.end();
}

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none';",
    ...extraHeaders,
  });
  response.end(body);
}

function readJson(request, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const contentType = String(request.headers['content-type'] || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();

    if (contentType !== 'application/json') {
      reject(Object.assign(new Error('Content-Type must be application/json.'), { statusCode: 415 }));
      request.resume();
      return;
    }

    const declaredLength = Number(request.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      reject(Object.assign(new Error('Request size exceeds allowed limit.'), { statusCode: 413 }));
      request.resume();
      return;
    }

    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request size exceeds allowed limit.'), { statusCode: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          reject(Object.assign(new Error('Valid JSON object is expected.'), { statusCode: 400 }));
          return;
        }
        resolve(value);
      } catch {
        reject(Object.assign(new Error('Malformed JSON payload.'), { statusCode: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function readWebhookPayload(request, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request size exceeds allowed limit.'), { statusCode: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const rawText = Buffer.concat(chunks).toString('utf8');
      const cType = String(request.headers['content-type'] || '').toLowerCase();
      if (cType.includes('application/json') || (rawText.trim().startsWith('{') && rawText.trim().endsWith('}'))) {
        try {
          const parsed = JSON.parse(rawText);
          resolve(parsed && typeof parsed === 'object' ? parsed : { message: rawText });
          return;
        } catch (_) {}
      }
      if (rawText.includes('=')) {
        try {
          const sp = new URLSearchParams(rawText);
          const obj = Object.fromEntries(sp.entries());
          resolve(obj);
          return;
        } catch (_) {}
      }
      resolve({ message: rawText });
    });
    request.on('error', reject);
  });
}

function httpError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function normalizeIndianMobile(value) {
  const digits = String(value || '').replace(/[\s()-]/g, '');
  const normalized = /^\d{10}$/.test(digits) ? `+91${digits}` : digits.startsWith('91') && digits.length === 12 ? `+${digits}` : digits;
  if (!/^\+91[6-9]\d{9}$/.test(normalized)) throw httpError('Please enter a valid 10-digit Indian mobile number.', 400);
  return normalized;
}

function lookupMobile(mobile) {
  return crypto.createHmac('sha256', deriveKey('mobile-lookup')).update(mobile).digest('hex');
}

function lookupEmail(email) {
  return crypto.createHmac('sha256', deriveKey('email-lookup')).update(String(email || '').trim().toLowerCase()).digest('hex');
}

function encryptMobile(mobile) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey('mobile-encryption'), iv);
  const ciphertext = Buffer.concat([cipher.update(mobile, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptMobile(data) {
  if (!data) return '';
  const bytes = Buffer.from(data);
  if (bytes.length < 29) throw new Error('Stored mobile value is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey('mobile-encryption'), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

function encryptFundProof(data) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey('fund-proof-encryption'), iv);
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptFundProof(data) {
  const bytes = Buffer.from(data);
  if (bytes.length < 29) throw new Error('Stored fund proof is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey('fund-proof-encryption'), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

function encryptFundField(value, fieldName) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(`fund-request-${fieldName}`), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptFundField(data, fieldName) {
  const bytes = Buffer.from(data);
  if (bytes.length < 29) throw new Error('Stored fund request value is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(`fund-request-${fieldName}`), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

function fundFieldHash(fieldName, normalizedValue) {
  return crypto.createHmac('sha256', deriveKey('fund-request-search'))
    .update(`${fieldName}:${normalizedValue}`).digest('hex');
}

function otpDigest(phoneHash, otp, purpose = 'signup') {
  return crypto.createHmac('sha256', deriveKey('otp')).update(`${purpose}:${phoneHash}:${otp}`).digest();
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function allowRate(key, limit, windowMs) {
  return redisService.allowRate(key, limit, windowMs);
}

function clientAddress(request) {
  return request.socket.remoteAddress || 'unknown';
}

function checkSameOrigin(request) {
  const origin = request.headers.origin;
  if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) {
    throw httpError('This request was not allowed.', 403);
  }
}

async function requestWhatsappOtp(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request);
  const mobile = normalizeIndianMobile(input.mobile || input.whatsapp);
  const phoneHash = lookupMobile(mobile);

  if (!(await allowRate(`otp-wa:${phoneHash}`, 6, 60 * 60_000))) {
    throw httpError('Too many OTP requests; please try again after 1 minute.', 429);
  }

  const userId = mobile.slice(-10);
  const existing = await db.query('SELECT 1 FROM users WHERE lower(username) = lower($1) OR phone_lookup_hash = $2', [userId, phoneHash]);
  if (existing.rowCount) {
    throw httpError('This WhatsApp number (User ID: ' + userId + ') is already registered. Please login or use a different number.', 409);
  }

  const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const saved = await db.query(
    `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
     VALUES ($1, $2, 'signup_whatsapp', now() + interval '5 minutes', 0, now(), NULL)
     ON CONFLICT (phone_lookup_hash) DO UPDATE SET
       otp_hash = EXCLUDED.otp_hash, purpose = 'signup_whatsapp', expires_at = EXCLUDED.expires_at, attempts = 0,
       sent_at = now(), consumed_at = NULL
     WHERE otp_challenges.sent_at < now() - interval '30 seconds'
     RETURNING phone_lookup_hash`,
    [phoneHash, otpDigest(phoneHash, otp, 'signup_whatsapp')],
  );
  if (!saved.rowCount) {
    throw httpError('Please wait 30 seconds before requesting OTP again.', 429);
  }

  // Send WhatsApp OTP strictly to WhatsApp number (never to email)
  let waSent = false;
  let waError = null;
  try {
    const waResult = await sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'signup_otp',
      params: {
        name: input.name || input.businessName || 'User',
        otp,
        expiry_minutes: 5,
      },
      recipientMobile: mobile,
    });
    waSent = Boolean(waResult?.whatsapp?.sent);
    if (!waSent && waResult?.whatsapp?.error) {
      waError = waResult.whatsapp.error;
    }
  } catch (err) {
    console.warn('[Signup WhatsApp OTP Event Error]:', err.message);
    waError = err.message;
  }

  if (!waSent) {
    const waMsg = `Recharge Portal Verification OTP: ${otp}\n\nYour WhatsApp OTP for new account registration is ${otp}. Valid for 5 minutes. Do not share with anyone.`;
    const waFallback = await sendWhatsappNotification({
      db,
      decryptServiceConfig,
      toNumber: mobile,
      message: waMsg,
    }).catch((fErr) => ({ sent: false, error: fErr.message }));
    waSent = Boolean(waFallback?.sent);
    if (!waSent && waFallback?.error) {
      waError = waFallback.error;
    }
  }

  if (!waSent) {
    const waStatus = baileysWhatsappService.getStatus();
    const reason = !waStatus.isConnected
      ? 'WhatsApp Service is currently not connected. Please connect WhatsApp in Admin Service Settings or use Email OTP.'
      : (waError || 'Failed to deliver OTP to WhatsApp. Please verify your WhatsApp number or use Email OTP.');
    throw httpError(reason, 503);
  }

  sendJson(response, 200, {
    ok: true,
    message: 'OTP sent successfully on WhatsApp.',
    whatsappSent: true,
  });
}

// Alias requestOtp to requestWhatsappOtp for backward compatibility
const requestOtp = requestWhatsappOtp;

async function requestEmailOtp(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request);
  const email = String(input.email || '').trim().toLowerCase();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw httpError('Please enter a valid email address.', 400);
  }

  const emailHash = lookupEmail(email);

  if (!(await allowRate(`otp-email:${emailHash}`, 6, 60 * 60_000))) {
    throw httpError('Too many Email OTP requests; please try again after 1 minute.', 429);
  }

  const existing = await db.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
  if (existing.rowCount) {
    throw httpError('This email is already associated with an account.', 409);
  }

  const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const saved = await db.query(
    `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
     VALUES ($1, $2, 'signup_email', now() + interval '5 minutes', 0, now(), NULL)
     ON CONFLICT (phone_lookup_hash) DO UPDATE SET
       otp_hash = EXCLUDED.otp_hash, purpose = 'signup_email', expires_at = EXCLUDED.expires_at, attempts = 0,
       sent_at = now(), consumed_at = NULL
     WHERE otp_challenges.sent_at < now() - interval '30 seconds'
     RETURNING phone_lookup_hash`,
    [emailHash, otpDigest(emailHash, otp, 'signup_email')],
  );
  if (!saved.rowCount) {
    throw httpError('Please wait 30 seconds before requesting OTP again.', 429);
  }

  // Send Email OTP strictly to Email inbox (NEVER to WhatsApp)
  let emailSent = false;
  try {
    const notifRes = await sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'signup_otp',
      params: {
        name: input.name || input.businessName || 'User',
        otp,
        expiry_minutes: 5,
      },
      recipientEmail: email,
    });
    emailSent = Boolean(notifRes?.email?.sent);
  } catch (err) {
    console.warn('[Signup Email OTP Event Error]:', err.message);
  }

  // Fallback to direct SMTP if template not sent
  if (!emailSent) {
    try {
      const emailRes = await sendEmailNotification({
        db,
        decryptServiceConfig,
        toEmail: email,
        subject: 'Your Verification Code',
        text: `Your One-Time Password (OTP) is ${otp}.`,
        html: `Your One-Time Password (OTP) is ${otp}.\n<div style="font-size:28px; font-weight:bold;">\n  ${otp}\n</div>`,
      });
      emailSent = Boolean(emailRes.sent);
    } catch (mailErr) {
      console.warn('Failed to send OTP via SMTP:', mailErr.message);
    }
  }

  sendJson(response, 200, {
    ok: true,
    message: emailSent ? 'Email OTP has been sent to your email.' : 'Email OTP sent successfully.',
    emailSent,
  });
}

async function requestPasswordResetOtp(request, response) {
  checkSameOrigin(request);
  const address = clientAddress(request);
  if (!(await allowRate(`reset-otp:${address}`, 5, 60 * 60_000))) throw httpError('Too many OTP requests; please try again later.', 429);

  const input = await readJson(request);
  const mobile = normalizeIndianMobile(input.mobile);
  const phoneHash = lookupMobile(mobile);
  const existing = await db.query("SELECT 1 FROM users WHERE phone_lookup_hash = $1 AND role = 'user' AND status = 'active'", [phoneHash]);
  if (!existing.rowCount) {
    sendJson(response, 200, { message: 'If an active account exists for this mobile number, an OTP has been dispatched.' });
    return;
  }

  const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const saved = await db.query(
    `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
     VALUES ($1, $2, 'password_reset', now() + interval '5 minutes', 0, now(), NULL)
     ON CONFLICT (phone_lookup_hash) DO UPDATE SET
       otp_hash = EXCLUDED.otp_hash, purpose = 'password_reset', expires_at = EXCLUDED.expires_at,
       attempts = 0, sent_at = now(), consumed_at = NULL
     WHERE otp_challenges.sent_at < now() - interval '60 seconds'
     RETURNING phone_lookup_hash`,
    [phoneHash, otpDigest(phoneHash, otp, 'password_reset')],
  );
  if (!saved.rowCount) throw httpError('Please wait 60 seconds before requesting OTP again for this number.', 429);

  // Send Password Reset notification (WhatsApp & Email)
  try {
    const userRes = await db.query(
      "SELECT name, username, email FROM users WHERE phone_lookup_hash = $1 AND role = 'user' AND status = 'active' LIMIT 1",
      [phoneHash]
    );
    const uName = userRes.rows[0]?.name || userRes.rows[0]?.username || 'User';
    const uEmail = userRes.rows[0]?.email;
    const requestHost = request.headers['x-forwarded-host'] || request.headers.host || 'easyrechargesolution.com';
    const requestProto = request.headers['x-forwarded-proto'] || (IS_PRODUCTION ? 'https' : 'http');
    const resetUrl = `${requestProto}://${requestHost}/auth/reset-password`;

    const resetNotif = await sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'forgot_password',
      params: {
        name: uName,
        reset_otp: otp,
        reset_url: resetUrl,
        expiry_minutes: 5,
      },
      recipientMobile: mobile,
      recipientEmail: uEmail || undefined,
    });

    if (!resetNotif?.whatsapp?.sent && !resetNotif?.whatsapp?.disabled) {
      const waMsg = `Recharge Portal Password Reset OTP: ${otp}\n\nThis OTP is valid for 5 minutes. Do not share with anyone.`;
      await sendWhatsappNotification({
        db,
        decryptServiceConfig,
        toNumber: mobile,
        message: waMsg,
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[Password Reset Notification Error]', err.message);
  }

  sendJson(response, 200, {
    message: 'If an active account exists for this mobile number, an OTP has been dispatched.',
  });
}

async function resetPassword(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request);
  const mobile = normalizeIndianMobile(input.mobile);
  const phoneHash = lookupMobile(mobile);
  const otp = String(input.otp || '');
  const password = String(input.password || '');
  if (!/^\d{6}$/.test(otp)) {
    throw httpError('OTP must be exactly 6 digits.', 400);
  }
  if (!password || password.length < 6 || password.length > 128) {
    throw httpError('Password must be between 6 and 128 characters (letters, numbers, and symbols allowed).', 400);
  }
  const address = clientAddress(request);
  if (!(await allowRate(`reset:${address}:${phoneHash}`, 10, 15 * 60_000))) throw httpError('Too many reset attempts; please try again after 15 minutes.', 429);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const challenge = await client.query(
      `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
       WHERE phone_lookup_hash = $1 FOR UPDATE`,
      [phoneHash],
    );
    const row = challenge.rows[0];
    if (!row || row.purpose !== 'password_reset' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
      throw httpError('Invalid or expired OTP.', 400);
    }
    if (!constantTimeEqual(row.otp_hash, otpDigest(phoneHash, otp, 'password_reset'))) {
      await client.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [phoneHash]);
      await client.query('COMMIT');
      throw httpError('Invalid or expired OTP.', 400);
    }

    const account = await client.query("SELECT id FROM users WHERE phone_lookup_hash = $1 AND role = 'user' AND status = 'active' FOR UPDATE", [phoneHash]);
    if (!account.rowCount) throw httpError('Invalid or expired OTP.', 400);
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    await client.query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2', [passwordHash, account.rows[0].id]);
    await client.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [account.rows[0].id]);
    await client.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [phoneHash]);
    await client.query('COMMIT');

    // Send change_password notification (WhatsApp & Email)
    try {
      const uRes = await db.query(
        'SELECT name, username, email, phone_ciphertext FROM users WHERE id = $1',
        [account.rows[0].id]
      );
      if (uRes.rowCount > 0) {
        const u = uRes.rows[0];
        let uMobile = mobile;
        if (u.phone_ciphertext && typeof decryptMobile === 'function') {
          try { uMobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
        }
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'change_password',
          params: {
            name: u.name || u.username,
            username: u.username,
            date_time: new Date().toLocaleString('en-IN'),
          },
          recipientMobile: uMobile || undefined,
          recipientEmail: u.email || undefined,
        }).catch(() => {});
      }
    } catch (_) {}

    sendJson(response, 200, { message: 'Password updated successfully. Please login with your new password.' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function registerUser(request, response) {
  checkSameOrigin(request);
  if (!(await allowRate(`signup:${clientAddress(request)}`, 15, 60 * 60_000))) throw httpError('Too many registration attempts; please try again later.', 429);

  const input = await readJson(request);
  const businessName = String(input.companyName || input.businessName || input.name || '').trim();
  if (businessName.length < 2 || businessName.length > 150) throw httpError('Company Name / Store Name must be between 2 and 150 characters.', 400);

  const mobile = normalizeIndianMobile(input.mobile || input.whatsapp);
  const phoneHash = lookupMobile(mobile);
  const email = String(input.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw httpError('Please enter a valid email address.', 400);
  }
  const emailHash = lookupEmail(email);

  const pincode = String(input.pincode || '').trim().replace(/\D/g, '');
  if (pincode.length !== 6) {
    throw httpError('Please enter a valid 6-digit pincode.', 400);
  }

  const address = String(input.address || '').trim();
  if (address.length < 3) {
    throw httpError('Please enter your complete address as per GST / registration.', 400);
  }

  const state = String(input.state || '').trim();
  const city = String(input.city || '').trim();
  if (!state || !city) {
    throw httpError('State and City are required.', 400);
  }

  const waOtp = String(input.whatsappOtp || input.otp || '').trim();
  const emailOtp = String(input.emailOtp || '').trim();

  if (!/^\d{6}$/.test(waOtp)) throw httpError('Please enter the 6-digit WhatsApp OTP.', 400);
  if (!/^\d{6}$/.test(emailOtp)) throw httpError('Please enter the 6-digit Email OTP.', 400);

  const client = await db.connect();
  let credentials;
  try {
    await client.query('BEGIN');

    // 1. Verify WhatsApp OTP
    const waChallenge = await client.query(
      `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
       WHERE phone_lookup_hash = $1 FOR UPDATE`,
      [phoneHash],
    );
    const waRow = waChallenge.rows[0];
    if (!waRow || !['signup_whatsapp', 'signup'].includes(waRow.purpose) || waRow.consumed_at || new Date(waRow.expires_at) <= new Date()) {
      throw httpError('WhatsApp OTP expired; please request a new OTP.', 400);
    }
    if (waRow.attempts >= 5) throw httpError('WhatsApp OTP attempt limit exceeded; please request a new OTP.', 429);
    if (!constantTimeEqual(waRow.otp_hash, otpDigest(phoneHash, waOtp, waRow.purpose))) {
      await client.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [phoneHash]);
      await client.query('COMMIT');
      throw httpError('Invalid WhatsApp OTP.', 400);
    }

    // 2. Verify Email OTP
    const emailChallenge = await client.query(
      `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
       WHERE phone_lookup_hash = $1 FOR UPDATE`,
      [emailHash],
    );
    const emailRow = emailChallenge.rows[0];
    if (!emailRow || emailRow.purpose !== 'signup_email' || emailRow.consumed_at || new Date(emailRow.expires_at) <= new Date()) {
      throw httpError('Email OTP expired; please request a new OTP.', 400);
    }
    if (emailRow.attempts >= 5) throw httpError('Email OTP attempt limit exceeded; please request a new OTP.', 429);
    if (!constantTimeEqual(emailRow.otp_hash, otpDigest(emailHash, emailOtp, 'signup_email'))) {
      await client.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [emailHash]);
      await client.query('COMMIT');
      throw httpError('Invalid Email OTP.', 400);
    }

    // 3. Duplicate checks
    const userId = mobile.slice(-10);
    const existingPhone = await client.query('SELECT 1 FROM users WHERE lower(username) = lower($1) OR phone_lookup_hash = $2', [userId, phoneHash]);
    if (existingPhone.rowCount) throw httpError('This WhatsApp number (User ID: ' + userId + ') is already registered. Please login.', 409);

    const existingEmail = await client.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
    if (existingEmail.rowCount) throw httpError('This email is already associated with an account.', 409);

    // Strong password generated with letters, numbers, and special symbols
    const generateStrongPassword = (length = 10) => {
      const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
      const lower = 'abcdefghijkmnpqrstuvwxyz';
      const digits = '23456789';
      const symbols = '@#$&!';
      const all = upper + lower + digits + symbols;
      const pwdChars = [
        upper[crypto.randomInt(0, upper.length)],
        lower[crypto.randomInt(0, lower.length)],
        digits[crypto.randomInt(0, digits.length)],
        symbols[crypto.randomInt(0, symbols.length)],
      ];
      while (pwdChars.length < length) {
        pwdChars.push(all[crypto.randomInt(0, all.length)]);
      }
      return pwdChars.sort(() => crypto.randomInt(-1, 2)).join('');
    };
    const password = generateStrongPassword(10);
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });

    const created = await client.query(
      `INSERT INTO users (username, name, business_name, email, phone_ciphertext, phone_lookup_hash, address, pincode, state, city, password_hash, role, user_type, account_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'user', 'USER', 'P2P', 'active') RETURNING id`,
      [userId, businessName, businessName, email, encryptMobile(mobile), phoneHash, address, pincode, state, city, passwordHash],
    );

    await client.query("INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR')", [created.rows[0].id]);
    await client.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash IN ($1, $2)', [phoneHash, emailHash]);
    await client.query('COMMIT');
    credentials = { userId, password, businessName, email, mobile, address, pincode, state, city };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  // Send Welcome Message via Notification Template & Credentials dispatch
  const requestHost = request.headers['x-forwarded-host'] || request.headers.host || 'easyrechargesolution.com';
  const requestProto = request.headers['x-forwarded-proto'] || (IS_PRODUCTION ? 'https' : 'http');
  const loginUrl = `${requestProto}://${requestHost}/admin/login`;

  try {
    await sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'welcome_msg_signup',
      params: {
        name: credentials.businessName,
        username: credentials.userId,
        login_url: loginUrl,
      },
      recipientMobile: credentials.mobile,
      recipientEmail: credentials.email,
    });
  } catch (notifErr) {
    console.warn('[Welcome Notification Error]:', notifErr.message);
  }

  try {
    const welcomeWaMsg =
      `🎉 *Welcome to Recharge Portal!*\n\n` +
      `Your account has been created successfully.\n\n` +
      `🏢 *Company Name:* ${credentials.businessName}\n` +
      `👤 *User ID (Mobile):* ${credentials.userId}\n` +
      `🔑 *Password:* ${credentials.password}\n` +
      `📍 *Address:* ${credentials.address}, ${credentials.city}, ${credentials.state} - ${credentials.pincode}\n\n` +
      `🌐 *Login URL:* ${loginUrl}\n\n` +
      `User ID is your registered mobile number. Please keep your password confidential.`;

    await sendWhatsappNotification({
      db,
      decryptServiceConfig,
      toNumber: credentials.mobile,
      message: welcomeWaMsg,
    });
  } catch (waErr) {
    console.warn('Welcome WhatsApp notification error:', waErr.message);
  }

  try {
    await sendEmailNotification({
      db,
      decryptServiceConfig,
      toEmail: credentials.email,
      subject: '🎉 Welcome to Recharge Portal - Registration Details',
      text: `Hello ${credentials.businessName},\n\nWelcome to Recharge Portal!\n\nYour account has been registered successfully.\n\nUser ID (Mobile): ${credentials.userId}\nPassword: ${credentials.password}\nCompany Name: ${credentials.businessName}\nAddress: ${credentials.address}, ${credentials.city}, ${credentials.state} - ${credentials.pincode}\n\nLogin URL: ${loginUrl}\n\nRegards,\nRecharge Portal Team`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: #ffffff;">
          <div style="background: #1e3a8a; color: #ffffff; padding: 20px 24px;">
            <h2 style="margin: 0; font-size: 22px;">Recharge Portal</h2>
            <p style="margin: 4px 0 0; font-size: 13px; color: #bfdbfe;">Registration Successful</p>
          </div>
          <div style="padding: 24px;">
            <p style="font-size: 15px; color: #1e293b; margin-top: 0;">Hello <strong>${escapeHtml(credentials.businessName)}</strong>,</p>
            <p style="color: #334155;">Your Recharge Portal account has been created. Here are your login credentials:</p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px; margin: 20px 0;">
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr><td style="padding: 6px 0; color: #64748b; width: 140px;"><strong>User ID (Mobile):</strong></td><td style="color: #0f172a; font-weight: bold; font-family: monospace; font-size: 16px;">${credentials.userId}</td></tr>
                <tr><td style="padding: 6px 0; color: #64748b;"><strong>Password:</strong></td><td style="color: #0f172a; font-weight: bold; font-family: monospace; font-size: 16px;">${credentials.password}</td></tr>
                <tr><td style="padding: 6px 0; color: #64748b;"><strong>Company Name:</strong></td><td style="color: #0f172a;">${escapeHtml(credentials.businessName)}</td></tr>
                <tr><td style="padding: 6px 0; color: #64748b;"><strong>Address (GST):</strong></td><td style="color: #0f172a;">${escapeHtml(credentials.address)}, ${escapeHtml(credentials.city)}, ${escapeHtml(credentials.state)} - ${escapeHtml(credentials.pincode)}</td></tr>
              </table>
            </div>
            <div style="text-align: center; margin: 24px 0;">
              <a href="${loginUrl}" style="background: #1e3a8a; color: #ffffff; padding: 12px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Login to Your Account</a>
            </div>
            <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;">
            <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">User ID is your registered mobile number. Please keep your password confidential.</p>
          </div>
        </div>
      `,
    });
  } catch (emailErr) {
    console.warn('Welcome Email notification error:', emailErr.message);
  }

  sendJson(response, 201, {
    ok: true,
    message: 'Account created successfully!',
    userId: credentials.userId,
    companyName: credentials.businessName,
    redirect: '/recharge',
  });
}

function readSessionToken(request, cookieName = SESSION_COOKIE) {
  if (cookieName === SESSION_COOKIE) {
    const authHeader = String(request.headers.authorization || '').trim();
    if (/^Bearer\s+/i.test(authHeader)) {
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearer && bearer.length <= 128) return bearer;
    }
  }
  const cookieHeader = String(request.headers.cookie || '');
  const entry = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`));
  return entry ? decodeURIComponent(entry.slice(cookieName.length + 1)) : null;
}

const SESSION_CACHE = new Map();
const SESSION_CACHE_TTL_MS = 10_000; // 10 seconds in-memory cache
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes auto-logout on inactivity (Admin / API User)
const USER_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes auto-logout on inactivity (Website OTP USER)
const SESSION_TOUCH_THROTTLE = new Map();
const PENDING_WINDOW_CLOSE_TIMERS = new Map();

function cancelPendingWindowClose(tokenHash) {
  if (!tokenHash) return;
  const hex = tokenHash.toString('hex');
  const existing = PENDING_WINDOW_CLOSE_TIMERS.get(hex);
  if (existing) {
    clearTimeout(existing);
    PENDING_WINDOW_CLOSE_TIMERS.delete(hex);
  }
  if (existing) {
    db.query(
      'UPDATE user_sessions SET closing_at = NULL, last_seen_at = now() WHERE token_hash = $1 AND closing_at IS NOT NULL',
      [tokenHash],
    ).catch(() => {});
  }
}

function getCachedSession(key) {
  const item = SESSION_CACHE.get(key);
  if (item && Date.now() - item.cachedAt < SESSION_CACHE_TTL_MS) {
    const isConsumerUser = item.session && String(item.session.userType || '').toUpperCase() === 'USER' && item.session.role !== 'admin';
    const idleLimitMs = isConsumerUser ? USER_INACTIVITY_TIMEOUT_MS : INACTIVITY_TIMEOUT_MS;
    if (item.lastActivityMs && Date.now() - item.lastActivityMs > idleLimitMs) {
      SESSION_CACHE.delete(key);
      return null;
    }
    return item.session;
  }
  if (item) SESSION_CACHE.delete(key);
  return null;
}

function setCachedSession(key, session, lastActivityMs = Date.now()) {
  if (SESSION_CACHE.size > 10_000) {
    const now = Date.now();
    for (const [k, v] of SESSION_CACHE.entries()) {
      if (now - v.cachedAt >= SESSION_CACHE_TTL_MS) SESSION_CACHE.delete(k);
    }
  }
  SESSION_CACHE.set(key, { session, cachedAt: Date.now(), lastActivityMs });
}

function invalidateSessionCache(key) {
  if (key) SESSION_CACHE.delete(key);
}

function touchSessionActivityInDb(tokenHash, isActiveUserAction = true, forceClearClose = false) {
  const hex = tokenHash.toString('hex');
  const now = Date.now();
  const prev = SESSION_TOUCH_THROTTLE.get(hex) || 0;
  if (!forceClearClose && now - prev < 15_000 && isActiveUserAction) return;
  SESSION_TOUCH_THROTTLE.set(hex, now);
  if (SESSION_TOUCH_THROTTLE.size > 5000) {
    for (const [k, t] of SESSION_TOUCH_THROTTLE.entries()) {
      if (now - t > 60_000) SESSION_TOUCH_THROTTLE.delete(k);
    }
  }
  const sql = isActiveUserAction
    ? 'UPDATE user_sessions SET last_activity_at = now(), last_seen_at = now(), closing_at = NULL WHERE token_hash = $1 AND revoked_at IS NULL'
    : 'UPDATE user_sessions SET last_seen_at = now(), closing_at = NULL WHERE token_hash = $1 AND revoked_at IS NULL';
  db.query(sql, [tokenHash]).catch(() => {});
  if (isActiveUserAction) {
    db.query('UPDATE user_login_logs SET last_activity_at = now() WHERE session_token_hash = $1 AND logout_at IS NULL', [tokenHash]).catch(() => {});
  }
}

async function resolveValidatedSessionRow(tokenHash, cacheKey, requireAdmin = false, options = {}) {
  const querySql = requireAdmin
    ? `SELECT u.id, u.username, u.name, u.role, COALESCE(u.user_type, 'API') AS user_type, s.impersonated_by, s.last_activity_at, s.closing_at,
              (COALESCE(s.last_activity_at, s.created_at) <= now() - interval '30 minutes') AS is_idle_expired
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL AND u.role = 'admin'`
    : `SELECT u.id, u.username, u.name, u.role, COALESCE(u.user_type, 'API') AS user_type, s.impersonated_by, s.last_activity_at, s.closing_at,
              CASE
                WHEN COALESCE(u.user_type, 'API') = 'USER' AND u.role <> 'admin'
                  THEN (COALESCE(s.last_activity_at, s.created_at) <= now() - interval '15 minutes')
                ELSE (COALESCE(s.last_activity_at, s.created_at) <= now() - interval '30 minutes')
              END AS is_idle_expired
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND (u.status = 'active' OR s.impersonated_by IS NOT NULL) AND u.deleted_at IS NULL`;

  const res = await db.query(querySql, [tokenHash]);
  const row = res.rows[0];
  if (!row) return null;

  if (row.is_idle_expired === true) {
    const idleReason = (String(row.user_type || 'API').trim().toUpperCase() === 'USER' && row.role !== 'admin')
      ? 'inactivity_15m'
      : 'inactivity_30m';
    invalidateSessionCache(cacheKey);
    await db.query(
      'UPDATE user_sessions SET revoked_at = now(), logout_reason = $2 WHERE token_hash = $1 AND revoked_at IS NULL',
      [tokenHash, idleReason],
    ).catch(() => {});
    await db.query(
      'UPDATE user_login_logs SET logout_at = now(), logout_reason = $2 WHERE session_token_hash = $1 AND logout_at IS NULL',
      [tokenHash, idleReason],
    ).catch(() => {});
    return null;
  }

  const sessionObj = {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    userType: String(row.user_type || 'API').trim().toUpperCase(),
    impersonated_by: row.impersonated_by,
  };
  const touchActivity = options.touchActivity !== false;
  if (row.closing_at || touchActivity) {
    touchSessionActivityInDb(tokenHash, touchActivity, Boolean(row.closing_at));
  }
  const lastActMs = touchActivity
    ? Date.now()
    : (row.last_activity_at ? new Date(row.last_activity_at).getTime() : Date.now());
  setCachedSession(cacheKey, sessionObj, lastActMs);
  return sessionObj;
}

async function getSession(request, options = {}) {
  const urlPath = String(request.url || '').split('?')[0];
  const isAdminRoute = Boolean(options.isAdmin) || urlPath.startsWith('/admin') || urlPath.startsWith('/api/admin');
  const isPassiveKeepalive = urlPath === '/api/auth/keepalive' && options.touchActivity === false;

  if (isAdminRoute) {
    const adminToken = readSessionToken(request, ADMIN_SESSION_COOKIE);
    if (adminToken && adminToken.length <= 128) {
      const adminTokenHash = crypto.createHash('sha256').update(adminToken).digest();
      cancelPendingWindowClose(adminTokenHash);
      const adminKey = 'admin:' + adminTokenHash.toString('hex');
      const cachedAdmin = getCachedSession(adminKey);
      if (cachedAdmin) {
        if (!isPassiveKeepalive) touchSessionActivityInDb(adminTokenHash, true);
        return cachedAdmin;
      }
      const adminSession = await resolveValidatedSessionRow(adminTokenHash, adminKey, true, { touchActivity: !isPassiveKeepalive });
      if (adminSession) return adminSession;
    }
  }

  const token = readSessionToken(request, SESSION_COOKIE);
  if (!token || token.length > 128) return null;
  const tokenHash = crypto.createHash('sha256').update(token).digest();
  cancelPendingWindowClose(tokenHash);
  const userKey = 'user:' + tokenHash.toString('hex');
  const cachedUser = getCachedSession(userKey);
  if (cachedUser) {
    if (!isPassiveKeepalive) touchSessionActivityInDb(tokenHash, true);
    return cachedUser;
  }

  return resolveValidatedSessionRow(tokenHash, userKey, false, { touchActivity: !isPassiveKeepalive });
}

function sessionCookie(token, maxAge) {
  const maxAgePart = Number(maxAge) === 0 ? '; Max-Age=0' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${maxAgePart}${IS_PRODUCTION ? '; Secure' : ''}`;
}

function adminSessionCookie(token, maxAge) {
  const maxAgePart = Number(maxAge) === 0 ? '; Max-Age=0' : '';
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${maxAgePart}${IS_PRODUCTION ? '; Secure' : ''}`;
}

const recentLoginNotifications = new Map();

async function loginUser(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request);
  const userId = String(input.userId || '').trim();
  const password = String(input.password || '');
  const address = clientAddress(request);
  const rateKey = `login:${address}:${userId.toLowerCase().slice(0, 80)}`;
  if (!(await allowRate(`login-ip:${address}`, 30, 15 * 60_000)) || !(await allowRate(rateKey, 10, 15 * 60_000))) {
    throw httpError('Too many login attempts; please try again after 15 minutes.', 429);
  }
  if (userId.length > 80 || password.length > 256) throw httpError('Invalid user ID or password.', 401);

  const result = await db.query(
    "SELECT id, username, name, role, COALESCE(user_type, 'API') AS user_type, city, state, password_hash FROM users WHERE lower(username) = lower($1) AND status = 'active' AND deleted_at IS NULL",
    [userId],
  );
  const user = result.rows[0];
  const passwordMatches = user
    ? await argon2.verify(user.password_hash, password).catch(() => false)
    : await argon2.hash(password || 'invalid-password', { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 }).then(() => false);
  if (!user || !passwordMatches) {
    try {
      const clientIp = getClientIp(request) || clientAddress(request);
      const uaStr = String(request.headers['user-agent'] || '').slice(0, 500);
      const parsed = parseUserAgent(uaStr);
      const loc = await resolveLocationAsync(clientIp, request.headers);
      await db.query(
        `INSERT INTO user_login_logs (
          user_id, username, name, role, ip_address, user_agent,
          device_type, device_name, os_name, browser_name, browser_version,
          location, status, failure_reason, login_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'failed', $13, now())`,
        [
          user ? user.id : null,
          user ? user.username : userId,
          user ? user.name : 'Unknown User',
          user ? user.role : 'user',
          clientIp,
          uaStr,
          parsed.deviceType,
          parsed.deviceName,
          parsed.osName,
          parsed.browserName,
          parsed.browserVersion,
          loc,
          !user ? 'User not found or inactive' : 'Incorrect password',
        ]
      ).catch(() => {});
    } catch (_) {}
    throw httpError('Invalid user ID or password.', 401);
  }

  // Enforce portal isolation: /user/login allows ONLY users; /admin/login allows ONLY admin
  const portal = String(input.portal || '').toLowerCase();
  const referer = String(request.headers['referer'] || '');
  const isFromAdminPortal = portal === 'admin' || referer.includes('/admin/login');
  const isFromUserPortal = portal === 'user' || referer.includes('/user/login');

  if (isFromUserPortal && user.role === 'admin') {
    throw httpError('Admin accounts cannot log in through the user portal. Please use the Admin Login page.', 403);
  }
  if (isFromAdminPortal && user.role !== 'admin') {
    throw httpError('Access denied. Only administrators can log in here.', 403);
  }

  // Check Login OTP general setting (respecting Ask OTP After Days)
  const genSettings = await getGeneralSettings();
  if (genSettings.loginOtpEnabled) {
    const otp = String(input.otp || '').trim();
    const challengeKey = `login:${user.id}`;
    const askOtpDays = Math.max(0, Number(genSettings.askOtpAfterDays ?? 0));
    let skipOtpWithinWindow = false;
    if (!otp && askOtpDays > 0) {
      const recentOtpRes = await db.query(
        `SELECT consumed_at FROM otp_challenges
         WHERE phone_lookup_hash = $1
           AND purpose = 'login_otp'
           AND consumed_at IS NOT NULL
           AND consumed_at >= (now() - ($2 || ' days')::interval)
         LIMIT 1`,
        [challengeKey, String(askOtpDays)],
      ).catch(() => ({ rowCount: 0 }));
      if (recentOtpRes.rowCount > 0) {
        skipOtpWithinWindow = true;
      }
    }
    if (!otp && !skipOtpWithinWindow) {
      const generatedOtp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      await db.query(
        `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
         VALUES ($1, $2, 'login_otp', now() + interval '5 minutes', 0, now(), NULL)
         ON CONFLICT (phone_lookup_hash) DO UPDATE SET
           otp_hash = EXCLUDED.otp_hash,
           purpose = EXCLUDED.purpose,
           expires_at = EXCLUDED.expires_at,
           attempts = 0,
           sent_at = now(),
           consumed_at = NULL`,
        [challengeKey, otpDigest(challengeKey, generatedOtp, 'login_otp')],
      );

      const userDetails = await db.query('SELECT email, phone_ciphertext FROM users WHERE id = $1', [user.id]);
      const userRow = userDetails.rows[0] || {};
      let rawMobile = '';
      if (userRow.phone_ciphertext) {
        try { rawMobile = decryptMobile(userRow.phone_ciphertext); } catch (_) {}
      }
      sendNotificationEvent({
        db,
        decryptServiceConfig,
        eventKey: 'login_otp',
        userId: user.id,
        userName: user.name || user.username,
        params: {
          name: user.name || user.username,
          username: user.username,
          otp: generatedOtp,
          expiry_minutes: 5,
        },
        recipientMobile: rawMobile || undefined,
        recipientEmail: userRow.email || undefined,
      }).catch((err) => console.warn('[Login OTP Notification Event Error]', err.message));

      sendJson(response, 200, {
        requireOtp: true,
        message: 'Login OTP sent to your registered Email & WhatsApp. Please enter OTP to complete login.',
        userId: user.username,
      });
      return;
    } else if (otp) {
      // Verify OTP
      const challenge = await db.query(
        `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
         WHERE phone_lookup_hash = $1`,
        [challengeKey],
      );
      const row = challenge.rows[0];
      if (!row || row.purpose !== 'login_otp' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
        throw httpError('OTP expired or invalid. Please login again.', 400);
      }
      if (!constantTimeEqual(row.otp_hash, otpDigest(challengeKey, otp, 'login_otp'))) {
        await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [challengeKey]);
        throw httpError('Incorrect OTP entered.', 400);
      }
      await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [challengeKey]);
    }
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest();
  await db.query(
    'INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval \'12 hours\')',
    [user.id, tokenHash],
  );

  // Record successful login in user_login_logs
  try {
    const clientIp = getClientIp(request) || clientAddress(request);
    const uaStr = String(request.headers['user-agent'] || '').slice(0, 500);
    const parsed = parseUserAgent(uaStr);
    const loc = await resolveLocationAsync(clientIp, request.headers);
    await db.query(
      `INSERT INTO user_login_logs (
        user_id, username, name, role, ip_address, user_agent,
        device_type, device_name, os_name, browser_name, browser_version,
        location, status, session_token_hash, login_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'success', $13, now())`,
      [
        user.id,
        user.username,
        user.name,
        user.role,
        clientIp,
        uaStr,
        parsed.deviceType,
        parsed.deviceName,
        parsed.osName,
        parsed.browserName,
        parsed.browserVersion,
        loc,
        tokenHash,
      ]
    ).catch((logErr) => console.warn('[user_login_logs insert error]', logErr.message));
    // Dispatch login_info_user notification (WhatsApp & Email) with single-notification debounce
    try {
      const now = Date.now();
      const lastNotif = recentLoginNotifications.get(user.id) || 0;
      if (now - lastNotif >= 20_000) {
        recentLoginNotifications.set(user.id, now);
        if (recentLoginNotifications.size > 1000) {
          for (const [k, v] of recentLoginNotifications.entries()) {
            if (now - v > 60_000) recentLoginNotifications.delete(k);
          }
        }
        const uDetails = await db.query('SELECT email, phone_ciphertext FROM users WHERE id = $1', [user.id]);
        const uRow = uDetails.rows[0] || {};
        let uMobile = '';
        if (uRow.phone_ciphertext && typeof decryptMobile === 'function') {
          try { uMobile = decryptMobile(uRow.phone_ciphertext); } catch (_) {}
        }
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'login_info_user',
          params: {
            name: user.name || user.username,
            username: user.username,
            ip_address: clientIp,
            device: `${parsed.browserName || 'Browser'} on ${parsed.osName || 'Device'}`,
            date_time: new Date().toLocaleString('en-IN'),
          },
          recipientMobile: uMobile || undefined,
          recipientEmail: uRow.email || undefined,
        }).catch(() => {});
      }
    } catch (_) {}
  } catch (err) {
    console.warn('[user_login_logs error]', err.message);
  }

  const cookieHeaders = [sessionCookie(token, SESSION_DURATION_SECONDS)];
  if (user.role === 'admin') {
    cookieHeaders.push(adminSessionCookie(token, SESSION_DURATION_SECONDS));
  }

  const normalizedUserType = String(user.user_type || 'API').trim().toUpperCase();
  const userHomeRedirect = user.role === 'admin'
    ? '/admin/'
    : (normalizedUserType === 'USER' ? '/?service=mobile' : '/dashboard');

  const responsePayload = {
    message: 'Login successful.',
    redirect: userHomeRedirect,
    user: { userId: user.username, name: user.name, role: user.role, userType: normalizedUserType },
  };
  if (portal === 'mobile' && user.role !== 'admin') {
    responsePayload.token = token;
  }

  sendJson(response, 200, responsePayload, { 'set-cookie': user.role === 'admin' ? cookieHeaders : sessionCookie(token, SESSION_DURATION_SECONDS) });
}

async function logoutUser(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request).catch(() => ({}));
  const rawReason = String(input?.reason || 'manual').trim().toLowerCase();
  const reason = ['manual', 'inactivity_15m', 'inactivity_30m', 'browser_closed'].includes(rawReason) ? rawReason : 'manual';
  const token = readSessionToken(request);
  const adminToken = readSessionToken(request, ADMIN_SESSION_COOKIE);
  let sessionRole = null;
  if (token) {
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    try {
      const uRes = await db.query(
        `SELECT u.role FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 LIMIT 1`,
        [tokenHash]
      );
      if (uRes.rowCount > 0) {
        sessionRole = uRes.rows[0].role;
      }
    } catch (_) {}
    invalidateSessionCache('user:' + tokenHash.toString('hex'));
    invalidateSessionCache('admin:' + tokenHash.toString('hex'));
    await db.query('UPDATE user_sessions SET revoked_at = now(), logout_reason = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash, reason]);
    await db.query('UPDATE user_login_logs SET logout_at = now(), logout_reason = $2 WHERE session_token_hash = $1 AND logout_at IS NULL', [tokenHash, reason]).catch(() => {});
  }
  if (adminToken && token !== adminToken && reason === 'manual') {
    const adminTokenHash = crypto.createHash('sha256').update(adminToken).digest();
    invalidateSessionCache('admin:' + adminTokenHash.toString('hex'));
    sendJson(response, 200, { message: 'Exited user view.', redirect: '/admin/users/list' }, {
      'set-cookie': [
        sessionCookie(adminToken, SESSION_DURATION_SECONDS),
        adminSessionCookie('', 0),
      ],
    });
    return;
  }
  const redirectTarget = sessionRole === 'admin'
    ? '/admin/login'
    : (reason === 'inactivity_15m' ? '/?reason=inactivity_15m' : '/');
  sendJson(response, 200, { message: 'Logged out successfully.', redirect: redirectTarget }, {
    'set-cookie': [
      sessionCookie('', 0),
      adminSessionCookie('', 0),
    ],
  });
}

async function handlePublicOperatorLookup(request, response, input = {}) {
  const mobile = String(input.mobile || '').trim();
  const digits = mobile.replace(/\D/g, '').slice(-10);
  if (!digits || digits.length < 10) {
    throw httpError('10-digit mobile number is required.', 400);
  }
  const session = await getSession(request).catch(() => null);
  const isAdminCaller = Boolean(session && session.role === 'admin');
  try {
    const lookup = await fetchOperatorLookup({
      db,
      decryptServiceConfig,
      mobile: digits,
    });
    if (lookup && lookup.ok) {
      sendJson(response, 200, {
        ok: true,
        mobile: lookup.mobile || digits,
        operator: lookup.operator || '',
        circle: lookup.circle || 'All',
        operatorCode: lookup.operatorCode || '',
        circleCode: lookup.circleCode || '',
        matchedOperator: lookup.matchedOperator || null,
      });
      return;
    }
    if (lookup && lookup.message) {
      console.warn('[Operator Lookup Fallback]', lookup.message);
    }
    if (isAdminCaller && lookup) {
      sendJson(response, 200, lookup);
      return;
    }
  } catch (lookupErr) {
    console.warn('[Operator Lookup Warning]', lookupErr.message);
    if (isAdminCaller) {
      sendJson(response, 200, {
        ok: false,
        mobile: digits,
        operator: '',
        circle: '',
        message: lookupErr.message || 'Plan API is not configured in Admin yet.',
        matchedOperator: null,
      });
      return;
    }
  }
  sendJson(response, 200, {
    ok: false,
    mobile: digits,
    operator: '',
    circle: '',
    status: 'FALLBACK',
    message: 'Auto-detect unavailable right now. Please select Operator & Circle manually.',
    matchedOperator: null,
  });
}

async function handleKeepalive(request, response) {
  checkSameOrigin(request);
  const input = await readJson(request).catch(() => ({}));
  const touchActivity = input?.active !== false;
  const isAdmin = Boolean(input?.isAdmin);
  const session = await getSession(request, { touchActivity, isAdmin });
  if (!session) {
    sendJson(response, 401, { authenticated: false, reason: 'expired' }, {
      'set-cookie': [sessionCookie('', 0), adminSessionCookie('', 0)],
    });
    return;
  }
  sendJson(response, 200, { ok: true, authenticated: true });
}

async function handleWindowClosing(request, response) {
  checkSameOrigin(request);
  const tokens = [
    readSessionToken(request, SESSION_COOKIE),
    readSessionToken(request, ADMIN_SESSION_COOKIE),
  ].filter((t) => t && t.length <= 128);

  const uniqueHashes = [];
  const seen = new Set();
  for (const t of tokens) {
    const h = crypto.createHash('sha256').update(t).digest();
    const hex = h.toString('hex');
    if (seen.has(hex)) continue;
    seen.add(hex);
    uniqueHashes.push({ hash: h, hex });
    invalidateSessionCache('user:' + hex);
    invalidateSessionCache('admin:' + hex);
  }

  for (const item of uniqueHashes) {
    const prevTimer = PENDING_WINDOW_CLOSE_TIMERS.get(item.hex);
    if (prevTimer) clearTimeout(prevTimer);

    await db.query(
      'UPDATE user_sessions SET closing_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [item.hash],
    ).catch(() => {});

    const closeTimer = setTimeout(() => {
      if (PENDING_WINDOW_CLOSE_TIMERS.get(item.hex) !== closeTimer) return;
      PENDING_WINDOW_CLOSE_TIMERS.delete(item.hex);
      db.query(
        `UPDATE user_sessions
         SET revoked_at = now(), logout_reason = 'browser_closed'
         WHERE token_hash = $1
           AND revoked_at IS NULL
           AND closing_at IS NOT NULL
           AND closing_at <= now() - interval '4 seconds'
         RETURNING token_hash`,
        [item.hash],
      ).then((r) => {
        if (r && r.rowCount > 0) {
          invalidateSessionCache('user:' + item.hex);
          invalidateSessionCache('admin:' + item.hex);
          return db.query(
            "UPDATE user_login_logs SET logout_at = now(), logout_reason = 'browser_closed' WHERE session_token_hash = $1 AND logout_at IS NULL",
            [item.hash],
          );
        }
        return null;
      }).catch(() => {});
    }, 5000);
    if (typeof closeTimer.unref === 'function') closeTimer.unref();
    PENDING_WINDOW_CLOSE_TIMERS.set(item.hex, closeTimer);
  }

  sendJson(response, 200, { ok: true });
}

const { USER_PANEL_PAGES } = require('./config/user-panel-menu');
const { ADMIN_PANEL_PAGES } = require('./config/admin-panel-menu');

function formatMinorUnits(value) {
  const minor = BigInt(value);
  return (minor / 100n).toString() + '.' + String(minor % 100n).padStart(2, '0');
}

function encryptServiceConfig(config) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey('admin-service-settings'), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptServiceConfig(data) {
  const bytes = Buffer.from(data);
  if (bytes.length < 29) throw new Error('Stored service settings are invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey('admin-service-settings'), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
}

async function seedPlanApiConfig() {
  try {
    const row = await db.query("SELECT id, is_enabled, config_ciphertext FROM admin_service_settings WHERE service_key = 'plan_api'");
    let shouldUpdate = false;
    let isEnabled = true;

    if (row.rowCount === 0) {
      const envUserId = String(process.env.EZYTM_PLAN_API_USER_ID || process.env.PLAN_API_USER_ID || '').trim();
      const envPassword = String(process.env.EZYTM_PLAN_API_PASSWORD || process.env.PLAN_API_PASSWORD || '').trim();
      if (envUserId && envPassword) {
        const ezytmConfig = {
          brandName: 'ezytm plan API',
          activeBrand: 'ezytm plan API',
          requestType: 'GET',
          apiUrl: 'https://planapi.in/api/Mobile/OperatorFetchNew',
          apiUserId: envUserId,
          apiPassword: envPassword,
          isEnabled: true,
        };
        const ciphertext = encryptServiceConfig(ezytmConfig);
        await db.query(
          `INSERT INTO admin_service_settings (service_key, is_enabled, config_ciphertext, updated_at)
           VALUES ('plan_api', true, $1, now())
           ON CONFLICT (service_key) DO NOTHING`,
          [ciphertext],
        );
      }
    }
  } catch (err) {
    console.warn('[Plan API Seed Warning]:', err.message);
  }
}

let cachedGeneralSettings = null;
let cachedGeneralSettingsAt = 0;
const GENERAL_SETTINGS_CACHE_TTL_MS = 10_000; // 10s fast in-memory cache

async function getGeneralSettings() {
  const now = Date.now();
  if (cachedGeneralSettings && (now - cachedGeneralSettingsAt < GENERAL_SETTINGS_CACHE_TTL_MS)) {
    return cachedGeneralSettings;
  }
  try {
    const row = await db.query("SELECT is_enabled, config_ciphertext FROM admin_service_settings WHERE service_key = 'general'");
    if (row.rowCount > 0 && decryptServiceConfig) {
      const config = decryptServiceConfig(row.rows[0].config_ciphertext);
      const res = { isEnabled: row.rows[0].is_enabled, ...config };
      cachedGeneralSettings = res;
      cachedGeneralSettingsAt = now;
      return res;
    }
  } catch (err) {
    console.warn('[General Settings] Query error:', err.message);
  }
  const fallback = {
    loginOtpEnabled: false,
    instantResponseEnabled: true,
    instantResponseSeconds: 15,
    complainAcceptAfterEnabled: false,
    complainAcceptMode: 'instant',
    complainAcceptValue: 60,
    complainAcceptUnit: 'seconds',
    complainMaxAgeEnabled: true,
    complainMaxAgeDays: 7,
    notifyPendingTxnEnabled: true,
    notifyPendingTxnMinutes: 15,
    stopRehitAfterEnabled: true,
    stopRehitAfterMinutes: 2,
    maxSellerRetryEnabled: true,
    maxSellerRetryCount: 3,
    stopSameNumberAmountEnabled: true,
    stopSameNumberAmountMinutes: 3,
    apiDisableFailTxnEnabled: true,
    apiDisableFailTxnCount: 5,
    apiDisablePendingTxnEnabled: true,
    apiDisablePendingTxnCount: 5,
    apiSuspendRefundPercentEnabled: true,
    apiSuspendRefundPercent: 25,
    payoutTimeWindowEnabled: false,
    payoutStartTime: '09:00',
    payoutEndTime: '22:00',
    payoutAmountLimitEnabled: false,
    payoutMinAmount: 100,
    payoutMaxAmount: 50000,
    fundRequestMinAmountEnabled: false,
    fundRequestMinAmount: 100,
    payoutChargesEnabled: false,
    payoutChargeImps: 5.00,
    payoutChargeNeft: 3.00,
    payoutChargeRtgs: 10.00,
    payoutCooldownEnabled: false,
    payoutCooldownMinutes: 30,
    userInactivityAutoDisableEnabled: false,
    userInactivityDays: 30,
    liveRechargeRefreshSeconds: 10,
    goodMorningMsgTime: '08:00',
  };
  cachedGeneralSettings = fallback;
  cachedGeneralSettingsAt = now;
  return fallback;
}

// Background periodic runner for user inactivity check
setInterval(async () => {
  try {
    const gen = await getGeneralSettings();
    if (gen && gen.userInactivityAutoDisableEnabled && gen.userInactivityDays > 0) {
      await checkAndDeactivateInactiveUsers({ db, inactiveDays: gen.userInactivityDays });
    }
  } catch (err) {
    console.warn('[Inactivity Auto Check] Error:', err.message);
  }
}, 3600_000).unref();

function formatTime12Hour(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  let h = parseInt(hStr, 10) || 0;
  const m = parseInt(mStr, 10) || 0;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

async function quoteTransactionMargin(request, response) {
  checkSameOrigin(request);
  const user = await getSession(request);
  if (!user) throw httpError('Login required.', 401);
  if (user.role !== 'user') throw httpError('This feature is only available to users.', 403);
  if (!(await allowRate(`margin-quote:${user.id}`, 60, 60 * 60_000))) throw httpError('Too many requests; please try again shortly.', 429);
  const input = await readJson(request);
  const quote = await calculateTransactionMargin(db, user.id, input);
  sendJson(response, 200, quote);
}

async function createFundRequest(request, response) {
  checkSameOrigin(request);
  const user = await getSession(request);
  if (!user) throw httpError('Login required.', 401);
  if (user.role !== 'user') throw httpError('This action is only available to user accounts.', 403);
  if (!(await allowRate(`fund-request:${user.id}`, 10, 60 * 60_000))) throw httpError('Too many requests; please try again after 1 hour.', 429);
  const input = await readJson(request);
  const amount = String(input.amount || '').trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amount)) throw httpError('Amount must be formatted correctly between 0.01 and 10,000,000.', 400);
  const [whole, fraction = ''] = amount.split('.');
  const amountMinor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (amountMinor < 1n || amountMinor > 1_000_000_000n) throw httpError('Amount must be between 0.01 and 10,000,000.', 400);

  const genSettings = await getGeneralSettings();
  if (genSettings.fundRequestMinAmountEnabled) {
    const minFund = Math.max(1, parseFloat(genSettings.fundRequestMinAmount) || 100);
    const minFundMinor = BigInt(Math.round(minFund * 100));
    if (amountMinor < minFundMinor) {
      throw httpError(`Minimum fund request amount is ₹${minFund.toFixed(2)}.`, 400);
    }
  }
  const bankId = String(input.bankId || '').trim();
  const bankCode = String(input.bankCode || '').trim();
  let bankRow = null;

  if (bankId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bankId)) {
      throw httpError('Invalid bank selected.', 400);
    }
    const bRes = await db.query('SELECT id, bank_name, account_number FROM admin_bank_accounts WHERE id = $1 AND is_active = true', [bankId]);
    if (bRes.rowCount > 0) bankRow = bRes.rows[0];
  } else {
    if (bankCode) {
      const bRes = await db.query('SELECT id, bank_name, account_number FROM admin_bank_accounts WHERE lower(bank_name) = lower($1) AND is_active = true LIMIT 1', [bankCode]);
      if (bRes.rowCount > 0) bankRow = bRes.rows[0];
    }
    if (!bankRow) {
      const bRes = await db.query('SELECT id, bank_name, account_number FROM admin_bank_accounts WHERE is_active = true ORDER BY created_at ASC LIMIT 1');
      if (bRes.rowCount > 0) bankRow = bRes.rows[0];
    }
  }

  if (!bankRow) {
    throw httpError('Active bank details unavailable. Please contact administrator.', 400);
  }
  const paymentModes = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'Cash in Bank', 'Bank Transfer', 'Cash Deposit'];
  if (!paymentModes.includes(input.paymentMode)) throw httpError('Invalid payment mode selected.', 400);
  const walletType = String(input.walletType || 'Prepaid').trim() || 'Prepaid';
  if (walletType !== 'Prepaid') throw httpError('Currently only Prepaid wallet is supported.', 400);
  const accountInput = String(input.accountNumber || '').trim();
  const accountNumber = accountInput ? accountInput.replace(/[\s-]/g, '').toUpperCase() : '';
  if (accountNumber && !/^[A-Z0-9]{5,34}$/.test(accountNumber)) throw httpError('Depositor account number format is invalid.', 400);

  const transactionInput = String(input.transactionId || '').trim();
  const transactionId = transactionInput ? transactionInput.toUpperCase() : '';
  if (!transactionId) throw httpError('UTR / Transaction reference ID is mandatory.', 400);
  if (!/^[A-Z0-9/._-]{4,80}$/.test(transactionId)) throw httpError('Transaction ID / UTR format is invalid.', 400);

  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const rawTxnDate = String(input.txnDate || '').trim();
  const txnDate = rawTxnDate || todayIst;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txnDate)) {
    throw httpError('Transaction date must be in YYYY-MM-DD format.', 400);
  }
  const parsedTxnDate = new Date(`${txnDate}T00:00:00Z`);
  if (Number.isNaN(parsedTxnDate.getTime()) || parsedTxnDate.toISOString().slice(0, 10) !== txnDate) {
    throw httpError('Invalid transaction date selected.', 400);
  }
  if (txnDate > todayIst) {
    throw httpError('Transaction date cannot be in the future.', 400);
  }

  const userRemark = String(input.remark || '').trim().slice(0, 300);
  if (input.requireRemark === true && !userRemark) {
    throw httpError('Remark is mandatory.', 400);
  }

  const txnHash = fundFieldHash('transaction', transactionId);
  const existingTxn = await db.query(
    'SELECT id FROM wallet_fund_requests WHERE transaction_id_hash = $1 LIMIT 1',
    [txnHash]
  );
  if (existingTxn.rowCount > 0) {
    throw httpError('This UTR / Transaction ID has already been used and cannot be submitted again.', 400);
  }

  let proofMime = null;
  let proofData = null;
  if (input.proof !== undefined && input.proof !== null) {
    const validMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    if (!input.proof || typeof input.proof !== 'object' || !validMimes.has(input.proof.mime) || typeof input.proof.base64 !== 'string' || input.proof.base64.length > 700_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.proof.base64)) {
      throw httpError('Invalid image file format.', 400);
    }
    proofData = Buffer.from(input.proof.base64, 'base64');
    if (!proofData.length || proofData.length > 512 * 1024 || proofData.toString('base64') !== input.proof.base64) throw httpError('Image must be valid and under 512 KB.', 400);
    const signatures = {
      'image/png': (data) => data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      'image/jpeg': (data) => data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
      'image/webp': (data) => data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP',
      'image/gif': (data) => data.length >= 6 && ['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6)),
    };
    if (!signatures[input.proof.mime](proofData)) throw httpError('Invalid image type.', 400);
    proofMime = input.proof.mime;
  }

  const saved = await db.query(
    `INSERT INTO wallet_fund_requests
       (user_id, amount_minor, bank_code, bank_account_id, bank_name, deposit_account, payment_mode, wallet_type, proof_mime, proof_data,
        source_account_ciphertext, source_account_hash, transaction_id_ciphertext, transaction_id_hash, txn_date, user_remark)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Prepaid', $8, $9, $10, $11, $12, $13, $14::date, $15) RETURNING id, status, created_at`,
    [
      user.id, amountMinor.toString(), bankRow.bank_name.toLowerCase(), bankRow.id, bankRow.bank_name, bankRow.account_number, input.paymentMode, proofMime, proofData ? encryptFundProof(proofData) : null,
      accountNumber ? encryptFundField(accountNumber, 'account') : null,
      accountNumber ? fundFieldHash('account', accountNumber) : null,
      transactionId ? encryptFundField(transactionId, 'transaction') : null,
      transactionId ? fundFieldHash('transaction', transactionId) : null,
      txnDate,
      userRemark || null,
    ],
  );

  const reqId = saved.rows[0].id;
  const formattedAmt = formatMinorUnits(amountMinor);
  const requestHost = request.headers['x-forwarded-host'] || request.headers.host || 'easyrechargesolution.com';
  const requestProto = request.headers['x-forwarded-proto'] || (IS_PRODUCTION ? 'https' : 'http');
  const adminUrl = `${requestProto}://${requestHost}/admin/payments/pending-fund-request`;

  // 1) User confirmation notification (add_wallet_request_user)
  try {
    let uMobile = '';
    if (user.phone_ciphertext && typeof decryptMobile === 'function') {
      try { uMobile = decryptMobile(user.phone_ciphertext); } catch (_) {}
    }
    sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'add_wallet_request_user',
      userId: user.id,
      userName: user.name || user.username,
      params: {
        name: user.name || user.username,
        username: user.username,
        amount: formattedAmt,
        utr: transactionId,
        bank_name: bankRow.bank_name,
        request_id: reqId,
        date_time: new Date().toLocaleString('en-IN'),
      },
      recipientMobile: uMobile || undefined,
      recipientEmail: user.email || undefined,
    }).catch(() => {});
  } catch (_) {}

  // 2) Admin alert notification (add_wallet_request_admin)
  try {
    sendNotificationEvent({
      db,
      decryptServiceConfig,
      eventKey: 'add_wallet_request_admin',
      params: {
        username: user.username,
        user_name: user.name || user.username,
        amount: formattedAmt,
        utr: transactionId,
        bank_name: bankRow.bank_name,
        request_id: reqId,
        admin_url: adminUrl,
      },
      decryptMobile,
    }).catch(() => {});
  } catch (_) {}

  // Auto-match if matching incoming SMS was pre-received
  let autoMatchRes = null;
  try {
    autoMatchRes = await autoMatchPendingFundRequestOnSubmission({
      db,
      fundRequestId: reqId,
      userId: user.id,
      amountMinor,
      transactionId,
      formatMinorUnits,
      sendNotificationEvent,
      decryptServiceConfig,
      decryptMobile,
    });
  } catch (_) {}

  const finalStatus = autoMatchRes && autoMatchRes.autoApproved ? 'approved' : saved.rows[0].status;
  sendJson(response, 201, {
    requestId: reqId,
    status: finalStatus,
    amount: formattedAmt,
    autoApproved: Boolean(autoMatchRes && autoMatchRes.autoApproved),
    message: autoMatchRes && autoMatchRes.autoApproved ? 'Payment auto-approved via matching bank SMS!' : 'Fund request submitted successfully.',
  });
}

async function decideFundRequest(request, response, requestId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('Only admin can perform this action.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw httpError('Invalid record ID.', 400);
  const input = await readJson(request);
  if (!['approve', 'reject'].includes(input.action)) throw httpError('Invalid action selected.', 400);
  const note = String(input.note || '').trim();
  if (note.length > 500) throw httpError('Admin note must be under 500 characters.', 400);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query('SELECT * FROM wallet_fund_requests WHERE id = $1 FOR UPDATE', [requestId]);
    if (!locked.rowCount) throw httpError('Fund request not found.', 404);
    const fundRequest = locked.rows[0];
    if (fundRequest.status !== 'pending') throw httpError('This request has already been reviewed.', 409);

    if (input.action === 'approve') {
      await client.query(
        `INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR')
         ON CONFLICT (user_id, currency) DO NOTHING`,
        [fundRequest.user_id],
      );
      const wallet = await client.query("SELECT id FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE", [fundRequest.user_id]);
      if (!wallet.rowCount) throw httpError('User wallet not found.', 409);
      await client.query(
        "UPDATE wallets SET balance_minor = balance_minor + $1::bigint, updated_at = now() WHERE id = $2",
        [fundRequest.amount_minor, wallet.rows[0].id]
      );
      await client.query(
        `INSERT INTO wallet_entries (wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key)
         VALUES ($1, $2, $3, 'credit', 'fund_request', $4, $5)`,
        [wallet.rows[0].id, fundRequest.user_id, fundRequest.amount_minor, fundRequest.id, `fund-request:${fundRequest.id}`],
      );
    }
    const newStatus = input.action === 'approve' ? 'approved' : 'rejected';
    await client.query('UPDATE wallet_fund_requests SET status = $1, reviewed_by = $2, review_note = $3, reviewed_at = now() WHERE id = $4', [newStatus, admin.id, note || null, fundRequest.id]);
    await client.query(
      'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1, $2, $3, $4, $5)',
      [admin.id, `fund_request_${newStatus}`, 'wallet_fund_request', fundRequest.id, { amountMinor: fundRequest.amount_minor, userId: fundRequest.user_id }],
    );
    await client.query('COMMIT');

    if (input.action === 'approve') {
      await evaluateAndCreditReferralReward({
        db,
        refereeUserId: fundRequest.user_id,
        eventType: 'wallet_load',
        serviceCategory: 'wallet_load',
        amountMinor: BigInt(fundRequest.amount_minor || 0),
      }).catch(() => {});
    }

    // Send wallet_approved_rejected_user notification (WhatsApp & Email)
    try {
      const uRes = await db.query(
        `SELECT u.name, u.username, u.email, u.phone_ciphertext, w.balance_minor,
                f.transaction_id_ciphertext
         FROM wallet_fund_requests f
         JOIN users u ON u.id = f.user_id
         LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
         WHERE f.id = $1`,
        [fundRequest.id]
      );
      if (uRes.rowCount > 0) {
        const u = uRes.rows[0];
        let uMobile = '';
        if (u.phone_ciphertext && typeof decryptMobile === 'function') {
          try { uMobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
        }
        let rawUtr = '';
        if (u.transaction_id_ciphertext && typeof decryptFundField === 'function') {
          try { rawUtr = decryptFundField(u.transaction_id_ciphertext, 'transaction'); } catch (_) {}
        }
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: newStatus === 'approved' ? 'payment_request_accepted' : 'payment_request_rejected',
          userId: fundRequest.user_id,
          userName: u.name || u.username,
          params: {
            name: u.name || u.username,
            username: u.username,
            status: newStatus.toUpperCase(),
            amount: formatMinorUnits(fundRequest.amount_minor),
            utr: rawUtr || 'N/A',
            current_balance: formatMinorUnits(u.balance_minor || 0n),
            remark: note || (newStatus === 'approve' || newStatus === 'approved' ? 'Approved by Admin' : 'Rejected by Admin'),
            date_time: new Date().toLocaleString('en-IN'),
          },
          recipientMobile: uMobile || undefined,
          recipientEmail: u.email || undefined,
        }).catch(() => {});
      }
    } catch (_) {}

    sendJson(response, 200, { status: newStatus });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function handleGetAdminBanks(request, response) {
  const admin = await getSession(request);
  if (!admin || admin.role !== 'admin') throw httpError('Unauthorized', 401);
  const result = await db.query('SELECT * FROM admin_bank_accounts ORDER BY created_at ASC');
  sendJson(response, 200, { ok: true, banks: result.rows });
}

const ALLOWED_BANK_IMG_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']);

function parseBankImageUpload(base64Str, mimeStr, label) {
  if (!base64Str) return null;
  const mime = String(mimeStr || 'image/png').trim().toLowerCase();
  if (!ALLOWED_BANK_IMG_MIMES.has(mime)) {
    throw httpError(`${label} must be PNG, JPEG, WEBP, GIF or SVG.`, 400);
  }
  const cleanB64 = String(base64Str).trim();
  const data = Buffer.from(cleanB64, 'base64');
  if (!data.length || data.length > 2 * 1024 * 1024) {
    throw httpError(`${label} must be valid and under 2 MB.`, 400);
  }
  return { data, mime };
}

async function handleCreateAdminBank(request, response) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin || admin.role !== 'admin') throw httpError('Unauthorized', 401);
  const input = await readJson(request, 6_000_000);

  const bankName = String(input.bank_name || '').trim();
  const branchName = String(input.branch_name || '').trim();
  const accountHolder = String(input.account_holder || '').trim();
  const accountNumber = String(input.account_number || '').trim();
  const ifscCode = String(input.ifsc_code || '').trim().toUpperCase();
  const billingInfo = String(input.billing_info || '24×7 Auto Billing').trim();
  const cashDepositCharges = parseFloat(input.cash_deposit_charges) || 0;
  const upiId = String(input.upi_id || '').trim();
  const qrImageUrl = String(input.qr_image_url || '').trim();
  const isActive = input.is_active !== undefined ? Boolean(input.is_active) : true;

  if (!bankName) throw httpError('Bank name is required.', 400);
  if (!accountHolder) throw httpError('Account holder name is required.', 400);
  if (!accountNumber) throw httpError('Account number is required.', 400);
  if (!ifscCode) throw httpError('IFSC code is required.', 400);

  const logoParsed = parseBankImageUpload(input.logo_data_b64, input.logo_mime, 'Bank logo');
  const qrParsed = parseBankImageUpload(input.qr_data_b64, input.qr_mime, 'QR logo');

  const result = await db.query(
    `INSERT INTO admin_bank_accounts
       (bank_name, branch_name, account_holder, account_number, ifsc_code, billing_info,
        cash_deposit_charges, upi_id, qr_image_url, is_active, logo_data, logo_mime, qr_data, qr_mime, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), now())
     RETURNING id, bank_name, branch_name, account_holder, account_number, ifsc_code, billing_info, cash_deposit_charges, upi_id, qr_image_url, is_active, (qr_data IS NOT NULL) AS has_qr_data, created_at, updated_at`,
    [
      bankName, branchName, accountHolder, accountNumber, ifscCode, billingInfo,
      cashDepositCharges, upiId, qrImageUrl, isActive,
      logoParsed ? logoParsed.data : null, logoParsed ? logoParsed.mime : null,
      qrParsed ? qrParsed.data : null, qrParsed ? qrParsed.mime : null,
    ]
  );
  sendJson(response, 201, { ok: true, bank: result.rows[0], message: 'Bank account added successfully.' });
}

async function handleUpdateAdminBank(request, response, bankId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin || admin.role !== 'admin') throw httpError('Unauthorized', 401);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bankId)) throw httpError('Invalid Bank ID', 400);
  const input = await readJson(request, 6_000_000);

  const bankName = String(input.bank_name || '').trim();
  const branchName = String(input.branch_name || '').trim();
  const accountHolder = String(input.account_holder || '').trim();
  const accountNumber = String(input.account_number || '').trim();
  const ifscCode = String(input.ifsc_code || '').trim().toUpperCase();
  const billingInfo = String(input.billing_info || '24×7 Auto Billing').trim();
  const cashDepositCharges = parseFloat(input.cash_deposit_charges) || 0;
  const upiId = String(input.upi_id || '').trim();
  const qrImageUrl = String(input.qr_image_url || '').trim();
  const isActive = input.is_active !== undefined ? Boolean(input.is_active) : true;

  if (!bankName) throw httpError('Bank name is required.', 400);
  if (!accountHolder) throw httpError('Account holder name is required.', 400);
  if (!accountNumber) throw httpError('Account number is required.', 400);
  if (!ifscCode) throw httpError('IFSC code is required.', 400);

  const logoParsed = parseBankImageUpload(input.logo_data_b64, input.logo_mime, 'Bank logo');
  const qrParsed = parseBankImageUpload(input.qr_data_b64, input.qr_mime, 'QR logo');

  const resetLogo = Boolean(input.reset_logo);
  const resetQr = Boolean(input.reset_qr);
  let extraUpdateClause = '';
  const updateValues = [bankName, branchName, accountHolder, accountNumber, ifscCode, billingInfo, cashDepositCharges, upiId, qrImageUrl, isActive, bankId];
  if (resetLogo) {
    extraUpdateClause += ', logo_data = NULL, logo_mime = NULL';
  } else if (logoParsed) {
    updateValues.push(logoParsed.data, logoParsed.mime);
    extraUpdateClause += `, logo_data = $${updateValues.length - 1}, logo_mime = $${updateValues.length}`;
  }
  if (resetQr) {
    extraUpdateClause += ', qr_data = NULL, qr_mime = NULL';
  } else if (qrParsed) {
    updateValues.push(qrParsed.data, qrParsed.mime);
    extraUpdateClause += `, qr_data = $${updateValues.length - 1}, qr_mime = $${updateValues.length}`;
  }

  const result = await db.query(
    `UPDATE admin_bank_accounts
     SET bank_name = $1, branch_name = $2, account_holder = $3, account_number = $4,
         ifsc_code = $5, billing_info = $6, cash_deposit_charges = $7, upi_id = $8,
         qr_image_url = $9, is_active = $10, updated_at = now()${extraUpdateClause}
     WHERE id = $11
     RETURNING id, bank_name, branch_name, account_holder, account_number, ifsc_code, billing_info, cash_deposit_charges, upi_id, qr_image_url, is_active, (qr_data IS NOT NULL) AS has_qr_data, created_at, updated_at`,
    updateValues
  );
  if (!result.rowCount) throw httpError('Bank account not found.', 404);
  sendJson(response, 200, { ok: true, bank: result.rows[0], message: 'Bank account updated successfully.' });
}

async function handleToggleAdminBank(request, response, bankId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin || admin.role !== 'admin') throw httpError('Unauthorized', 401);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bankId)) throw httpError('Invalid Bank ID', 400);
  const input = await readJson(request);
  const isActive = Boolean(input.is_active);

  const result = await db.query(
    'UPDATE admin_bank_accounts SET is_active = $1, updated_at = now() WHERE id = $2 RETURNING id, is_active',
    [isActive, bankId]
  );
  if (!result.rowCount) throw httpError('Bank account not found.', 404);
  sendJson(response, 200, { ok: true, is_active: result.rows[0].is_active, message: 'Bank status updated.' });
}

async function handleDeleteAdminBank(request, response, bankId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin || admin.role !== 'admin') throw httpError('Unauthorized', 401);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bankId)) throw httpError('Invalid Bank ID', 400);

  await db.query('DELETE FROM admin_bank_accounts WHERE id = $1', [bankId]);
  sendJson(response, 200, { ok: true, message: 'Bank account deleted.' });
}

async function createOperator(request, response) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('Only admin can create operators.', 403);
  if (!(await allowRate(`operator-create:${admin.id}`, 30, 15 * 60_000))) throw httpError('Too many operator updates; please try again later.', 429);
  const input = await readJson(request, 3_000_000);
  const operatorName = String(input.operatorName || '').trim();
  const serviceType = String(input.serviceType || '').trim();
  const operatorCode = String(input.operatorCode || '').trim().toUpperCase();
  const serviceTypes = ['Mobile Recharge', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'Insurance', 'FASTag', 'Other'];
  if (operatorName.length < 2 || operatorName.length > 100) throw httpError('Operator Name must be between 2 and 100 characters.', 400);
  if (!serviceTypes.includes(serviceType)) throw httpError('Service Type is required.', 400);
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(operatorCode)) throw httpError('Operator Code must be 2-40 letters, numbers, dot, underscore or hyphen.', 400);
  const moneyToMinor = (value, label, allowZero = false) => {
    const textValue = String(value ?? '').trim();
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(textValue)) throw httpError(`${label} amount is invalid.`, 400);
    const [whole, fraction = ''] = textValue.split('.');
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    if ((!allowZero && minor < 1n) || minor > 10_000_000_000n) throw httpError(`${label} must be between 0 and 100,000,000.`, 400);
    return minor;
  };
  const minimumMinor = moneyToMinor(input.minimumAmount, 'Minimum Amount', true);
  const maximumMinor = moneyToMinor(input.maximumAmount, 'Maximum Amount');
  if (maximumMinor < minimumMinor) throw httpError('Maximum Amount cannot be less than Minimum Amount.', 400);
  const stopInput = String(input.stopAmounts || '').trim();
  const stopAmounts = stopInput ? stopInput.split(',').map((item) => moneyToMinor(item.trim(), 'Stop Amount')) : [];
  if (stopAmounts.length > 100) throw httpError('Stop Amounts count must be less than 100.', 400);
  let operatorNumberLength = null;
  if (input.operatorNumberLength !== undefined && String(input.operatorNumberLength).trim() !== '') {
    operatorNumberLength = Number(input.operatorNumberLength);
    if (!Number.isInteger(operatorNumberLength) || operatorNumberLength < 1 || operatorNumberLength > 30) throw httpError('Operator Number Length must be between 1 and 30.', 400);
  }
  const rawParameters = input.parameters === undefined ? [] : input.parameters;
  if (!Array.isArray(rawParameters) || rawParameters.length > 30) throw httpError('Bill Payment Parameters count must be up to 30.', 400);
  const parameterTypes = ['text', 'number', 'mobile', 'date', 'dropdown'];
  const keys = new Set();
  const parameters = rawParameters.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw httpError('Parameter row is invalid.', 400);
    const name = String(item.name || '').trim();
    const hint = String(item.hint || '').trim();
    const type = String(item.type || '').trim();
    const options = String(item.options || '').trim();
    const key = String(item.key || '').trim();
    if (!name.length || name.length > 80 || hint.length > 160 || options.length > 500 || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) || !parameterTypes.includes(type)) throw httpError('Bill Payment Parameter ka Name, Hint, Type, Option ya Key sahi karein.', 400);
    if (keys.has(key.toLowerCase())) throw httpError('Har parameter ka Key alag hona chahiye.', 400);
    keys.add(key.toLowerCase());
    if (type === 'dropdown' && !options) throw httpError('Dropdown parameter ke List / Option bharna zaroori hai.', 400);
    return { name, hint, type, options, key };
  });
  let logoData = null;
  let logoMime = null;
  if (input.logoData || input.logo_data_b64) {
    logoData = Buffer.from(input.logoData || input.logo_data_b64, 'base64');
    logoMime = String(input.logoMime || input.logo_mime || 'image/png').trim();
    if (logoData.length > 2 * 1024 * 1024) throw httpError('Operator logo must be under 2 MB.', 400);
  }

  const marginPercentToNumber = (value, defaultVal, label) => {
    if (value === undefined || value === null || String(value).trim() === '') return defaultVal;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 100) throw httpError(`${label} must be a number between 0 and 100%.`, 400);
    return Math.round(num * 100) / 100;
  };
  const minMarginPercent = marginPercentToNumber(input.minimumMarginPercent ?? input.minimum_margin_percent, 0.00, 'Minimum Margin %');
  const maxMarginPercent = marginPercentToNumber(input.maximumMarginPercent ?? input.maximum_margin_percent, 100.00, 'Maximum Margin %');
  if (maxMarginPercent < minMarginPercent) throw httpError('Maximum Margin % cannot be less than Minimum Margin %.', 400);

  const checkROffer = Boolean(input.checkROffer);
  const heavyRefresh = Boolean(input.heavyRefresh);
  const editAmount = Boolean(input.editAmount);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const saved = await client.query(
      `INSERT INTO operator_definitions
       (operator_name, service_type, operator_code, minimum_amount_minor, maximum_amount_minor,
        stop_amounts_minor, operator_number_length, bill_payment_parameters, logo_data, logo_mime, created_by,
        minimum_margin_percent, maximum_margin_percent, check_r_offer, heavy_refresh, edit_amount)
       VALUES ($1, $2, $3, $4, $5, $6::bigint[], $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id, operator_name, operator_code, created_at`,
      [operatorName, serviceType, operatorCode, minimumMinor.toString(), maximumMinor.toString(), stopAmounts.map(String), operatorNumberLength, JSON.stringify(parameters), logoData, logoMime, admin.id, minMarginPercent, maxMarginPercent, checkROffer, heavyRefresh, editAmount],
    );
    await client.query(
      'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1, $2, $3, $4, $5)',
      [admin.id, 'operator_created', 'operator_definition', saved.rows[0].id, { operatorCode, serviceType }],
    );
    await client.query('COMMIT');
    sendJson(response, 201, { id: saved.rows[0].id, operatorName: saved.rows[0].operator_name, operatorCode: saved.rows[0].operator_code });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') throw httpError('This Operator Code already exists.', 409);
    throw error;
  } finally {
    client.release();
  }
}

async function updateOperator(request, response, operatorId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('Only Admin can update operators.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operatorId)) throw httpError('Operator ID is invalid.', 400);
  if (!(await allowRate(`operator-update:${admin.id}`, 30, 15 * 60_000))) throw httpError('Too many operator updates; please try again later.', 429);
  const input = await readJson(request, 3_000_000);
  const operatorName = String(input.operatorName || '').trim();
  const serviceType = String(input.serviceType || '').trim();
  const operatorCode = String(input.operatorCode || '').trim().toUpperCase();
  const serviceTypes = ['Mobile Recharge', 'DTH', 'Postpaid', 'Electricity', 'Gas', 'Water', 'Broadband', 'Insurance', 'FASTag', 'Other'];
  if (operatorName.length < 2 || operatorName.length > 100) throw httpError('Operator Name must be between 2 and 100 characters.', 400);
  if (!serviceTypes.includes(serviceType)) throw httpError('Service Type is required.', 400);
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(operatorCode)) throw httpError('Operator Code must be 2-40 letters, numbers, dot, underscore or hyphen.', 400);
  const moneyToMinor = (value, label, allowZero = false) => {
    const text = String(value ?? '').trim();
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) throw httpError(`${label} amount is invalid.`, 400);
    const [whole, fraction = ''] = text.split('.');
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    if ((!allowZero && minor < 1n) || minor > 10_000_000_000n) throw httpError(`${label} must be between 0 and 100,000,000.`, 400);
    return minor;
  };
  const minimumMinor = moneyToMinor(input.minimumAmount, 'Minimum Amount', true);
  const maximumMinor = moneyToMinor(input.maximumAmount, 'Maximum Amount');
  if (maximumMinor < minimumMinor) throw httpError('Maximum Amount cannot be less than Minimum Amount.', 400);
  const stopInput = String(input.stopAmounts || '').trim();
  const stopAmounts = stopInput ? stopInput.split(',').map((item) => moneyToMinor(item.trim(), 'Stop Amount')) : [];
  if (stopAmounts.length > 100) throw httpError('Stop Amounts count must be less than 100.', 400);
  let numberLength = null;
  if (String(input.operatorNumberLength ?? '').trim()) {
    numberLength = Number(input.operatorNumberLength);
    if (!Number.isInteger(numberLength) || numberLength < 1 || numberLength > 30) throw httpError('Operator Number Length must be between 1 and 30.', 400);
  }

  const marginPercentToNumber = (value, defaultVal, label) => {
    if (value === undefined || value === null || String(value).trim() === '') return defaultVal;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 100) throw httpError(`${label} must be a number between 0 and 100%.`, 400);
    return Math.round(num * 100) / 100;
  };
  const minMarginPercent = marginPercentToNumber(input.minimumMarginPercent ?? input.minimum_margin_percent, 0.00, 'Minimum Margin %');
  const maxMarginPercent = marginPercentToNumber(input.maximumMarginPercent ?? input.maximum_margin_percent, 100.00, 'Maximum Margin %');
  if (maxMarginPercent < minMarginPercent) throw httpError('Maximum Margin % cannot be less than Minimum Margin %.', 400);

  let logoData = null;
  let logoMime = null;
  if (input.logoData || input.logo_data_b64) {
    logoData = Buffer.from(input.logoData || input.logo_data_b64, 'base64');
    logoMime = String(input.logoMime || input.logo_mime || 'image/png').trim();
    if (logoData.length > 2 * 1024 * 1024) throw httpError('Operator logo must be under 2 MB.', 400);
  }
  const resetLogo = Boolean(input.resetLogo || input.reset_logo);
  let logoUpdateClause = '';
  const updateValues = [operatorId, operatorName, serviceType, operatorCode, minimumMinor.toString(), maximumMinor.toString(), stopAmounts.map(String), numberLength, minMarginPercent, maxMarginPercent];
  if (resetLogo) {
    logoUpdateClause = ', logo_data = NULL, logo_mime = NULL';
  } else if (logoData) {
    updateValues.push(logoData, logoMime);
    logoUpdateClause = `, logo_data = $${updateValues.length - 1}, logo_mime = $${updateValues.length}`;
  }

  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE operator_definitions SET operator_name=$2, service_type=$3, operator_code=$4,
           minimum_amount_minor=$5, maximum_amount_minor=$6, stop_amounts_minor=$7::bigint[],
           operator_number_length=$8, minimum_margin_percent=$9, maximum_margin_percent=$10, updated_at=now()${logoUpdateClause}
         WHERE id=$1 AND deleted_at IS NULL RETURNING id`,
        updateValues,
      );
      if (!updated.rowCount) throw httpError('Operator not found.', 404);
      await client.query(
        'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
        [admin.id, 'operator_updated', 'operator_definition', operatorId, { operatorCode, serviceType }],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') throw httpError('This Operator Code already exists.', 409);
      throw error;
    } finally { client.release(); }
  } catch (error) { throw error; }
  sendJson(response, 200, { message: 'Operator updated successfully.' });
}

async function setOperatorStatus(request, response, operatorId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('Only Admin can update operator status.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operatorId)) throw httpError('Operator ID is invalid.', 400);
  const input = await readJson(request);
  if (!(await allowRate(`operator-status:${admin.id}`, 120, 15 * 60_000))) throw httpError('Too many operator updates; please try again later.', 429);

  const updates = [];
  const params = [operatorId];
  const pushVal = (col, val) => { params.push(val); updates.push(`${col} = $${params.length}`); };

  if (input.status !== undefined) {
    if (!['active', 'inactive'].includes(input.status)) throw httpError('Status must be Active or Inactive.', 400);
    pushVal('status', input.status);
  }
  if (input.apiStatus !== undefined) {
    if (!['active', 'inactive'].includes(input.apiStatus)) throw httpError('API Status must be Active or Inactive.', 400);
    pushVal('api_status', input.apiStatus);
  }
  if (input.retailStatus !== undefined) {
    if (!['active', 'inactive'].includes(input.retailStatus)) throw httpError('Retail Status must be Active or Inactive.', 400);
    pushVal('retail_status', input.retailStatus);
  }
  if (input.trafficStatus !== undefined) {
    const trafficVal = String(input.trafficStatus || '').toUpperCase();
    if (!['START', 'STOP'].includes(trafficVal)) throw httpError('Traffic Status must be START or STOP.', 400);
    pushVal('traffic_status', trafficVal);
  }
  if (!updates.length) throw httpError('No valid status field provided.', 400);

  const result = await db.query(
    `UPDATE operator_definitions SET ${updates.join(', ')}, updated_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING id, status, api_status, retail_status, traffic_status`,
    params,
  );
  if (!result.rowCount) throw httpError('Operator not found.', 404);
  await db.query(
    'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
    [admin.id, 'operator_status_updated', 'operator_definition', operatorId, input],
  );
  sendJson(response, 200, result.rows[0]);
}

async function deleteOperator(request, response, operatorId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('Only Admin can delete operators.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operatorId)) throw httpError('Operator ID is invalid.', 400);
  await readJson(request);
  if (!(await allowRate(`operator-delete:${admin.id}`, 30, 15 * 60_000))) throw httpError('Too many operator updates; please try again later.', 429);
  const result = await db.query(
    `UPDATE operator_definitions SET status='inactive', deleted_at=now(), updated_at=now()
     WHERE id=$1 AND deleted_at IS NULL RETURNING id`, [operatorId],
  );
  if (!result.rowCount) throw httpError('Operator not found.', 404);
  await db.query(
    'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
    [admin.id, 'operator_deleted', 'operator_definition', operatorId, {}],
  );
  sendJson(response, 200, { message: 'Operator deleted successfully.' });
}

async function requireAdminAndUser(request, userId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('This feature is only available to Admin.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) throw httpError('User ID is invalid.', 400);
  return admin;
}

async function updateManagedUser(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  if (!(await allowRate(`admin-user-update:${admin.id}`, 40, 15 * 60_000))) throw httpError('Too many user updates; please try again later.', 429);
  const input = await readJson(request);
  const name = String(input.name || '').trim();
  const mobile = normalizeIndianMobile(input.mobile);
  const emailInput = String(input.email || '').trim().toLowerCase();
  const email = emailInput || null;
  const address = String(input.address || '').trim();
  const parentInput = String(input.parentUser || '').trim();
  if (name.length < 2 || name.length > 80) throw httpError('Name must be between 2 and 80 characters.', 400);
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw httpError('Please enter a valid email address.', 400);
  if (address.length > 300) throw httpError('Address cannot exceed 300 characters.', 400);
  if (parentInput.length > 80) throw httpError('Parent User ID cannot exceed 80 characters.', 400);
  let parentId = null;
  if (parentInput) {
    const parent = await db.query(
      `SELECT id FROM users WHERE role='user' AND deleted_at IS NULL AND status='active'
       AND (lower(username)=lower($1) OR id::text=$1) LIMIT 1`, [parentInput],
    );
    if (!parent.rowCount) throw httpError('Given Parent User ID not found or inactive.', 400);
    parentId = parent.rows[0].id;
    if (parentId === userId) throw httpError('User cannot be their own Parent.', 400);
    const cycle = await db.query(
      `WITH RECURSIVE descendants(id) AS (
         SELECT id FROM users WHERE parent_user_id=$1
         UNION
         SELECT u.id FROM users u JOIN descendants d ON u.parent_user_id=d.id
       ) SELECT EXISTS(SELECT 1 FROM descendants WHERE id=$2) AS creates_cycle`,
      [userId, parentId],
    );
    if (cycle.rows[0].creates_cycle) throw httpError('This Parent creates a circular link in user hierarchy.', 400);
  }
  let result;
  try {
    result = await db.query(
      `UPDATE users SET name=$2, email=$3, phone_ciphertext=$4, phone_lookup_hash=$5,
         address=$6, parent_user_id=$7, updated_at=now()
       WHERE id=$1 AND role='user' AND deleted_at IS NULL RETURNING id`,
      [userId, name, email, encryptMobile(mobile), lookupMobile(mobile), address || null, parentId],
    );
  } catch (error) {
    if (error.code === '23505') throw httpError('This mobile or email is already in use by another account.', 409);
    throw error;
  }
  if (!result.rowCount) throw httpError('User not found.', 404);
  await db.query(
    'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
    [admin.id, 'user_updated', 'user', userId, { emailChanged: true, mobileChanged: true, addressChanged: true, parentChanged: true }],
  ).catch(() => {});
  sendJson(response, 200, { message: 'User details updated successfully.' });
}

async function changeManagedUserPassword(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  if (!(await allowRate(`admin-user-password:${admin.id}`, 20, 15 * 60_000))) throw httpError('Too many password updates; please try again later.', 429);
  const input = await readJson(request);
  const password = String(input.password || '');
  if (!password || password.length < 6 || password.length > 128) {
    throw httpError('Password must be between 6 and 128 characters (numbers, letters and special characters allowed).', 400);
  }
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query("UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1 AND role='user' AND deleted_at IS NULL RETURNING id", [userId, passwordHash]);
    if (!updated.rowCount) throw httpError('User not found.', 404);
    await client.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
    await client.query('INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)', [admin.id, 'user_password_changed', 'user', userId, {}]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }

  try {
    const uRes = await db.query(
      'SELECT name, username, email, phone_ciphertext FROM users WHERE id = $1 LIMIT 1',
      [userId],
    );
    if (uRes.rowCount > 0) {
      const u = uRes.rows[0];
      let mobile = '';
      if (u.phone_ciphertext && typeof decryptMobile === 'function') {
        try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
      }
      const reqHost = request.headers['x-forwarded-host'] || request.headers.host || '127.0.0.1:3000';
      const reqProto = request.headers['x-forwarded-proto'] || (IS_PRODUCTION ? 'https' : 'http');
      sendNotificationEvent({
        db,
        decryptServiceConfig,
        eventKey: 'admin_password_reset',
        userId,
        userName: u.name || u.username,
        recipientMobile: mobile || undefined,
        recipientEmail: u.email || undefined,
        params: {
          name: u.name || u.username,
          username: u.username,
          password,
          date_time: new Date().toLocaleString('en-IN'),
          login_url: `${reqProto}://${reqHost}/login`,
        },
      }).catch((err) => console.warn('[Admin Password Reset Notification Error]', err.message));
    }
  } catch (_) {}

  sendJson(response, 200, { message: 'Password updated and previous login sessions terminated.' });
}

async function setManagedUserStatus(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  const input = await readJson(request);
  if (!['active', 'blocked', 'pending'].includes(input.status)) throw httpError('Status must be Active, Inactive or Pending.', 400);
  if (!(await allowRate(`admin-user-status:${admin.id}`, 60, 15 * 60_000))) throw httpError('Too many user status updates; please try again later.', 429);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query("UPDATE users SET status=$2, updated_at=now() WHERE id=$1 AND role='user' AND deleted_at IS NULL RETURNING id", [userId, input.status]);
    if (!updated.rowCount) throw httpError('User not found.', 404);
    if (input.status !== 'active') await client.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
    await client.query('INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)', [admin.id, `user_${input.status}`, 'user', userId, {}]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
  sendJson(response, 200, { status: input.status });
}

async function deleteManagedUser(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  await readJson(request);
  if (!(await allowRate(`admin-user-delete:${admin.id}`, 15, 15 * 60_000))) throw httpError('Too many user delete requests; please try again later.', 429);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query("UPDATE users SET status='blocked', deleted_at=now(), updated_at=now() WHERE id=$1 AND role='user' AND deleted_at IS NULL RETURNING id", [userId]);
    if (!updated.rowCount) throw httpError('User not found.', 404);
    await client.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
    await client.query('INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)', [admin.id, 'user_deleted', 'user', userId, { softDelete: true }]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
  sendJson(response, 200, { message: 'User account deactivated and archived.' });
}

async function restoreManagedUser(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  await readJson(request);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const restored = await client.query(
      "UPDATE users SET status='active', deleted_at=NULL, updated_at=now() WHERE id=$1 AND role='user' AND deleted_at IS NOT NULL RETURNING id, username",
      [userId],
    );
    if (!restored.rowCount) throw httpError('Deleted user not found.', 404);
    await client.query(
      'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
      [admin.id, 'user_restored', 'user', userId, { username: restored.rows[0].username }],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
  sendJson(response, 200, { ok: true, message: 'User account restored to active Users List.' });
}

async function getManagedUserMargins(request, response, userId) {
  await requireAdminAndUser(request, userId);
  const userResult = await db.query("SELECT id FROM users WHERE id=$1 AND role='user' AND deleted_at IS NULL", [userId]);
  if (!userResult.rowCount) throw httpError('User not found.', 404);
  const result = await db.query(
    `SELECT o.operator_name, m.circle_name, m.commission_percent, m.is_active
     FROM buyer_margin_settings m JOIN operator_definitions o ON o.id=m.operator_id
     WHERE m.user_id=$1 AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 100`, [userId],
  );
  const buyer = result.rows.map((row) => ({ operatorName: row.operator_name, circleName: row.circle_name, commissionPercent: String(row.commission_percent), active: row.is_active }));
  sendJson(response, 200, { buyer });
}

async function getManagedUserConfigure(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  const userRes = await db.query(
    `SELECT id, username, name, email, callback_url, api_token, api_token_preview
     FROM users WHERE id = $1 AND role = 'user' AND deleted_at IS NULL`,
    [userId],
  );
  if (!userRes.rowCount) throw httpError('User not found.', 404);
  const user = userRes.rows[0];

  const ipRes = await db.query(
    `SELECT id, ip_address, status, created_at FROM user_whitelisted_ips
     WHERE user_id = $1 ORDER BY created_at ASC`,
    [userId],
  );

  sendJson(response, 200, {
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email || '',
      callbackUrl: user.callback_url || '',
      apiToken: '',
      apiTokenPreview: user.api_token_preview || (user.api_token ? maskApiToken(user.api_token) : ''),
    },
    ips: ipRes.rows.map((r) => r.ip_address),
  });
}

async function updateManagedUserConfigure(request, response, userId) {
  const admin = await requireAdminAndUser(request, userId);
  const input = await readJson(request);

  const callbackUrl = String(input.callbackUrl || '').trim();
  if (callbackUrl) {
    if (callbackUrl.length > 2000) throw httpError('Callback URL cannot exceed 2000 characters.', 400);
    try {
      const u = new URL(callbackUrl);
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
    } catch {
      throw httpError('Please enter a valid HTTP/HTTPS Callback URL.', 400);
    }
  }

  let rawToken = String(input.apiToken || '').trim();
  let generatedToken = '';
  if (rawToken) {
    if (rawToken.length < 8 || rawToken.length > 128) throw httpError('API Token must be between 8 and 128 characters.', 400);
    if (!/^[a-zA-Z0-9_\-]+$/.test(rawToken)) throw httpError('API Token contains invalid characters.', 400);
  } else if (input.regenerateToken === true) {
    rawToken = generateRawApiToken();
    generatedToken = rawToken;
  }

  const tokenHash = rawToken ? hashApiToken(rawToken) : null;
  const tokenPreview = rawToken ? maskApiToken(rawToken) : null;
  if (tokenHash) {
    const existingToken = await db.query(
      'SELECT id FROM users WHERE (api_token_hash = $1 OR api_token = $2) AND id != $3 AND deleted_at IS NULL',
      [tokenHash, rawToken, userId],
    );
    if (existingToken.rowCount) throw httpError('This API Token is already in use by another user.', 400);
  }

  let rawIps = [];
  if (Array.isArray(input.ips)) {
    rawIps = input.ips;
  } else if (typeof input.ips === 'string') {
    rawIps = input.ips.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
  }
  const cleanIps = [...new Set(rawIps.map((s) => String(s).trim()).filter(Boolean))];
  for (const ip of cleanIps) {
    if (!net.isIP(ip)) throw httpError(`Invalid IP address: ${ip}`, 400);
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const updated = tokenHash
      ? await client.query(
          `UPDATE users SET callback_url = $1, api_token = NULL, api_token_hash = $2, api_token_preview = $3, updated_at = now()
           WHERE id = $4 AND role = 'user' AND deleted_at IS NULL RETURNING id, api_token_preview`,
          [callbackUrl || null, tokenHash, tokenPreview, userId],
        )
      : await client.query(
          `UPDATE users SET callback_url = $1, updated_at = now()
           WHERE id = $2 AND role = 'user' AND deleted_at IS NULL RETURNING id, api_token_preview`,
          [callbackUrl || null, userId],
        );
    if (!updated.rowCount) throw httpError('User not found.', 404);

    await client.query('DELETE FROM user_whitelisted_ips WHERE user_id = $1', [userId]);
    for (const ip of cleanIps) {
      await client.query(
        `INSERT INTO user_whitelisted_ips (user_id, ip_address, status)
         VALUES ($1, $2, 'approved')
         ON CONFLICT (user_id, ip_address) DO UPDATE SET status = 'approved'`,
        [userId, ip],
      );
    }

    await client.query(
      'INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
      [admin.id, 'user_configure_updated', 'user', userId, { callbackUrl, apiTokenPreview: tokenPreview || updated.rows[0].api_token_preview || '', ipsCount: cleanIps.length }],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  sendJson(response, 200, {
    ok: true,
    message: 'User API & Webhook configuration saved successfully.',
    callbackUrl,
    apiTokenPreview: tokenPreview || '',
    generatedToken: generatedToken || undefined,
    ips: cleanIps,
  });
}

async function handleSwitchToUser(request, response, userId) {
  checkSameOrigin(request);
  const admin = await getSession(request);
  if (!admin) throw httpError('Login required.', 401);
  if (admin.role !== 'admin') throw httpError('This feature is only available to Admin.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw httpError('User ID is invalid.', 400);
  }

  const userRes = await db.query(
    `SELECT id, username, name, role, COALESCE(user_type, 'API') AS user_type, status FROM users WHERE id = $1 AND role = 'user' AND deleted_at IS NULL`,
    [userId],
  );
  if (!userRes.rowCount) throw httpError('User not found.', 404);
  const targetUser = userRes.rows[0];
  const switchTargetUrl = String(targetUser.user_type || 'API').trim().toUpperCase() === 'USER' ? '/?service=mobile' : '/dashboard';

  const userToken = crypto.randomBytes(32).toString('base64url');
  const userTokenHash = crypto.createHash('sha256').update(userToken).digest();

  await db.query(
    `INSERT INTO user_sessions (user_id, token_hash, expires_at, impersonated_by)
     VALUES ($1, $2, now() + interval '12 hours', $3)`,
    [targetUser.id, userTokenHash, admin.id],
  );

  const adminToken = readSessionToken(request, ADMIN_SESSION_COOKIE) || readSessionToken(request, SESSION_COOKIE);

  const cookies = [
    sessionCookie(userToken, SESSION_DURATION_SECONDS),
  ];
  if (adminToken) {
    cookies.push(adminSessionCookie(adminToken, SESSION_DURATION_SECONDS));
  }

  try {
    await db.query(
      `INSERT INTO audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, 'admin_switch_to_user', 'user', $2, $3)`,
      [admin.id, targetUser.id, JSON.stringify({ userId: targetUser.username, name: targetUser.name })],
    );
  } catch (_) {}

  const accept = String(request.headers.accept || '');
  if (request.url.startsWith('/api/') || (accept.includes('application/json') && !accept.includes('text/html'))) {
    sendJson(response, 200, {
      ok: true,
      message: `Switched to user ${targetUser.username}`,
      redirect: switchTargetUrl,
      user: { id: targetUser.id, username: targetUser.username, name: targetUser.name, userType: targetUser.user_type || 'API' },
    }, { 'set-cookie': cookies });
    return;
  }

  response.writeHead(302, {
    location: switchTargetUrl,
    'set-cookie': cookies,
  });
  response.end();
}

async function handleSwitchBackToAdmin(request, response) {
  checkSameOrigin(request);
  const adminToken = readSessionToken(request, ADMIN_SESSION_COOKIE) || readSessionToken(request, SESSION_COOKIE);
  const userToken = readSessionToken(request, SESSION_COOKIE);

  if (userToken) {
    const userTokenHash = crypto.createHash('sha256').update(userToken).digest();
    await db.query(
      `UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND impersonated_by IS NOT NULL`,
      [userTokenHash],
    ).catch(() => {});
  }

  if (adminToken) {
    const adminTokenHash = crypto.createHash('sha256').update(adminToken).digest();
    const adminCheck = await db.query(
      `SELECT u.id, u.role FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.role = 'admin'`,
      [adminTokenHash],
    );
    if (adminCheck.rowCount) {
      response.writeHead(302, {
        location: '/admin/users/list',
        'set-cookie': [
          sessionCookie(adminToken, SESSION_DURATION_SECONDS),
          adminSessionCookie('', 0),
        ],
      });
      response.end();
      return;
    }
  }

  response.writeHead(302, {
    location: '/admin/login',
    'set-cookie': [
      sessionCookie('', 0),
      adminSessionCookie('', 0),
    ],
  });
  response.end();
}

async function sendFundRequestProof(request, response, requestId, allowOwner = false) {
  const session = await getSession(request);
  if (!session) throw httpError('Login required.', 401);
  if (session.role !== 'admin' && !allowOwner) throw httpError('Only admin can view this file.', 403);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw httpError('Invalid record ID.', 400);
  const result = await db.query('SELECT user_id, proof_mime, proof_data FROM wallet_fund_requests WHERE id = $1', [requestId]);
  if (!result.rowCount || !result.rows[0].proof_data) throw httpError('Image not found.', 404);
  if (session.role !== 'admin' && result.rows[0].user_id !== session.id) {
    throw httpError('Forbidden.', 403);
  }
  let proofData;
  try {
    proofData = decryptFundProof(result.rows[0].proof_data);
  } catch {
    throw httpError('Failed to decrypt proof.', 500);
  }
  response.writeHead(200, {
    'content-type': result.rows[0].proof_mime, 'content-length': proofData.length,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline',
    'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; frame-ancestors 'none';",
  });
  response.end(proofData);
}

const AUTH_CLIENT_JS = `
(() => {
  if (window.__erAuthClientInit) return;
  window.__erAuthClientInit = true;
  const byId = (id) => document.getElementById(id);
  const message = (text, isError = false) => {
    const target = byId('auth-message');
    if (!target) return;
    target.textContent = text;
    target.className = isError ? 'alert alert-danger mt-3' : 'alert alert-info mt-3';
  };
  const post = async (url, payload) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || body.message || 'Request failed.');
    return body;
  };

  const loginForm = byId('login-form');
  if (loginForm) {
    const userIdFromUrl = new URLSearchParams(location.search).get('userId');
    if (userIdFromUrl) byId('login-user-id').value = userIdFromUrl;
    let isSubmitting = false;

    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSubmitting) return;

      const submitBtn = loginForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.innerHTML : 'Login';

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Signing in...';
      }
      isSubmitting = true;

      try {
        const isPortalAdmin = window.location.pathname.startsWith('/admin');
        const payload = {
          userId: byId('login-user-id').value,
          password: byId('login-password').value,
          portal: isPortalAdmin ? 'admin' : 'user',
        };
        const otpInput = byId('login-otp');
        if (otpInput && otpInput.value) {
          payload.otp = otpInput.value.trim();
        }
        const result = await post('/api/auth/login', payload);
        if (result.requireOtp) {
          let otpGroup = byId('login-otp-group');
          if (!otpGroup) {
            otpGroup = document.createElement('div');
            otpGroup.id = 'login-otp-group';
            otpGroup.className = 'input-group mb-4';
            otpGroup.innerHTML = '<input id="login-otp" type="text" class="form-control" placeholder="Enter 6-digit OTP sent to Mobile/Email" maxlength="6" required autofocus>';
            const passEl = byId('login-password');
            const passGroup = passEl ? passEl.closest('.input-group') : null;
            if (passGroup && passGroup.parentNode) {
              passGroup.parentNode.insertBefore(otpGroup, passGroup.nextSibling);
            } else {
              loginForm.prepend(otpGroup);
            }
          }
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Verify OTP & Login';
          }
          isSubmitting = false;
          message(result.message);
          return;
        }
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<i class="fa fa-check mr-1"></i> Success! Redirecting...';
        }
        location.assign(result.redirect);
      } catch (error) {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalText;
        }
        isSubmitting = false;
        message(error.message, true);
      }
    });
  }

  const signupForm = byId('signup-form');
  if (signupForm) {
    // WhatsApp OTP button
    const btnSendWaOtp = byId('btn-send-wa-otp') || byId('send-otp');
    if (btnSendWaOtp) {
      btnSendWaOtp.addEventListener('click', async () => {
        const mobileEl = byId('signup-whatsapp') || byId('signup-mobile');
        const mobileVal = mobileEl ? mobileEl.value.trim() : '';
        if (!mobileVal || mobileVal.length < 10) {
          message('Please enter a valid 10-digit WhatsApp number.', true);
          if (mobileEl) mobileEl.focus();
          return;
        }
        btnSendWaOtp.disabled = true;
        btnSendWaOtp.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Sending...';
        try {
          const result = await post('/api/auth/otp/whatsapp', { mobile: mobileVal });
          const waRow = byId('wa-otp-row') || byId('otp-step');
          if (waRow) {
            waRow.hidden = false;
            waRow.style.display = 'block';
          }
          const waOtpInput = byId('signup-wa-otp') || byId('signup-otp');
          if (waOtpInput) waOtpInput.focus();
          message(result.message);
          btnSendWaOtp.innerHTML = '<i class="fa fa-refresh mr-1"></i> Resend OTP';
        } catch (error) {
          message(error.message, true);
          btnSendWaOtp.innerHTML = '<i class="fa fa-paper-plane mr-1"></i> Send OTP';
        } finally {
          btnSendWaOtp.disabled = false;
        }
      });
    }

    // Email OTP button
    const btnSendEmailOtp = byId('btn-send-email-otp');
    if (btnSendEmailOtp) {
      btnSendEmailOtp.addEventListener('click', async () => {
        const emailEl = byId('signup-email');
        const emailVal = emailEl ? emailEl.value.trim() : '';
        const mobileEl = byId('signup-whatsapp') || byId('signup-mobile');
        const mobileVal = mobileEl ? mobileEl.value.trim() : '';
        if (!emailVal || !emailVal.includes('@')) {
          message('Please enter a valid email address.', true);
          if (emailEl) emailEl.focus();
          return;
        }
        btnSendEmailOtp.disabled = true;
        btnSendEmailOtp.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Sending...';
        try {
          const result = await post('/api/auth/otp/email', { email: emailVal, mobile: mobileVal });
          const emailRow = byId('email-otp-row');
          if (emailRow) {
            emailRow.hidden = false;
            emailRow.style.display = 'block';
          }
          const emailOtpInput = byId('signup-email-otp');
          if (emailOtpInput) emailOtpInput.focus();
          message(result.message);
          btnSendEmailOtp.innerHTML = '<i class="fa fa-refresh mr-1"></i> Resend OTP';
        } catch (error) {
          message(error.message, true);
          btnSendEmailOtp.innerHTML = '<i class="fa fa-paper-plane mr-1"></i> Send OTP';
        } finally {
          btnSendEmailOtp.disabled = false;
        }
      });
    }

    // Pincode auto-fetch
    const pincodeInput = byId('signup-pincode');
    const stateInput = byId('signup-state');
    const cityInput = byId('signup-city');
    const countryInput = byId('signup-country');
    const pincodeFeedback = byId('pincode-feedback');
    const pincodeSpinner = byId('pincode-spinner');
    const btnFetchPincode = byId('btn-fetch-pincode');

    let lastFetchedPincode = '';
    const fetchPincodeDetails = async (pin) => {
      const cleanPin = String(pin || '').trim().replace(/\\D/g, '');
      if (cleanPin.length !== 6) {
        if (cleanPin.length > 0 && pincodeFeedback) {
          pincodeFeedback.innerHTML = '<span class="text-warning"><i class="fa fa-info-circle mr-1"></i> Pincode must be 6 digits.</span>';
        }
        return;
      }
      if (cleanPin === lastFetchedPincode) return;
      lastFetchedPincode = cleanPin;

      if (pincodeSpinner) pincodeSpinner.className = 'fa fa-spinner fa-spin';
      if (pincodeFeedback) {
        pincodeFeedback.innerHTML = '<span class="text-info"><i class="fa fa-spinner fa-spin mr-1"></i> Searching pincode details...</span>';
      }

      let data = null;
      // 1. Try direct Postal API first: https://api.postalpincode.in/pincode/{PINCODE}
      try {
        const res = await fetch('https://api.postalpincode.in/pincode/' + cleanPin, {
          signal: AbortSignal.timeout(6000),
        });
        if (res.ok) data = await res.json();
      } catch (err) {
        console.warn('Direct postal fetch error, trying proxy:', err);
      }

      // 2. Fallback to local server proxy
      if (!data) {
        try {
          const res = await fetch('/api/pincode-lookup?pincode=' + cleanPin, {
            signal: AbortSignal.timeout(6000),
          });
          if (res.ok) data = await res.json();
        } catch (err2) {
          console.warn('Proxy pincode fetch error:', err2);
        }
      }

      if (pincodeSpinner) pincodeSpinner.className = 'fa fa-search';

      if (Array.isArray(data) && data[0] && data[0].Status === 'Success' && Array.isArray(data[0].PostOffice) && data[0].PostOffice.length > 0) {
        const po = data[0].PostOffice[0];
        const state = po.State || '';
        const city = po.District || po.Division || po.Block || po.Region || '';
        const country = po.Country || 'India';

        if (stateInput) stateInput.value = state;
        if (cityInput) cityInput.value = city;
        if (countryInput) countryInput.value = country;

        if (pincodeFeedback) {
          pincodeFeedback.innerHTML = '<span class="text-success font-weight-bold"><i class="fa fa-check-circle mr-1"></i> ' + (city || '') + ', ' + (state || '') + ' (' + country + ')</span>';
        }
      } else {
        if (pincodeFeedback) {
          pincodeFeedback.innerHTML = '<span class="text-danger"><i class="fa fa-exclamation-triangle mr-1"></i> Pincode not found. Please enter State and City manually.</span>';
        }
      }
    };

    if (pincodeInput) {
      pincodeInput.addEventListener('input', () => {
        const val = pincodeInput.value.replace(/\\D/g, '').slice(0, 6);
        pincodeInput.value = val;
        if (val.length === 6) fetchPincodeDetails(val);
      });
      pincodeInput.addEventListener('blur', () => {
        if (pincodeInput.value.trim().length === 6) fetchPincodeDetails(pincodeInput.value.trim());
      });
    }
    if (btnFetchPincode && pincodeInput) {
      btnFetchPincode.addEventListener('click', () => {
        fetchPincodeDetails(pincodeInput.value.trim());
      });
    }

    // Signup Submit
    signupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submitBtn = byId('btn-submit-signup') || signupForm.querySelector('button[type="submit"]');

      const companyName = byId('signup-business-name') ? byId('signup-business-name').value.trim() : '';
      const mobile = byId('signup-whatsapp') ? byId('signup-whatsapp').value.trim() : (byId('signup-mobile') ? byId('signup-mobile').value.trim() : '');
      const email = byId('signup-email') ? byId('signup-email').value.trim() : '';
      const whatsappOtp = byId('signup-wa-otp') ? byId('signup-wa-otp').value.trim() : '';
      const emailOtp = byId('signup-email-otp') ? byId('signup-email-otp').value.trim() : '';
      const pincode = byId('signup-pincode') ? byId('signup-pincode').value.trim() : '';
      const address = byId('signup-address') ? byId('signup-address').value.trim() : '';
      const state = byId('signup-state') ? byId('signup-state').value.trim() : '';
      const city = byId('signup-city') ? byId('signup-city').value.trim() : '';
      const country = byId('signup-country') ? byId('signup-country').value.trim() : 'India';

      if (!companyName) {
        message('Please enter Company Name.', true);
        if (byId('signup-business-name')) byId('signup-business-name').focus();
        return;
      }
      if (!mobile || mobile.length < 10) {
        message('Please enter a valid 10-digit WhatsApp number.', true);
        if (byId('signup-whatsapp')) byId('signup-whatsapp').focus();
        return;
      }
      if (!whatsappOtp || whatsappOtp.length !== 6) {
        message('Please enter the 6-digit OTP received on WhatsApp.', true);
        if (byId('signup-wa-otp')) byId('signup-wa-otp').focus();
        return;
      }
      if (!email || !email.includes('@')) {
        message('Please enter a valid email address.', true);
        if (byId('signup-email')) byId('signup-email').focus();
        return;
      }
      if (!emailOtp || emailOtp.length !== 6) {
        message('Please enter the 6-digit OTP received on Email.', true);
        if (byId('signup-email-otp')) byId('signup-email-otp').focus();
        return;
      }
      if (!pincode || pincode.length !== 6) {
        message('Please enter a valid 6-digit Pincode.', true);
        if (byId('signup-pincode')) byId('signup-pincode').focus();
        return;
      }
      if (!address || address.length < 3) {
        message('Please enter full address as per GST.', true);
        if (byId('signup-address')) byId('signup-address').focus();
        return;
      }
      if (!state || !city) {
        message('State and City are required.', true);
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Creating Account...';
      }

      try {
        const result = await post('/api/auth/signup', {
          companyName,
          businessName: companyName,
          name: companyName,
          mobile,
          whatsapp: mobile,
          email,
          whatsappOtp,
          otp: whatsappOtp,
          emailOtp,
          pincode,
          address,
          state,
          city,
          country,
        });
        signupForm.hidden = true;
        signupForm.style.display = 'none';
        const credentials = byId('signup-credentials');
        if (credentials) {
          credentials.hidden = false;
          credentials.style.display = 'block';
        }
        if (byId('created-company-name')) byId('created-company-name').textContent = result.companyName || companyName;
        if (byId('created-user-id')) byId('created-user-id').textContent = result.userId;
        if (byId('created-password')) byId('created-password').innerHTML = '<span class="text-success"><i class="fa fa-lock mr-1"></i> Sent on WhatsApp and Email</span>';
        if (byId('credentials-warning')) byId('credentials-warning').textContent = result.message;
        if (byId('created-login-link')) byId('created-login-link').href = '/admin/login?userId=' + encodeURIComponent(result.userId);
        message('Account created successfully!', false);
      } catch (error) {
        message(error.message, true);
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa fa-user-plus mr-1"></i> Verify &amp; Register Account';
        }
      }
    });
  }

  const resetOtpButton = byId('reset-send-otp');
  if (resetOtpButton) resetOtpButton.addEventListener('click', async () => {
    try {
      const result = await post('/api/auth/password-reset-otp', { mobile: byId('reset-mobile').value });
      byId('reset-otp-step').hidden = false;
      byId('reset-otp').focus();
      message(result.message || 'OTP has been sent on WhatsApp.');
    } catch (error) {
      message(error.message, true);
    }
  });

  const resetForm = byId('reset-password-form');
  if (resetForm) resetForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = byId('reset-password').value;
    if (password !== byId('reset-password-confirm').value) {
      message('Both passwords must match.', true);
      return;
    }
    try {
      const result = await post('/api/auth/password-reset', {
        mobile: byId('reset-mobile').value,
        otp: byId('reset-otp').value,
        password,
      });
      resetForm.hidden = true;
      message(result.message);
    } catch (error) {
      message(error.message, true);
    }
  });

  document.querySelectorAll('a').forEach((anchor) => {
    if (anchor.textContent.trim().toLowerCase() === 'sign out') {
      anchor.id = 'logout-button';
      anchor.href = '/logout';
    }
  });

  const logoutButton = byId('logout-button');
  if (logoutButton) logoutButton.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      const res = await post('/api/auth/logout', { reason: 'manual' });
      location.assign(res?.redirect || '/');
    } catch (error) {
      location.assign('/');
    }
  });

  // 30-Minute Inactivity Auto-Logout & Immediate Browser-Close Logout Guard (Admin + User panels)
  const currPath = String(window.location.pathname || '/');
  const isAuthScreen = currPath === '/' || currPath === '/login' || currPath === '/admin/login' || currPath === '/signup' || currPath === '/forgot-password';
  if (!isAuthScreen && !window.__erSessionGuardActive) {
    window.__erSessionGuardActive = true;
    const IDLE_LIMIT_MS = 30 * 60 * 1000;
    const TAB_ID = 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const TABS_KEY = 'er_active_tabs_v1';
    const ACT_KEY = 'er_last_user_activity_v1';
    let lastLocalActivity = Date.now();
    let lastSentActivity = 0;
    let isNavigatingAway = false;

    const readTabs = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(TABS_KEY) || '{}');
        const now = Date.now();
        const clean = {};
        for (const k of Object.keys(raw || {})) {
          if (now - Number(raw[k] || 0) < 90000) clean[k] = Number(raw[k]);
        }
        return clean;
      } catch (_) { return {}; }
    };
    const registerTab = () => {
      try {
        const tabs = readTabs();
        tabs[TAB_ID] = Date.now();
        localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
      } catch (_) {}
    };
    const unregisterTabAndCheckLast = () => {
      try {
        const tabs = readTabs();
        delete tabs[TAB_ID];
        localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
        return Object.keys(tabs).length === 0;
      } catch (_) { return true; }
    };

    const markUserActivity = () => {
      const now = Date.now();
      lastLocalActivity = now;
      try { localStorage.setItem(ACT_KEY, String(now)); } catch (_) {}
    };

    registerTab();
    markUserActivity();

    ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'].forEach((evName) => {
      window.addEventListener(evName, markUserActivity, { passive: true });
    });

    const getEffectiveLastActivity = () => {
      try {
        const shared = Number(localStorage.getItem(ACT_KEY) || 0);
        return Math.max(lastLocalActivity, shared);
      } catch (_) { return lastLocalActivity; }
    };

    const redirectToPortalLogin = () => {
      const isAdminArea = currPath.startsWith('/admin');
      if (isAdminArea) {
        location.replace('/admin/login?reason=timeout');
      } else if (currPath.startsWith('/recharge')) {
        location.replace('/signup?reason=timeout');
      } else {
        location.replace('/login?reason=timeout');
      }
    };

    const isAdminArea = currPath.startsWith('/admin');
    let isSameTabNavigation = false;

    const sendKeepalivePing = async (activeFlag) => {
      if (isNavigatingAway) return;
      try {
        const res = await fetch('/api/auth/keepalive', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ active: activeFlag, isAdmin: isAdminArea }),
        });
        if (activeFlag && res.ok) lastSentActivity = Date.now();
        if (res.status === 401) {
          isNavigatingAway = true;
          redirectToPortalLogin();
        }
      } catch (_) {}
    };

    // Cancel any transient pagehide beacon immediately when the new page loads in the same tab
    void sendKeepalivePing(true);

    document.addEventListener('click', (ev) => {
      const anchor = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (anchor) {
        const href = anchor.getAttribute('href') || '';
        const target = (anchor.getAttribute('target') || '').toLowerCase();
        if (href && !href.startsWith('#') && !href.startsWith('javascript:') && target !== '_blank') {
          isSameTabNavigation = true;
          setTimeout(() => { isSameTabNavigation = false; }, 4000);
        }
      }
    }, true);

    document.addEventListener('submit', () => {
      isSameTabNavigation = true;
      setTimeout(() => { isSameTabNavigation = false; }, 4000);
    }, true);

    setInterval(async () => {
      if (isNavigatingAway) return;
      registerTab();
      const now = Date.now();
      const idleMs = now - getEffectiveLastActivity();
      if (idleMs >= IDLE_LIMIT_MS) {
        isNavigatingAway = true;
        try { await post('/api/auth/logout', { reason: 'inactivity_30m' }); } catch (_) {}
        redirectToPortalLogin();
        return;
      }
      const hasRecentInput = (now - lastLocalActivity) < 30000 && lastLocalActivity > lastSentActivity;
      await sendKeepalivePing(hasRecentInput);
    }, 15000);

    const handlePageExit = () => {
      const isLastTab = unregisterTabAndCheckLast();
      if (!isSameTabNavigation && isLastTab && navigator.sendBeacon) {
        const blob = new Blob(['{}'], { type: 'application/json' });
        navigator.sendBeacon('/api/auth/window-closing', blob);
      }
    };
    window.addEventListener('pagehide', handlePageExit);
  }
})();
`;

// 3) Route allow-list: Add new business handlers here.
const routes = new Map([
  ['GET /health', async () => ({
    statusCode: 200,
    body: { status: 'ok', service: 'recharge', timestamp: new Date().toISOString(), uptime: Math.floor(process.uptime()) },
  })],
  ['GET /ping', async () => ({
    statusCode: 200,
    body: { status: 'pong', timestamp: new Date().toISOString() },
  })],
]);

// Auto Keep-Alive Pinger (Render Free Tier Sleep Prevention)
function startKeepAlivePinger() {
  const targetUrl = (process.env.PING_URL || process.env.RENDER_EXTERNAL_URL || 'https://easyrechargesolution.com').trim();
  if (!targetUrl || targetUrl.includes('localhost') || targetUrl.includes('127.0.0.1')) return;

  const pingEndpoint = targetUrl.replace(/\/$/, '') + '/health';
  const INTERVAL_MS = 4 * 60 * 1000; // Ping every 4 minutes (Render sleeps after 15 minutes)

  setInterval(() => {
    fetch(pingEndpoint)
      .then((res) => {
        if (res.ok) {
          // console.log(`[Keep-Alive] Pinged ${pingEndpoint} - HTTP ${res.status}`);
        }
      })
      .catch((err) => {
        console.warn(`[Keep-Alive Warning] Ping failed:`, err.message);
      });
  }, INTERVAL_MS).unref();
}
startKeepAlivePinger();

async function handleRequest(request, response) {
  const startedAt = Date.now();
  let statusCode = 500;
  let url;

  try {
    // Prevent invalid URLs and unsupported HTTP methods. Query strings not logged or returned.
    url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname.length > 2_048) {
      statusCode = 414;
      sendJson(response, statusCode, { error: 'URL is too long.' });
      return;
    }

    // Buyer WebService API Endpoints (Recharge, Status, Balance, Dispute, Operators, Operator Lookup)
    if (url.pathname === '/webservices/api/recharge') {
      await handleBuyerRecharge(request, response, url);
      return;
    }
    if (url.pathname === '/webservices/api/status' || url.pathname === '/webservices/api/statusByRefId') {
      await handleBuyerStatus(request, response, url);
      return;
    }
    if (url.pathname === '/webservices/api/balance') {
      await handleBuyerBalance(request, response, url);
      return;
    }
    if (url.pathname === '/webservices/api/dispute' || url.pathname === '/webservices/api/complain') {
      await handleBuyerDispute(request, response, url);
      return;
    }
    if (url.pathname === '/webservices/api/operators') {
      await handleBuyerOperators(request, response, url);
      return;
    }
    if (url.pathname === '/webservices/api/operator-lookup' || url.pathname === '/webservices/api/operator-look') {
      await handleBuyerOperatorLookup(request, response, url);
      return;
    }
    if (url.pathname === '/api/buyer/credentials') {
      const session = await getSession(request);
      if (!session) {
        sendJson(response, 401, { error: 'Login required' });
        return;
      }
      if (session.userType === 'USER') {
        sendJson(response, 403, { error: 'API credentials are only available for API User accounts.' });
        return;
      }
      await handleGetCredentials(request, response, session);
      return;
    }

    // Per-API Supplier Webhook Receiver (GET or POST /CallBack/api/:slug)
    const supplierCbMatch = url.pathname.match(/^\/CallBack\/api\/([^/?#]+)$/i);
    if (supplierCbMatch && (request.method === 'GET' || request.method === 'POST')) {
      let bodyPayload = {};
      if (request.method === 'POST') {
        try { bodyPayload = await readWebhookPayload(request); } catch (_) { bodyPayload = {}; }
      }
      await handleSupplierCallbackWebhook(request, response, decodeURIComponent(supplierCbMatch[1]), url.searchParams, bodyPayload);
      statusCode = response.statusCode || 200;
      return;
    }

    // Admin Payment Bank Management Page & API (All HTTP Methods)
    if (url.pathname === '/admin/payments/manage-bank-detail' || url.pathname === '/admin/payment/bank-list' || url.pathname === '/admin/payment/banks') {
      const admin = await getSession(request);
      if (!admin) throw httpError('login required', 401);
      if (admin.role !== 'admin') throw httpError('admin access required', 403);
      await sendAdminBankListPage(admin, response, url.pathname);
      statusCode = 200;
      return;
    }
    if (url.pathname === '/api/admin/payment/banks') {
      if (request.method === 'GET' || request.method === 'HEAD') {
        await handleGetAdminBanks(request, response);
        statusCode = 200;
        return;
      }
      if (request.method === 'POST') {
        await handleCreateAdminBank(request, response);
        statusCode = response.statusCode || 201;
        return;
      }
    }
    const adminBankUpdateMatch = url.pathname.match(/^\/api\/admin\/payment\/banks\/([0-9a-f-]{36})$/i);
    if (adminBankUpdateMatch) {
      if (request.method === 'PUT' || request.method === 'POST') {
        await handleUpdateAdminBank(request, response, adminBankUpdateMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
      if (request.method === 'DELETE') {
        await handleDeleteAdminBank(request, response, adminBankUpdateMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
    }
    const adminBankToggleMatch = url.pathname.match(/^\/api\/admin\/payment\/banks\/([0-9a-f-]{36})\/toggle$/i);
    if (adminBankToggleMatch) {
      if (request.method === 'PATCH' || request.method === 'POST') {
        await handleToggleAdminBank(request, response, adminBankToggleMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
    }
    const adminBankDeleteMatch = url.pathname.match(/^\/api\/admin\/payment\/banks\/([0-9a-f-]{36})\/delete$/i);
    if (adminBankDeleteMatch) {
      if (request.method === 'POST' || request.method === 'DELETE') {
        await handleDeleteAdminBank(request, response, adminBankDeleteMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      if (['/', '/home', '/about', '/about-us', '/contact', '/contact-us', '/terms', '/terms-and-conditions'].includes(url.pathname)) {
        let activePage = 'home';
        if (url.pathname.startsWith('/about')) activePage = 'about';
        else if (url.pathname.startsWith('/contact')) activePage = 'contact';
        else if (url.pathname.startsWith('/terms')) activePage = 'terms';
        const session = await getSession(request).catch(() => null);
        await sendFrontLandingPage(request, response, activePage, session, url.searchParams);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/logo' || url.pathname === '/assets/website-logo' || url.pathname === '/api/website/logo') {
        try {
          const row = await getCachedSetting(db, 'media_logo', async () => {
            const res = await db.query('SELECT logo_data, logo_mime, logo_url FROM website_settings WHERE id = 1');
            return res.rows[0] || null;
          }, 60_000);
          if (row && row.logo_data) {
            response.writeHead(200, {
              'content-type': row.logo_mime || 'image/png',
              'content-length': row.logo_data.length,
              'cache-control': 'public, max-age=60',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.logo_data);
            statusCode = 200;
            return;
          }
          if (row && row.logo_url) {
            response.writeHead(302, { location: row.logo_url });
            response.end();
            statusCode = 302;
            return;
          }
        } catch (_) {}
        const defaultLogo = getDefaultLogoSvg('Easy Recharge', 'RECHARGE PLATFORM');
        response.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'content-length': Buffer.byteLength(defaultLogo),
          'cache-control': 'public, max-age=300',
        });
        response.end(defaultLogo);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/downloads/easy-recharge-app.apk' || url.pathname === '/api/app/download-apk') {
        statusCode = await serveApkDownload(request, response);
        return;
      }

      if (url.pathname === '/api/mobile/dashboard' && request.method === 'GET') {
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        statusCode = await handleMobileDashboard(session, response);
        return;
      }

      if (url.pathname === '/api/favicon' || url.pathname === '/favicon.ico' || url.pathname === '/assets/website-favicon') {
        try {
          const row = await getCachedSetting(db, 'media_favicon', async () => {
            const res = await db.query('SELECT favicon_data, favicon_mime, favicon_url FROM website_settings WHERE id = 1');
            return res.rows[0] || null;
          }, 60_000);
          if (row && row.favicon_data) {
            response.writeHead(200, {
              'content-type': row.favicon_mime || 'image/x-icon',
              'content-length': row.favicon_data.length,
              'cache-control': 'public, max-age=60',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.favicon_data);
            statusCode = 200;
            return;
          }
          if (row && row.favicon_url) {
            response.writeHead(302, { location: row.favicon_url });
            response.end();
            statusCode = 302;
            return;
          }
        } catch (_) {}
        const defaultFavicon = getDefaultFaviconSvg();
        response.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'content-length': Buffer.byteLength(defaultFavicon),
          'cache-control': 'public, max-age=300',
        });
        response.end(defaultFavicon);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/dashboard-banner' || url.pathname === '/api/website/banner' || url.pathname === '/assets/dashboard-banner') {
        try {
          const row = await getCachedSetting(db, 'media_dashboard_banner', async () => {
            const res = await db.query('SELECT dashboard_banner_data, dashboard_banner_mime, dashboard_banner_url FROM website_settings WHERE id = 1');
            return res.rows[0] || null;
          }, 60_000);
          if (row && row.dashboard_banner_data) {
            response.writeHead(200, {
              'content-type': row.dashboard_banner_mime || 'image/png',
              'content-length': row.dashboard_banner_data.length,
              'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.dashboard_banner_data);
            statusCode = 200;
            return;
          }
          if (row && row.dashboard_banner_url) {
            response.writeHead(302, { location: row.dashboard_banner_url });
            response.end();
            statusCode = 302;
            return;
          }
        } catch (_) {}
        const defaultBanner = getDefaultDashboardBannerSvg();
        response.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'content-length': Buffer.byteLength(defaultBanner),
          'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
        });
        response.end(defaultBanner);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/login-side-image') {
        try {
          const row = await getCachedSetting(db, 'media_login_side', async () => {
            const res = await db.query('SELECT login_side_image_data, login_side_image_mime FROM website_settings WHERE id = 1');
            return res.rows[0] || null;
          }, 60_000);
          if (row && row.login_side_image_data) {
            response.writeHead(200, {
              'content-type': row.login_side_image_mime || 'image/png',
              'content-length': row.login_side_image_data.length,
              'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.login_side_image_data);
            statusCode = 200;
            return;
          }
        } catch (_) {}
        response.writeHead(302, { location: '/assets/images/photos/custom-2.jpg' });
        response.end();
        statusCode = 302;
        return;
      }

      if (url.pathname === '/api/login-popup-image' || url.pathname === '/api/homepage-popup-image') {
        try {
          const row = await getCachedSetting(db, 'media_login_popup', async () => {
            const res = await db.query(
              `SELECT CASE WHEN login_popup_image_data IS NOT NULL THEN login_popup_image_data ELSE dashboard_popup_image_data END AS img_data,
                      CASE WHEN login_popup_image_data IS NOT NULL THEN login_popup_image_mime ELSE dashboard_popup_image_mime END AS img_mime
               FROM website_settings WHERE id = 1`
            );
            return res.rows[0] || null;
          }, 60_000);
          const imgData = row?.img_data || row?.login_popup_image_data || row?.dashboard_popup_image_data;
          const imgMime = row?.img_mime || row?.login_popup_image_mime || row?.dashboard_popup_image_mime || 'image/png';
          if (imgData) {
            response.writeHead(200, {
              'content-type': imgMime,
              'content-length': imgData.length,
              'cache-control': 'public, max-age=3600, stale-while-revalidate=86400',
              'x-content-type-options': 'nosniff',
            });
            response.end(imgData);
            statusCode = 200;
            return;
          }
        } catch (_) {}
        const transparentGif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
        response.writeHead(200, {
          'content-type': 'image/gif',
          'content-length': transparentGif.length,
          'cache-control': 'no-cache',
        });
        response.end(transparentGif);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/dashboard-popup-image') {
        try {
          const row = await getCachedSetting(db, 'media_dashboard_popup', async () => {
            const res = await db.query(
              `SELECT CASE WHEN dashboard_popup_image_data IS NOT NULL THEN dashboard_popup_image_data ELSE login_popup_image_data END AS img_data,
                      CASE WHEN dashboard_popup_image_data IS NOT NULL THEN dashboard_popup_image_mime ELSE login_popup_image_mime END AS img_mime
               FROM website_settings WHERE id = 1`
            );
            return res.rows[0] || null;
          }, 60_000);
          const imgData = row?.img_data || row?.dashboard_popup_image_data || row?.login_popup_image_data;
          const imgMime = row?.img_mime || row?.dashboard_popup_image_mime || row?.login_popup_image_mime || 'image/png';
          if (imgData) {
            response.writeHead(200, {
              'content-type': imgMime,
              'content-length': imgData.length,
              'cache-control': 'public, max-age=3600, stale-while-revalidate=86400',
              'x-content-type-options': 'nosniff',
            });
            response.end(imgData);
            statusCode = 200;
            return;
          }
        } catch (_) {}
        const transparentGif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
        response.writeHead(200, {
          'content-type': 'image/gif',
          'content-length': transparentGif.length,
          'cache-control': 'no-cache',
        });
        response.end(transparentGif);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/website/settings') {
        const settings = await getWebsiteSettings();
        sendJson(response, 200, settings);
        statusCode = 200;
        return;
      }

      const bankLogoMatch = url.pathname.match(/^\/api\/bank-logo\/([0-9a-f-]{36})$/i);
      if (bankLogoMatch && request.method === 'GET') {
        const bankId = bankLogoMatch[1];
        try {
          const res = await db.query('SELECT logo_data, logo_mime, bank_logo_url FROM admin_bank_accounts WHERE id = $1', [bankId]);
          const row = res.rows[0];
          if (row && row.logo_data) {
            response.writeHead(200, {
              'content-type': row.logo_mime || 'image/png',
              'content-length': row.logo_data.length,
              'cache-control': 'no-cache, must-revalidate',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.logo_data);
            statusCode = 200;
            return;
          }
          if (row && row.bank_logo_url) {
            response.writeHead(302, { location: row.bank_logo_url });
            response.end();
            statusCode = 302;
            return;
          }
          response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          response.end('Bank logo not uploaded');
          statusCode = 404;
          return;
        } catch (_) {}
      }

      const bankQrMatch = url.pathname.match(/^\/api\/bank-qr\/([0-9a-f-]{36})$/i);
      if (bankQrMatch && request.method === 'GET') {
        const bankId = bankQrMatch[1];
        try {
          const res = await db.query('SELECT qr_data, qr_mime FROM admin_bank_accounts WHERE id = $1', [bankId]);
          const row = res.rows[0];
          if (row && row.qr_data) {
            response.writeHead(200, {
              'content-type': row.qr_mime || 'image/png',
              'content-length': row.qr_data.length,
              'cache-control': 'public, max-age=300',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.qr_data);
            statusCode = 200;
            return;
          }
          const emptyQrSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="6" fill="#f1f5f9"/><text x="50%" y="54%" font-family="sans-serif" font-weight="700" font-size="11" fill="#64748b" text-anchor="middle" dominant-baseline="middle">NO QR</text></svg>';
          response.writeHead(200, {
            'content-type': 'image/svg+xml; charset=utf-8',
            'content-length': Buffer.byteLength(emptyQrSvg),
            'cache-control': 'public, max-age=120',
          });
          response.end(emptyQrSvg);
          statusCode = 200;
          return;
        } catch (_) {}
      }

      const opLogoMatch = url.pathname.match(/^\/api\/operator-logo\/([0-9a-f-]{36})$/i);
      if (opLogoMatch && request.method === 'GET') {
        const opId = opLogoMatch[1];
        try {
          const res = await db.query('SELECT logo_data, logo_mime, operator_name FROM operator_definitions WHERE id = $1', [opId]);
          const row = res.rows[0];
          if (row && row.logo_data) {
            response.writeHead(200, {
              'content-type': row.logo_mime || 'image/png',
              'content-length': row.logo_data.length,
              'cache-control': 'public, max-age=300',
              'x-content-type-options': 'nosniff',
            });
            response.end(row.logo_data);
            statusCode = 200;
            return;
          }
          const opName = row?.operator_name || 'OP';
          const letter = (opName.trim().slice(0, 2) || 'OP').toUpperCase();
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#334155"/><text x="50%" y="54%" font-family="sans-serif" font-weight="700" font-size="20" fill="#fbbf24" text-anchor="middle" dominant-baseline="middle">${letter}</text></svg>`;
          response.writeHead(200, {
            'content-type': 'image/svg+xml; charset=utf-8',
            'content-length': Buffer.byteLength(svg),
            'cache-control': 'public, max-age=300',
          });
          response.end(svg);
          statusCode = 200;
          return;
        } catch (_) {}
      }

      // Legacy & clean auth redirects
      const legacyRedirects = {
        '/admin/login-2.html': '/admin/login',
        '/admin/login.html': '/admin/login',
        '/login-2.html': '/user/login',
        '/login.html': '/user/login',
        '/admin/register-2.html': '/admin/register',
        '/admin/register.html': '/admin/register',
        '/register-2.html': '/admin/register',
        '/register.html': '/admin/register',
        '/admin/signup-2.html': '/admin/register',
        '/admin/signup.html': '/admin/register',
        '/signup-2.html': '/admin/register',
        '/signup.html': '/admin/register',
        '/admin/forgot-password-2.html': '/admin/forgot-password',
        '/admin/forgot-password.html': '/admin/forgot-password',
        '/forgot-password-2.html': '/admin/forgot-password',
        '/forgot-password.html': '/admin/forgot-password',
      };
      if (legacyRedirects[url.pathname]) {
        statusCode = 301;
        const query = url.search || '';
        response.writeHead(statusCode, { location: legacyRedirects[url.pathname] + query });
        response.end();
        return;
      }

      if (url.pathname === '/logout' || url.pathname === '/user/logout') {
        const token = readSessionToken(request);
        if (token) {
          const tokenHash = crypto.createHash('sha256').update(token).digest();
          invalidateSessionCache('user:' + tokenHash.toString('hex'));
          invalidateSessionCache('admin:' + tokenHash.toString('hex'));
          await db.query('UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash]).catch(() => {});
          await db.query('UPDATE user_login_logs SET logout_at = now() WHERE session_token_hash = $1 AND logout_at IS NULL', [tokenHash]).catch(() => {});
        }
        statusCode = 302;
        response.writeHead(statusCode, {
          location: '/',
          'set-cookie': [
            sessionCookie('', 0),
            adminSessionCookie('', 0),
          ],
        });
        response.end();
        return;
      }

      if (url.pathname === '/admin/logout') {
        const token = readSessionToken(request);
        if (token) {
          const tokenHash = crypto.createHash('sha256').update(token).digest();
          invalidateSessionCache('user:' + tokenHash.toString('hex'));
          invalidateSessionCache('admin:' + tokenHash.toString('hex'));
          await db.query('UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash]).catch(() => {});
          await db.query('UPDATE user_login_logs SET logout_at = now() WHERE session_token_hash = $1 AND logout_at IS NULL', [tokenHash]).catch(() => {});
        }
        statusCode = 302;
        response.writeHead(statusCode, {
          location: '/admin/login',
          'set-cookie': [
            sessionCookie('', 0),
            adminSessionCookie('', 0),
          ],
        });
        response.end();
        return;
      }

      if (url.pathname === '/login') {
        statusCode = 302;
        const query = url.search || '';
        response.writeHead(statusCode, { location: '/user/login' + query });
        response.end();
        return;
      }
      if (url.pathname === '/signup' || url.pathname === '/register' || url.pathname === '/admin/register' || url.pathname === '/admin/signup') {
        const session = await getSession(request).catch(() => null);
        if (session) {
          statusCode = 302;
          const target = session.role === 'admin'
            ? '/admin/'
            : (session.userType === 'USER' ? '/?service=mobile' : '/dashboard');
          response.writeHead(statusCode, { location: target });
          response.end();
          return;
        }
        const ws = await getWebsiteSettings().catch(() => ({ websiteName: 'Easy Recharge Solution' }));
        const signupHtml = renderUserSignupPageHtml({ websiteName: ws?.websiteName || 'Easy Recharge Solution' });
        statusCode = 200;
        response.writeHead(statusCode, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
        });
        response.end(signupHtml);
        return;
      }
      if (url.pathname === '/recharge') {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/signup' });
          response.end();
          return;
        }
        if (session.role === 'admin') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/' });
          response.end();
          return;
        }
        if (session.userType !== 'USER') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/dashboard' });
          response.end();
          return;
        }
        statusCode = 302;
        response.writeHead(statusCode, { location: '/?service=mobile' });
        response.end();
        return;
      }
      if (url.pathname === '/forgot-password') {
        statusCode = 302;
        const query = url.search || '';
        response.writeHead(statusCode, { location: '/admin/forgot-password' + query });
        response.end();
        return;
      }

      if (url.pathname === '/dashboard') {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/user/login' });
          response.end();
          return;
        }
        if (session.role === 'admin') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/' });
          response.end();
          return;
        }
        if (session.userType === 'USER') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/?service=mobile' });
          response.end();
          return;
        }
        await sendUserDashboard(session, response);
        statusCode = 200;
        return;
      }

      const userPage = USER_PANEL_PAGES.get(url.pathname);
      if (userPage) {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/user/login' });
          response.end();
          return;
        }
        if (session.role !== 'user') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/' });
          response.end();
          return;
        }
        if (session.userType === 'USER') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/?service=mobile' });
          response.end();
          return;
        }
        if (url.pathname === '/reports/recharge-report') {
          await sendUserRechargeReportPage(session, response, url.searchParams);
        } else if (url.pathname === '/reports/pending-report') {
          await sendUserPendingRechargeReportPage(session, response, url.searchParams);
        } else if (url.pathname === '/reports/refund-report') {
          await sendUserRefundRechargeReportPage(session, response, url.searchParams);
        } else if (url.pathname === '/reports/my-margin') {
          await sendUserMyMarginPage(session, response, url.searchParams);
        } else if (url.pathname === '/reports/complain-report') {
          await sendUserComplaintReportPage(session, response, url.searchParams);
        } else if (url.pathname === '/reports/recharge-log') {
          await sendUserRechargeLogPage(session, response, url.searchParams);
        } else if (url.pathname === '/fund/wallet-topup-request') {
          await sendWalletTopupRequestPage(session, response);
        } else if (url.pathname === '/accounts/list-payment-request') {
          await sendUserPaymentRequestPage(session, response, url.searchParams);
        } else if (url.pathname === '/accounts/ledger') {
          await sendUserLedgerPage(session, response, url.searchParams);
        } else if (url.pathname === '/extra/api-configurations') {
          await sendUserApiConfigurationsPage(request, session, response);
        } else if (url.pathname === '/extra/profile') {
          await sendUserProfilePage(session, response);
        } else if (url.pathname === '/extra/notifications') {
          await sendUserNotificationsPage(session, response);
        } else if (url.pathname === '/extra/change-password') {
          await sendUserChangePasswordPage(session, response);
        } else if (url.pathname === '/extra/api-document') {
          await sendUserApiDocumentPage(session, response);
        } else if (url.pathname === '/report/fund-order') {
          await sendUserFundOrderPage(session, response, url.searchParams);
        } else if (url.pathname === '/buyer/margin') {
          await sendUserBuyerMarginPage(session, response, url.searchParams);
        } else if (url.pathname === '/buyer/purchase-txn') {
          await sendUserBuyerPurchaseTxnPage(session, response, url.searchParams);
        } else if (url.pathname === '/buyer/recharge-dispute') {
          await sendUserBuyerRechargeDisputePage(session, response, url.searchParams);
        } else if (url.pathname === '/buyer/purchase-refund') {
          await sendUserBuyerPurchaseRefundPage(session, response, url.searchParams);
        } else if (url.pathname === '/buyer/operator-wise-purchase') {
          await sendUserBuyerOperatorWisePurchasePage(session, response, url.searchParams);
        } else if (url.pathname === '/fund/statement') {
          await sendUserFundStatementPage(session, response, url.searchParams);
        } else if (url.pathname === '/report/account-statement') {
          await sendUserReportAccountStatementPage(session, response, url.searchParams);
        } else if (url.pathname === '/report/ip-log' || url.pathname === '/report/login-log' || url.pathname === '/user/ip-log' || url.pathname === '/setting/ip-log') {
          await sendUserIpLogPage(session, response, url.searchParams);
        } else if (url.pathname === '/invoice/buyer-gst-invoice' || url.pathname === '/invoice/buyer-invoice') {
          await sendUserInvoicePage(session, 'buyer-gst', response, url.searchParams);
        } else if (url.pathname === '/invoice/buyer-commission-invoice') {
          await sendUserInvoicePage(session, 'buyer-commission', response, url.searchParams);
        } else if (url.pathname === '/setting/ip-setting') {
          await sendUserSettingIpPage(session, response);
        } else if (url.pathname === '/setting/add-callback') {
          await sendUserSettingCallbackPage(session, response);
        } else if (url.pathname === '/kyc' || url.pathname === '/setting/kyc' || url.pathname === '/user/kyc') {
          await sendUserKycPage(session, response);
        } else {
          await sendUserPanelPage(session, userPage, response);
        }
        statusCode = 200;
        return;
      }

      if (url.pathname === '/accounts/payment-request') {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/user/login' });
          response.end();
          return;
        }
        if (session.role !== 'user') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/' });
          response.end();
          return;
        }
        if (session.userType === 'USER') {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/?service=mobile' });
          response.end();
          return;
        }
        await sendUserPaymentRequestPage(session, response, url.searchParams);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/auth-client.js') {
        statusCode = 200;
        response.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none';",
        });
        response.end(AUTH_CLIENT_JS);
        return;
      }

      if (url.pathname === '/chart') {
        await sendSystemChartPage(request, response);
        statusCode = 200;
        return;
      }

      const isAdminDashboardRoute = url.pathname === '/admin' || url.pathname === '/admin/' || url.pathname === '/admin/dashboard' || url.pathname === '/admin/index.html';
      const customBuiltAdminRoutes = new Set([
        '/admin/reports/recharge-report',
        '/admin/recharge-report',
        '/admin/reports/live-recharge',
        '/admin/reports/live-recharge-report',
        '/admin/reports/recharge-log',
        '/admin/reports/complain-report',
        '/admin/reports/complaint',
        '/admin/reports/pending-recharge',
        '/admin/reports/pending-recharge-report',
        '/admin/users/add',
        '/admin/users/list',
        '/admin/users/deleted',
        '/admin/users/login-history',
        '/admin/payments/pending-fund-request',
        '/admin/payments/fund-transfer',
        '/admin/payments/fund-transfer-report',
        '/admin/payments/credit-debit-note',
        '/admin/payments/manage-bank-detail',
        '/admin/accounts/ledger',
        '/admin/operator/add',
        '/admin/operator/list',
        '/admin/apis/add',
        '/admin/apis/list',
        '/admin/apis/quick-api',
        '/admin/apis/plan-api',
        '/admin/routings/general',
        '/admin/general_routings/list',
        '/admin/settings/general',
        '/admin/settings/website',
        '/admin/settings/whatsapp',
        '/admin/settings/notifications',
        '/admin/extra/send-bulk-email',
        '/admin/extra/send-bulk-whatsapp',
        '/admin/extra/message-logs',
        '/admin/b2c-setting/margin',
        '/admin/b2c-setting/referral',
        '/admin/b2c-setting/referal',
        '/admin/shopping',
        '/admin/shopping/add-product',
        '/admin/shopping/show-products',
      ]);
      const isCustomBuiltAdminRoute = customBuiltAdminRoutes.has(url.pathname);
      const adminMenuPage = (isAdminDashboardRoute || isCustomBuiltAdminRoute) ? null : ADMIN_PANEL_PAGES.get(url.pathname);
      if (adminMenuPage) {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/login' });
          response.end();
          return;
        }
        if (session.role !== 'admin') {
          statusCode = 302;
          response.writeHead(statusCode, { location: session.userType === 'USER' ? '/recharge' : '/dashboard' });
          response.end();
          return;
        }
        await sendAdminPlaceholderPage(session, adminMenuPage, response);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/admin/users/pending-kyc' || url.pathname === '/admin/users/kyc' || url.pathname === '/admin/kyc') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminKycListPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/disputes' || url.pathname === '/admin/payment/disputes') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminDisputesPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }

      
      if (url.pathname === '/admin/payments/fund-transfer') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminFundTransferPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/payments/fund-transfer-report') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminFundTransferReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/payments/credit-debit-note') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminCreditDebitNotePage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/payment/fund-request' || url.pathname === '/admin/payments/pending-fund-request') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminFundRequestsPage(admin, response, url.pathname);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/payment/wallet-update' || url.pathname === '/admin/payment/list-wallet-update') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminWalletUpdatePage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/payment/invoice' || url.pathname === '/admin/payment/invoices' || url.pathname === '/admin/invoice' || url.pathname === '/admin/invoices') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminInvoicePage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/daily-sales-report' || url.pathname === '/admin/reports/daily-sales') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminDailySalesReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/buyer-daybook' || url.pathname === '/admin/reports/buyer-day-book') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminBuyerDaybookPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/accounts/ledger') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminAccountsLedgerPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/apis/plan-api') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminPlanApiPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/buyer-ledger') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminBuyerLedgerPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/recharge-report' || url.pathname === '/admin/recharge-report') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminRechargeReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/live-recharge' || url.pathname === '/admin/reports/live-recharge-report') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminLiveRechargeReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/pending-recharge' || url.pathname === '/admin/reports/pending-recharge-report') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminPendingRechargeReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/admin-earning' || url.pathname === '/admin/reports/earning' || url.pathname === '/admin/earning' || url.pathname === '/admin/admin-earning') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminEarningPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/refund-report' || url.pathname === '/admin/refund-report' || url.pathname === '/admin/reports/refunds') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminRefundReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (
        url.pathname === '/admin/reports/recharge-log' ||
        url.pathname === '/admin/recharge-log' ||
        url.pathname === '/admin/reports/recharge-logs' ||
        url.pathname === '/reports/recharge_logs_report' ||
        url.pathname === '/admin/reports/recharge_logs_report'
      ) {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminRechargeLogPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/fake-complaint-ratio' || url.pathname === '/admin/fake-complaint-ratio') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminFakeComplaintRatioReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (
        url.pathname === '/admin/reports/complain-report' ||
        url.pathname === '/admin/reports/complaint' ||
        url.pathname === '/admin/reports/complaints' ||
        url.pathname === '/admin/reports/complain' ||
        url.pathname === '/admin/complain'
      ) {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminComplaintReportPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/extra/message-logs' || url.pathname === '/admin/reports/user-send-msg-log' || url.pathname === '/admin/users/send-msg-log' || url.pathname === '/admin/reports/send-msg-log') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminUserSendMsgLogPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/incoming-sms' || url.pathname === '/admin/incoming-sms' || url.pathname === '/admin/settings/incoming-sms') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminIncomingSmsPage(admin, response, url);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/reports/all-buyer-margin' || url.pathname === '/admin/all-buyer-margin') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminAllBuyerMarginPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/routings/general' || url.pathname === '/admin/general_routings/list') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminGeneralRoutingsPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/apis/list') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminApiListPage(admin, response, url.searchParams, process.env.SERVER_PUBLIC_IP || '116.202.172.205');
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/apis/add' || url.pathname === '/admin/apis/quick-api') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminApiAddPage(admin, response, process.env.SERVER_PUBLIC_IP || '116.202.172.205');
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/api-setting') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminApiSettingPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/operator/add' || url.pathname === '/admin/settings/create-operator') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminCreateOperatorPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/operator/list' || url.pathname === '/admin/settings/show-operator') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminShowOperatorsPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/b2c-setting/margin') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminB2cMarginPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      const prodImgMatch = url.pathname.match(/^\/api\/shopping\/product-image\/([0-9a-f-]{36})$/i);
      if (prodImgMatch) {
        const imgRes = await db.query(
          'SELECT primary_image_data, primary_image_mime FROM shopping_products WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
          [prodImgMatch[1]],
        ).catch(() => ({ rowCount: 0, rows: [] }));
        const imgRow = imgRes.rows[0];
        if (!imgRow || !imgRow.primary_image_data) {
          statusCode = 404;
          response.writeHead(404);
          response.end();
          return;
        }
        statusCode = 200;
        response.writeHead(200, {
          'content-type': imgRow.primary_image_mime || 'image/png',
          'cache-control': 'public, max-age=3600',
          'x-content-type-options': 'nosniff',
        });
        response.end(imgRow.primary_image_data);
        return;
      }
      if (url.pathname === '/admin/shopping' || url.pathname === '/admin/shopping/add-product') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminAddProductPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/shopping/show-products') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminShowProductsPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/b2c-setting/referral' || url.pathname === '/admin/b2c-setting/referal') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminB2cReferralPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/b2c-setting/margin/preview') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handlePreviewB2cRule(request, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/general') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminGeneralSettingsPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/whatsapp') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminWhatsappSettingsPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/service-settings' || url.pathname === '/admin/settings/plan-api') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminServiceSettingsPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/website') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminWebsitePage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/website-settings' || url.pathname === '/admin/website-settings') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminWebsiteSettingsPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/settings/notifications' || url.pathname === '/admin/settings/notification') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminNotificationsSettingsPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/extra/send-bulk-whatsapp' || url.pathname === '/admin/settings/send-bulk-whatsapp') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminSendBulkWhatsappPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/extra/send-bulk-email' || url.pathname === '/admin/settings/send-bulk-email') {
        const admin = await getSession(request);
        if (!admin) {
          response.writeHead(302, { location: '/admin/login' });
          response.end();
          statusCode = 302;
          return;
        }
        if (admin.role !== 'admin') {
          response.writeHead(302, { location: '/dashboard' });
          response.end();
          statusCode = 302;
          return;
        }
        await sendAdminSendBulkEmailPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleGetServices(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/developer-api-templates') {
        const res = await db.query(
          `SELECT id, name, developer_name, service_type, description, required_parameters, config
           FROM developer_api_templates
           WHERE is_active = true
           ORDER BY name ASC`
        );
        sendJson(response, 200, { items: res.rows });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/developer-apis') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const res = await db.query(
          `SELECT id, name, developer_name, service_type, description, is_active, required_parameters, config, created_at, updated_at
           FROM developer_api_templates
           ORDER BY created_at ASC`
        );
        sendJson(response, 200, { items: res.rows });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/recharge/operator-lookup' || url.pathname === '/api/operator/lookup') {
        const mobile = String(url.searchParams.get('mobile') || url.searchParams.get('number') || '').trim();
        await handlePublicOperatorLookup(request, response, { mobile });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/recharge/browse-plans') {
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        const operatorName = String(url.searchParams.get('operator') || '').trim();
        const operatorCode = String(url.searchParams.get('operatorCode') || '').trim();
        const circleName = String(url.searchParams.get('circle') || 'All').trim();
        const plansResult = await fetchBrowsePlans({
          db,
          decryptServiceConfig,
          operatorName,
          operatorCode,
          circleName,
        });
        sendJson(response, 200, plansResult);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/user/referral-summary') {
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        const summary = await getUserReferralSummary(db, session.id);
        sendJson(response, 200, { ok: true, ...summary });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/referral/validate') {
        const code = String(url.searchParams.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!code || code.length < 4) {
          sendJson(response, 200, { ok: false, valid: false });
          statusCode = 200;
          return;
        }
        const rRes = await db.query(
          "SELECT name, referral_code FROM users WHERE upper(referral_code) = $1 AND deleted_at IS NULL AND status = 'active' LIMIT 1",
          [code],
        ).catch(() => ({ rowCount: 0, rows: [] }));
        sendJson(response, 200, {
          ok: true,
          valid: rRes.rowCount > 0,
          referralCode: rRes.rows[0]?.referral_code || '',
          referrerName: rRes.rows[0]?.name || '',
        });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/recharge/payment-options') {
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        const amountRupees = Number(url.searchParams.get('amount') || 0);
        const operatorName = String(url.searchParams.get('operator') || '').trim();
        const operatorCode = String(url.searchParams.get('operatorCode') || '').trim();
        const quote = await getB2cQuoteForUser({
          db,
          userId: session.id,
          operatorName,
          operatorCode,
          amountRupees,
        });
        const bd = quote.breakdown;
        const amountMinor = BigInt(bd.rechargeValueMinor || 0);
        const payableMinor = BigInt(bd.payableMinor || 0);
        const walletRes = await db.query(
          "SELECT balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' LIMIT 1",
          [session.id],
        ).catch(() => ({ rows: [] }));
        const balanceMinor = BigInt(walletRes.rows[0]?.balance_minor || 0);
        const gwRes = await db.query(
          "SELECT service_key, is_enabled FROM admin_service_settings WHERE service_key IN ('payment_gateway', 'razorpay', 'cashfree', 'payu') AND is_enabled = true LIMIT 1",
        ).catch(() => ({ rowCount: 0, rows: [] }));
        const canPayByWallet = payableMinor > 0n && balanceMinor >= payableMinor;
        const shortfallMinor = payableMinor > balanceMinor ? (payableMinor - balanceMinor) : 0n;
        sendJson(response, 200, {
          ok: true,
          walletBalanceMinor: balanceMinor.toString(),
          walletBalanceFormatted: formatMinorUnits(balanceMinor),
          amountMinor: amountMinor.toString(),
          amountFormatted: formatMinorUnits(amountMinor),
          payableMinor: payableMinor.toString(),
          payableFormatted: bd.payableFormatted,
          rechargeValueFormatted: bd.rechargeValueFormatted,
          marginFormatted: bd.marginFormatted,
          commissionPercent: bd.commissionPercent,
          commissionFormatted: bd.commissionFormatted,
          totalInstantDiscountFormatted: bd.totalInstantDiscountFormatted,
          cashbackFlatFormatted: bd.cashbackFlatFormatted,
          cashbackPercent: bd.cashbackPercent,
          cashbackFormatted: bd.cashbackFormatted,
          matchedAmountLabel: bd.matchedAmountLabel,
          isB2cUser: quote.isB2cUser,
          canPayByWallet,
          shortfallFormatted: formatMinorUnits(shortfallMinor),
          paymentGatewayConfigured: gwRes.rowCount > 0,
        });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/pincode-lookup' || url.pathname.startsWith('/api/pincode/')) {
        const pincode = String(url.searchParams.get('pincode') || url.pathname.split('/').pop() || '').trim().replace(/\D/g, '');
        if (pincode.length !== 6) {
          sendJson(response, 400, { error: 'Valid 6-digit pincode is required.' });
          return;
        }
        try {
          const res = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, {
            signal: AbortSignal.timeout(8000),
            headers: { 'Accept': 'application/json' },
          });
          const data = await res.json();
          sendJson(response, 200, data);
        } catch (err) {
          console.warn('Postal pincode fetch error:', err.message);
          sendJson(response, 502, { error: 'Failed to fetch pincode details from Postal API.', details: err.message });
        }
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/users/add') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminUserAddPage(admin, response);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/users/list') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        try {
          const gen = await getGeneralSettings();
          if (gen && gen.userInactivityAutoDisableEnabled && gen.userInactivityDays > 0) {
            await checkAndDeactivateInactiveUsers({ db, inactiveDays: gen.userInactivityDays });
          }
        } catch (_) {}
        await sendAdminUserListPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/users/deleted') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminDeletedUsersPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (
        url.pathname === '/admin/users/login-history' ||
        url.pathname === '/admin/users/log-history' ||
        url.pathname === '/admin/user/login-history' ||
        url.pathname === '/admin/user/log-history' ||
        url.pathname === '/admin/reports/user-log-history' ||
        url.pathname === '/admin/reports/login-history' ||
        url.pathname === '/admin/reports/user-login-log' ||
        url.pathname === '/admin/user-login-log' ||
        url.pathname === '/admin/reports/ip-log' ||
        url.pathname === '/admin/ip-log'
      ) {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminUserLoginHistoryPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/users/list-balances') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const ids = url.searchParams.getAll('id');
        if (!ids.length || ids.length > 500 || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
          throw httpError('Invalid user list.', 400);
        }
        const balances = await db.query(
          `SELECT u.id, COALESCE(w.balance_minor, 0) AS balance_minor
           FROM users u LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
           WHERE u.role = 'user' AND u.deleted_at IS NULL AND u.id = ANY($1::uuid[])`, [ids],
        );
        sendJson(response, 200, { balances: balances.rows.map((row) => ({ userId: row.id, balance: formatMinorUnits(row.balance_minor) })) });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/baileys/status') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleBaileysStatus(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/reports/pending-recharge/data') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleGetPendingRechargeData(request, response, url.searchParams);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/reports/live-recharge/data') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleGetLiveRechargeData(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/admin/users/list-client.js') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const script = await fsp.readFile(path.join(__dirname, 'pages', 'admin-user-list-client.js'));
        response.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8', 'content-length': script.length,
          'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none';",
        });
        response.end(script);
        statusCode = 200;
        return;
      }
      const userConfigureMatch = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/configure$/i);
      if (userConfigureMatch) {
        await getManagedUserConfigure(request, response, userConfigureMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
      const userMarginsMatch = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/margins$/i);
      if (userMarginsMatch) {
        await getManagedUserMargins(request, response, userMarginsMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
      const userSwitchMatch = url.pathname.match(/^\/admin\/users\/([0-9a-f-]{36})\/switch$/i) ||
                              url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/switch$/i);
      if (userSwitchMatch) {
        await handleSwitchToUser(request, response, userSwitchMatch[1]);
        statusCode = response.statusCode || 302;
        return;
      }
      const userMarginPageMatch = url.pathname.match(/^\/admin\/users\/([0-9a-f-]{36})\/margin$/i);
      if (userMarginPageMatch) {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminUserMarginPage(admin, response, userMarginPageMatch[1], url.searchParams);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/admin/switch-back' || url.pathname === '/admin/users/switch-back') {
        await handleSwitchBackToAdmin(request, response);
        statusCode = response.statusCode || 302;
        return;
      }
      const proofMatch = url.pathname.match(/^\/admin\/payment\/fund-request\/proof\/([0-9a-f-]{36})$/i);
      if (proofMatch) {
        await sendFundRequestProof(request, response, proofMatch[1], false);
        statusCode = 200;
        return;
      }
      const userProofMatch = url.pathname.match(/^\/api\/fund-requests\/proof\/([0-9a-f-]{36})$/i);
      if (userProofMatch) {
        await sendFundRequestProof(request, response, userProofMatch[1], true);
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/auth/me') {
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        statusCode = 200;
        sendJson(response, statusCode, {
          user: { userId: session.username, name: session.name, role: session.role, userType: session.userType || 'API' },
        });
        return;
      }

      const publicAdminPaths = [
        '/admin/login',
        '/admin/login-2.html',
        '/admin/register',
        '/admin/register-2.html',
        '/admin/signup',
        '/admin/forgot-password',
        '/admin/forgot-password-2.html',
      ];
      if ((url.pathname === '/admin' || url.pathname.startsWith('/admin/')) && !publicAdminPaths.includes(url.pathname)) {
        const session = await getSession(request);
        if (!session) {
          statusCode = 302;
          response.writeHead(statusCode, { location: '/admin/login' });
          response.end();
          return;
        }
        if (session.role !== 'admin') {
          statusCode = 302;
          response.writeHead(statusCode, { location: session.userType === 'USER' ? '/recharge' : '/dashboard' });
          response.end();
          return;
        }
      }

      if (url.pathname === '/admin/user/list') {
        statusCode = 302;
        response.writeHead(statusCode, { location: '/admin/users/list' });
        response.end();
        return;
      }

      if (url.pathname === '/admin' || url.pathname === '/admin/' || url.pathname === '/admin/dashboard' || url.pathname === '/admin/index.html') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await sendAdminDashboardPage(admin, response, url.searchParams);
        statusCode = 200;
        return;
      }

      const served = await serveAdminUi(url.pathname, request.method, response);
      if (served) {
        statusCode = response.statusCode || 200;
        return;
      }
    }

    if (request.method === 'POST') {
      const userConfigurePostMatch = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/configure$/i);
      if (userConfigurePostMatch) {
        await updateManagedUserConfigure(request, response, userConfigurePostMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
      const userSwitchPostMatch = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/switch$/i);
      if (userSwitchPostMatch) {
        await handleSwitchToUser(request, response, userSwitchPostMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }
      const managedUserAction = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/(update|password|status|delete|restore)$/i);
      if (managedUserAction) {
        const [, managedUserId, action] = managedUserAction;
        if (action === 'update') await updateManagedUser(request, response, managedUserId);
        else if (action === 'password') await changeManagedUserPassword(request, response, managedUserId);
        else if (action === 'status') await setManagedUserStatus(request, response, managedUserId);
        else if (action === 'restore') await restoreManagedUser(request, response, managedUserId);
        else await deleteManagedUser(request, response, managedUserId);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/margins/calculate') {
        await quoteTransactionMargin(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/buyer/margins') {
        await createBuyerMargin(request, response);
        statusCode = response.statusCode || 201;
        return;
      }
      const buyerMarginMatch = url.pathname.match(/^\/api\/buyer\/margins\/([0-9a-f-]{36})\/(update|active|delete)$/i);
      if (buyerMarginMatch) {
        const [, marginId, action] = buyerMarginMatch;
        if (action === 'update') await updateBuyerMargin(request, response, marginId);
        else if (action === 'active') await setBuyerMarginActive(request, response, marginId);
        else await deleteBuyerMargin(request, response, marginId);
        statusCode = response.statusCode || 200;
        return;
      }
      const adminBuyerMarginMatch = url.pathname.match(/^\/api\/admin\/buyer-margins\/([0-9a-f-]{36})\/(toggle-status|delete)$/i);
      if (adminBuyerMarginMatch) {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const [, marginId, action] = adminBuyerMarginMatch;
        if (action === 'toggle-status') {
          const body = await readJson(request);
          const active = Boolean(body.active);
          const result = await db.query(
            `UPDATE buyer_margin_settings SET is_active=$2, updated_at=now()
             WHERE id=$1 AND deleted_at IS NULL RETURNING id, is_active`,
            [marginId, active]
          );
          if (!result.rowCount) throw httpError('Buyer margin not found.', 404);
          sendJson(response, 200, { success: true, is_active: result.rows[0].is_active });
        } else {
          const result = await db.query(
            `UPDATE buyer_margin_settings SET deleted_at=now(), is_active=false, updated_at=now()
             WHERE id=$1 AND deleted_at IS NULL RETURNING id`,
            [marginId]
          );
          if (!result.rowCount) throw httpError('Buyer margin not found.', 404);
          sendJson(response, 200, { success: true, message: 'Buyer margin deleted.' });
        }
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/admin/invoices/buyer/approve' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const body = await readJson(request);
        const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        if (!ids.length) throw httpError('Please select at least one invoice to approve.', 400);

        const updated = await db.query(
          `UPDATE buyer_gst_invoices
           SET status = 'approved', approved_at = now(), updated_at = now()
           WHERE id = ANY($1::uuid[]) RETURNING id, status`,
          [ids]
        );
        sendJson(response, 200, { success: true, count: updated.rowCount, message: `${updated.rowCount} buyer invoice(s) approved successfully.` });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/operators') {
        await createOperator(request, response);
        statusCode = response.statusCode || 201;
        return;
      }
      const operatorActionMatch = url.pathname.match(/^\/api\/admin\/operators\/([0-9a-f-]{36})\/(update|status|delete)$/i);
      if (operatorActionMatch) {
        const [, operatorId, action] = operatorActionMatch;
        if (action === 'update') await updateOperator(request, response, operatorId);
        else if (action === 'status') await setOperatorStatus(request, response, operatorId);
        else await deleteOperator(request, response, operatorId);
        statusCode = response.statusCode || 200;
        return;
      }
      
      if (url.pathname === '/api/fund-requests') {
        await createFundRequest(request, response);
        statusCode = response.statusCode || 201;
        return;
      }
      const decisionMatch = url.pathname.match(/^\/api\/admin\/fund-requests\/([0-9a-f-]{36})\/decision$/i);
      if (decisionMatch) {
        await decideFundRequest(request, response, decisionMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }

      if (url.pathname === '/api/admin/developer-apis') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        const name = String(input.name || '').trim();
        if (!name) throw httpError('API Name is required.', 400);

        const devName = String(input.developer_name || '').trim();
        const serviceType = String(input.service_type || 'Mobile Recharge').trim();
        const description = String(input.description || '').trim();
        const isActive = input.is_active !== false;
        const reqParameters = Array.isArray(input.required_parameters) ? input.required_parameters : [];
        const config = input.config && typeof input.config === 'object' ? input.config : {};

        const res = await db.query(
          `INSERT INTO developer_api_templates (name, developer_name, service_type, description, is_active, required_parameters, config)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, name, created_at`,
          [name, devName, serviceType, description, isActive, JSON.stringify(reqParameters), JSON.stringify(config)]
        );

        sendJson(response, 201, { message: 'Developer API template created.', item: res.rows[0] });
        statusCode = 201;
        return;
      }

      const updateDevApiMatch = url.pathname.match(/^\/api\/admin\/developer-apis\/([0-9a-f-]{36})\/update$/i);
      if (updateDevApiMatch) {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const templateId = updateDevApiMatch[1];
        const input = await readJson(request);
        const name = String(input.name || '').trim();
        if (!name) throw httpError('API Name is required.', 400);

        const devName = String(input.developer_name || '').trim();
        const serviceType = String(input.service_type || 'Mobile Recharge').trim();
        const description = String(input.description || '').trim();
        const isActive = input.is_active !== false;
        const reqParameters = Array.isArray(input.required_parameters) ? input.required_parameters : [];
        const config = input.config && typeof input.config === 'object' ? input.config : {};

        await db.query(
          `UPDATE developer_api_templates
           SET name = $1, developer_name = $2, service_type = $3, description = $4,
               is_active = $5, required_parameters = $6, config = $7, updated_at = now()
           WHERE id = $8`,
          [name, devName, serviceType, description, isActive, JSON.stringify(reqParameters), JSON.stringify(config), templateId]
        );

        sendJson(response, 200, { message: 'Developer API template updated.' });
        statusCode = 200;
        return;
      }

      const toggleDevApiMatch = url.pathname.match(/^\/api\/admin\/developer-apis\/([0-9a-f-]{36})\/toggle-active$/i);
      if (toggleDevApiMatch) {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const templateId = toggleDevApiMatch[1];
        const input = await readJson(request);
        const active = Boolean(input.active);
        await db.query('UPDATE developer_api_templates SET is_active = $1, updated_at = now() WHERE id = $2', [active, templateId]);
        sendJson(response, 200, { active, message: 'Status updated.' });
        statusCode = 200;
        return;
      }

      const deleteDevApiMatch = url.pathname.match(/^\/api\/admin\/developer-apis\/([0-9a-f-]{36})\/delete$/i);
      if (deleteDevApiMatch) {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const templateId = deleteDevApiMatch[1];
        await db.query('DELETE FROM developer_api_templates WHERE id = $1', [templateId]);
        sendJson(response, 200, { message: 'Developer API template deleted.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/admin/settings/website-contact' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveWebsiteContactSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/website') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleSaveWebsiteSettings(request, response);
        invalidateWebsiteSettingsCache(db);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/general') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveGeneralSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/email') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveEmailSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/email/test') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestEmail(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/sms') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveSmsSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/sms/test') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestSms(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/whatsapp') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveWhatsappSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/whatsapp/test') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestWhatsapp(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/baileys/connect' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleBaileysConnect(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/baileys/logout' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleBaileysLogout(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/plan-api') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSavePlanApiSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/plan-api/test') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestPlanApi(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/plan-api/roffer-test') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestPlanApiRoffer(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/margin-difference') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveMarginDifferenceSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/incoming-sms' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveIncomingSmsSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/incoming-sms/test' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        const simRes = await processIncomingSms({
          db,
          decryptServiceConfig,
          encryptFundField,
          decryptFundField,
          fundFieldHash,
          formatMinorUnits,
          sendNotificationEvent,
          decryptMobile,
          sender: input.sender || 'TEST-BANK',
          rawMessage: input.message || '',
          simSlot: input.sim || '0',
          rawPayload: input,
          isSimulation: true,
        });
        sendJson(response, 200, simRes);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/notifications' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request, 12_000_000);
        await handleSaveNotificationSettings(request, response, input);
        invalidateWebsiteSettingsCache(db);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/general' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveAdminGeneralSettings(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/services/run-inactivity-check' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleRunInactivityCheck(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (
        (url.pathname === '/api/webhook/incoming-sms' || url.pathname === '/api/incoming-sms') &&
        (request.method === 'POST' || request.method === 'GET')
      ) {
        const incConfig = await getIncomingSmsConfig(db, decryptServiceConfig);
        if (!incConfig.isEnabled) {
          sendJson(response, 403, { ok: false, error: 'Incoming SMS service is disabled in Service Settings.' });
          statusCode = 403;
          return;
        }

        let input = {};
        if (request.method === 'POST') {
          input = await readWebhookPayload(request);
        } else {
          input = Object.fromEntries(url.searchParams.entries());
        }

        for (const [k, v] of url.searchParams.entries()) {
          if (!input[k]) input[k] = v;
        }

        if (incConfig.secretKey) {
          const authHeader = String(request.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
          const apiKeyHeader = String(request.headers['x-api-key'] || '').trim();
          const providedToken = String(input.token || input.secret || input.apiKey || input.key || authHeader || apiKeyHeader).trim();

          if (providedToken !== incConfig.secretKey) {
            sendJson(response, 401, { ok: false, error: 'Unauthorized: Invalid or missing webhook secret key.' });
            statusCode = 401;
            return;
          }
        }

        const sender = String(input.sender || input.from || input.address || input.phone || input.sender_number || input.senderId || input.title || 'Unknown').trim();
        if (incConfig.allowedSenders && incConfig.allowedSenders.trim()) {
          const allowedList = incConfig.allowedSenders.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
          const senderLower = sender.toLowerCase();
          const isAllowed = allowedList.some(a => senderLower.includes(a));
          if (!isAllowed) {
            sendJson(response, 200, { ok: true, ignored: true, reason: 'Sender not in whitelist.' });
            statusCode = 200;
            return;
          }
        }

        const rawMessage = String(input.message || input.text || input.msg || input.body || input.content || input.sms || '').trim();
        const simSlot = String(input.sim || input.sim_slot || input.simSlot || input.slot || '0').trim();

        if (!rawMessage) {
          sendJson(response, 400, { ok: false, error: 'SMS message text is required (message, text, msg, or body).' });
          statusCode = 400;
          return;
        }

        const procRes = await processIncomingSms({
          db,
          decryptServiceConfig,
          encryptFundField,
          decryptFundField,
          fundFieldHash,
          formatMinorUnits,
          sendNotificationEvent,
          decryptMobile,
          sender,
          rawMessage,
          simSlot,
          rawPayload: input,
          isSimulation: false,
        });

        sendJson(response, 200, procRes);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/notifications' && request.method === 'GET') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const templates = await listNotificationEvents();
        sendJson(response, 200, { ok: true, templates });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/settings/notifications/toggle' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleToggleNotificationChannel(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname.startsWith('/api/admin/settings/notifications/') && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const eventKey = decodeURIComponent(url.pathname.replace('/api/admin/settings/notifications/', '')).trim();
        const input = await readJson(request);
        await handleSaveNotificationTemplate(request, response, eventKey, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/bulk-whatsapp/send' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request, 4_000_000);
        const targetType = String(input.targetType || 'all').trim();
        const userStatus = String(input.userStatus || 'all').trim();
        const userIds = Array.isArray(input.userIds) ? input.userIds : [];
        const rawMessage = String(input.message || '').trim();
        const mediaObj = input.media && typeof input.media === 'object' && input.media.base64 ? input.media : null;

        if (!rawMessage && !mediaObj) throw httpError('WhatsApp message text or media attachment is required.', 400);

        const selectCols = `
          SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
                 u.email, u.phone_ciphertext, COALESCE(u.whatsapp_number, '') AS whatsapp_number,
                 COALESCE(u.whatsapp_group_name, '') AS whatsapp_group_name,
                 COALESCE(u.user_type, 'API') AS user_type, u.status,
                 COALESCE(w.balance_minor, 0)::text AS balance_minor
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'`;

        let userQuery = '';
        let queryParams = [];
        if (targetType === 'specific') {
          if (userIds.length === 0) throw httpError('Please select at least one user.', 400);
          userQuery = `${selectCols} WHERE u.id = ANY($1::uuid[]) AND u.role = 'user' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
          queryParams = [userIds];
        } else if (userStatus === 'active') {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.status = 'active' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        } else if (userStatus === 'inactive') {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.status != 'active' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        } else {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        }

        const usersRes = await db.query(userQuery, queryParams);
        const targetUsers = usersRes.rows || [];

        if (targetUsers.length === 0) {
          throw httpError('No matching users found to send.', 400);
        }

        let mediaBuffer = null;
        if (mediaObj && mediaObj.base64) {
          mediaBuffer = Buffer.from(String(mediaObj.base64), 'base64');
        }

        sendJson(response, 200, {
          ok: true,
          queued: true,
          total: targetUsers.length,
          message: `WhatsApp message dispatch queued for ${targetUsers.length} user(s).`,
        });
        statusCode = 200;

        setImmediate(async () => {
          for (const user of targetUsers) {
            let regMobile = '';
            if (user.phone_ciphertext && typeof decryptMobile === 'function') {
              try { regMobile = decryptMobile(user.phone_ciphertext); } catch (_) {}
            }
            const dest = await resolveUserWhatsappDestination({
              db,
              userId: user.id,
              userRow: user,
              decryptMobile,
              fallbackMobile: regMobile,
            });
            if (!dest.target) continue;

            const enrichedUser = {
              ...user,
              mobile: String(regMobile || user.username || '').replace(/\D/g, ''),
              balance: (Number(BigInt(user.balance_minor || 0)) / 100).toFixed(2),
            };
            const personalizedMsg = formatBulkPersonalizedText(rawMessage, enrichedUser);

            try {
              if (mediaBuffer && mediaBuffer.length > 0) {
                await sendWhatsappMediaNotification({
                  db,
                  toNumber: dest.target,
                  mediaBuffer,
                  mimeType: mediaObj.mimeType || 'image/png',
                  fileName: mediaObj.fileName || 'attachment',
                  caption: personalizedMsg,
                  msgType: 'Bulk WhatsApp',
                  userId: user.id,
                  userName: user.business_name || user.name || user.username,
                });
              } else {
                await sendWhatsappNotification({
                  db,
                  decryptServiceConfig,
                  toNumber: dest.target,
                  message: personalizedMsg,
                  msgType: 'Bulk WhatsApp',
                  userId: user.id,
                  userName: user.business_name || user.name || user.username,
                });
              }
            } catch (err) {
              console.error(`[Bulk WhatsApp Error] User ${user.id}:`, err.message);
            }
          }
        });

        return;
      }
      if (url.pathname === '/api/admin/bulk-email/send' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request, 4_000_000);
        const targetType = String(input.targetType || 'all').trim();
        const userStatus = String(input.userStatus || 'all').trim();
        const userIds = Array.isArray(input.userIds) ? input.userIds : [];
        const rawSubject = String(input.subject || '').trim();
        const rawMessage = String(input.message || '').trim();
        const rawHtml = String(input.html || '').trim();
        const attachObj = input.attachment && typeof input.attachment === 'object' && input.attachment.base64 ? input.attachment : null;

        if (!rawSubject) throw httpError('Email subject is required.', 400);
        if (!rawMessage && !rawHtml) throw httpError('Email message text is required.', 400);

        const selectCols = `
          SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
                 u.email, u.phone_ciphertext, COALESCE(u.whatsapp_number, '') AS whatsapp_number,
                 COALESCE(u.user_type, 'API') AS user_type, u.status,
                 COALESCE(w.balance_minor, 0)::text AS balance_minor
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'`;

        let userQuery = '';
        let queryParams = [];
        if (targetType === 'specific') {
          if (userIds.length === 0) throw httpError('Please select at least one user.', 400);
          userQuery = `${selectCols} WHERE u.id = ANY($1::uuid[]) AND u.role = 'user' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
          queryParams = [userIds];
        } else if (userStatus === 'active') {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.status = 'active' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        } else if (userStatus === 'inactive') {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.status != 'active' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        } else {
          userQuery = `${selectCols} WHERE u.role = 'user' AND u.deleted_at IS NULL ORDER BY u.name ASC, u.username ASC`;
        }

        const usersRes = await db.query(userQuery, queryParams);
        const targetUsers = (usersRes.rows || []).filter((u) => String(u.email || '').includes('@'));

        if (targetUsers.length === 0) {
          throw httpError('No matching users with valid email addresses found.', 400);
        }

        const hasPlaceholders = /(\[[A-Z_]+\]|\{\{[A-Za-z_]+\}\})/.test(`${rawSubject} ${rawMessage} ${rawHtml}`);
        const attachments = attachObj
          ? [{ filename: String(attachObj.filename || 'attachment'), content: Buffer.from(String(attachObj.base64), 'base64'), contentType: attachObj.contentType || undefined }]
          : [];

        sendJson(response, 200, {
          ok: true,
          queued: true,
          total: targetUsers.length,
          mode: (!hasPlaceholders && targetUsers.length > 1) ? 'bulk_or_sequential' : 'sequential',
          message: `Bulk email dispatch queued for ${targetUsers.length} user(s).`,
        });
        statusCode = 200;

        setImmediate(async () => {
          // Try true bulk BCC batch first if non-personalized and >1 user
          if (!hasPlaceholders && targetUsers.length > 1) {
            const batchRes = await sendBulkEmailBatch({
              db,
              decryptServiceConfig,
              bccEmails: targetUsers.map((u) => u.email),
              subject: rawSubject,
              text: rawMessage,
              html: rawHtml || undefined,
              attachments,
            });
            if (batchRes && batchRes.sent) {
              for (const u of targetUsers) {
                await logSentMessage(db, {
                  userId: u.id,
                  userName: u.business_name || u.name || u.username,
                  recipient: u.email,
                  msgType: 'Bulk Email',
                  platform: 'email',
                  subject: rawSubject,
                  content: rawMessage,
                  status: 'sent',
                  responsePayload: batchRes,
                });
              }
              return;
            }
          }

          // Fallback or personalized -> send cleanly 1-by-1
          for (const user of targetUsers) {
            const userEmail = String(user.email || '').trim().toLowerCase();
            if (!userEmail || !userEmail.includes('@')) continue;

            let regMobile = '';
            if (user.phone_ciphertext && typeof decryptMobile === 'function') {
              try { regMobile = decryptMobile(user.phone_ciphertext); } catch (_) {}
            }
            const enrichedUser = {
              ...user,
              mobile: String(regMobile || user.username || '').replace(/\D/g, ''),
              balance: (Number(BigInt(user.balance_minor || 0)) / 100).toFixed(2),
            };
            const personalizedSubject = formatBulkPersonalizedText(rawSubject, enrichedUser);
            const personalizedBody = formatBulkPersonalizedText(rawMessage, enrichedUser);
            const personalizedHtml = rawHtml ? formatBulkPersonalizedText(rawHtml, enrichedUser) : undefined;

            try {
              await sendEmailNotification({
                db,
                decryptServiceConfig,
                toEmail: userEmail,
                subject: personalizedSubject,
                text: personalizedBody,
                html: personalizedHtml,
                msgType: 'Bulk Email',
              });
            } catch (err) {
              console.error(`[Bulk Email Error] User ${user.id}:`, err.message);
            }
          }
        });

        return;
      }
      if (url.pathname === '/api/admin/reports/user-send-msg-log/resend' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleResendMsg(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/buyer/disputes') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        if (session.role !== 'user') throw httpError('User access required.', 403);

        const input = await readJson(request);
        const orderId = String(input.orderId || input.order_id || '').trim();
        const refId = String(input.refId || input.ref_id || '').trim();
        const reason = String(input.reason || 'Recharge not received on customer mobile number').trim().slice(0, 255);

        if (!orderId && !refId) throw httpError('Order ID or Ref ID is required to raise a dispute.', 400);

        const orderRes = await db.query(
          `SELECT id, user_id, status, dispute_status, created_at
           FROM recharge_orders
           WHERE user_id = $1 AND (id::text = $2 OR idempotency_key = $3)
           LIMIT 1`,
          [session.id, orderId || '00000000-0000-0000-0000-000000000000', refId || ''],
        );

        if (!orderRes.rowCount) throw httpError('Transaction not found to dispute.', 404);
        const order = orderRes.rows[0];

        if (order.dispute_status === 'accepted' || order.status === 'refunded') {
          throw httpError('This transaction has already been refunded.', 400);
        }
        if (order.dispute_status === 'pending') {
          throw httpError('A dispute is already pending review for this transaction.', 400);
        }

        // Validate Dispute General Settings (complainMaxAge & complainAcceptAfter)
        const genSettings = await getGeneralSettings();
        if (genSettings.complainMaxAgeEnabled) {
          const maxDays = Number(genSettings.complainMaxAgeDays || 7);
          if (maxDays > 0) {
            const ageDays = (Date.now() - new Date(order.created_at || Date.now()).getTime()) / (1000 * 60 * 60 * 24);
            if (ageDays > maxDays) {
              throw httpError(`Complaints cannot be accepted for transactions older than ${maxDays} days.`, 400);
            }
          }
        }

        if (genSettings.complainAcceptAfterEnabled && genSettings.complainAcceptMode === 'delay') {
          let delaySec = Number(genSettings.complainAcceptValue || 0);
          if (genSettings.complainAcceptUnit === 'minutes') delaySec *= 60;
          const ageSec = (Date.now() - new Date(order.created_at || Date.now()).getTime()) / 1000;
          if (ageSec < delaySec) {
            const remSec = Math.ceil(delaySec - ageSec);
            const remText = genSettings.complainAcceptUnit === 'minutes' ? `${Math.ceil(remSec / 60)} minute(s)` : `${remSec} second(s)`;
            throw httpError(`Complain can only be submitted after ${genSettings.complainAcceptValue} ${genSettings.complainAcceptUnit || 'seconds'} of recharge. Please wait ${remText}.`, 400);
          }
        }

        const dispCode = 'DSP-' + order.id.slice(0, 8).toUpperCase();
        await db.query(
          `UPDATE recharge_orders
           SET dispute_status = 'pending', dispute_reason = $1, dispute_created_at = now(),
               dispute_resolution_note = NULL, dispute_resolved_at = NULL, dispute_resolved_by = NULL,
               updated_at = now()
           WHERE id = $2`,
          [reason, order.id],
        );

        try {
          await db.query(
            `INSERT INTO recharge_disputes (order_id, buyer_id, dispute_code, reason, status, created_at, updated_at)
             VALUES ($1, $2, $3, $4, 'pending', now(), now())`,
            [order.id, session.id, dispCode, reason],
          );
        } catch {}

        sendJson(response, 200, { ok: true, message: 'Dispute submitted successfully.', disputeCode: dispCode });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/disputes/accept') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request);
        const orderId = String(input.orderId || input.order_id || '').trim();
        const note = String(input.note || 'Accepted and refunded by Administrator').trim();
        if (!orderId) throw httpError('Order ID is required.', 400);

        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const orderRes = await client.query(
            'SELECT id, user_id, idempotency_key, mobile_number, amount_minor, cost_minor, margin_minor, status, dispute_status FROM recharge_orders WHERE id = $1 FOR UPDATE',
            [orderId],
          );
          if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
          const order = orderRes.rows[0];

          if (order.dispute_status === 'accepted' || order.status === 'refunded') {
            throw httpError('This transaction has already been refunded.', 400);
          }

          const buyerId = order.user_id;
          const refundAmountMinor = BigInt(order.cost_minor || order.amount_minor || '0');

          const buyerWalletRes = await client.query(
            "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
            [buyerId],
          );
          if (!buyerWalletRes.rowCount) throw httpError('Buyer wallet not found.', 404);
          const buyerWallet = buyerWalletRes.rows[0];
          const newBal = BigInt(buyerWallet.balance_minor || 0) + refundAmountMinor;

          await client.query(
            "UPDATE wallets SET balance_minor = $1, updated_at = now() WHERE user_id = $2 AND currency = 'INR'",
            [newBal, buyerId],
          );

          const refundKey = `admin_disp_ref_${order.id}`;
          await client.query(
            `INSERT INTO wallet_entries (
               wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key
             ) VALUES (
               $1, $2, $3, 'refund', 'recharge_dispute_refund', $4, $5
             ) ON CONFLICT (wallet_id, idempotency_key) DO NOTHING`,
            [buyerWallet.id, buyerId, refundAmountMinor, order.id, refundKey],
          );

          await client.query(
            `UPDATE recharge_orders
             SET dispute_status = 'accepted', status = 'refunded', dispute_resolved_at = now(),
                 dispute_resolved_by = $1, dispute_resolution_note = $2, updated_at = now()
             WHERE id = $3`,
            [admin.id, note, order.id],
          );

          await client.query(
            `UPDATE recharge_disputes
             SET status = 'accepted', resolution_note = $1, resolved_by = $2, resolved_at = now(), updated_at = now()
             WHERE order_id = $3`,
            [note, admin.id, order.id],
          ).catch(() => {});

          await client.query('COMMIT');
          try {
            const uRes = await db.query(
              'SELECT id, name, username, email, phone_ciphertext FROM users WHERE id = $1 LIMIT 1',
              [buyerId],
            );
            if (uRes.rowCount > 0) {
              const u = uRes.rows[0];
              let mobile = '';
              if (u.phone_ciphertext && typeof decryptMobile === 'function') {
                try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
              }
              sendNotificationEvent({
                db,
                decryptServiceConfig,
                eventKey: 'complain_solved',
                userId: u.id,
                userName: u.name || u.username,
                recipientMobile: mobile || undefined,
                recipientEmail: u.email || undefined,
                params: {
                  name: u.name || u.username,
                  username: u.username,
                  status: 'ACCEPTED / REFUNDED',
                  number: order.mobile_number || '',
                  amount: formatMinorUnits(refundAmountMinor),
                  ref_id: order.idempotency_key || order.id,
                  remark: note,
                  current_balance: formatMinorUnits(newBal),
                  date_time: new Date().toLocaleString('en-IN'),
                },
              }).catch((err) => console.warn('[Complain Accept Notification Error]', err.message));
            }
          } catch (_) {}
          sendJson(response, 200, { ok: true, message: 'Dispute accepted and refunded successfully.' });
          statusCode = 200;
          return;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
      if (url.pathname === '/api/admin/disputes/reject') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request);
        const orderId = String(input.orderId || input.order_id || '').trim();
        const note = String(input.note || 'Rejected by Administrator').trim();
        if (!orderId) throw httpError('Order ID is required.', 400);

        const orderRes = await db.query(
          'SELECT id, user_id, idempotency_key, mobile_number, amount_minor, dispute_status FROM recharge_orders WHERE id = $1',
          [orderId],
        );
        if (!orderRes.rowCount) throw httpError('Transaction not found.', 404);
        const rejOrder = orderRes.rows[0];
        if (rejOrder.dispute_status === 'accepted') {
          throw httpError('Cannot reject an already accepted/refunded dispute.', 400);
        }

        await db.query(
          `UPDATE recharge_orders
           SET dispute_status = 'rejected', dispute_resolution_note = $1, dispute_resolved_at = now(),
               dispute_resolved_by = $2, updated_at = now()
           WHERE id = $3`,
          [note, admin.id, orderId],
        );

        await db.query(
          `UPDATE recharge_disputes
           SET status = 'rejected', resolution_note = $1, resolved_by = $2, resolved_at = now(), updated_at = now()
           WHERE order_id = $3`,
          [note, admin.id, orderId],
        ).catch(() => {});

        try {
          const uRes = await db.query(
            `SELECT u.id, u.name, u.username, u.email, u.phone_ciphertext, COALESCE(w.balance_minor, 0) AS balance_minor
             FROM users u
             LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'INR'
             WHERE u.id = $1 LIMIT 1`,
            [rejOrder.user_id],
          );
          if (uRes.rowCount > 0) {
            const u = uRes.rows[0];
            let mobile = '';
            if (u.phone_ciphertext && typeof decryptMobile === 'function') {
              try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
            }
            sendNotificationEvent({
              db,
              decryptServiceConfig,
              eventKey: 'complain_solved',
              userId: u.id,
              userName: u.name || u.username,
              recipientMobile: mobile || undefined,
              recipientEmail: u.email || undefined,
              params: {
                name: u.name || u.username,
                username: u.username,
                status: 'REJECTED',
                number: rejOrder.mobile_number || '',
                amount: formatMinorUnits(rejOrder.amount_minor || 0n),
                ref_id: rejOrder.idempotency_key || rejOrder.id,
                remark: note,
                current_balance: formatMinorUnits(u.balance_minor || 0n),
                date_time: new Date().toLocaleString('en-IN'),
              },
            }).catch((err) => console.warn('[Complain Reject Notification Error]', err.message));
          }
        } catch (_) {}

        sendJson(response, 200, { ok: true, message: 'Dispute rejected.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/admin/shopping/products/save' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveShoppingProduct(request, response, admin, input);
        statusCode = response.statusCode || 200;
        return;
      }
      const shoppingProdActionMatch = url.pathname.match(/^\/api\/admin\/shopping\/products\/([0-9a-f-]{36})\/(toggle|delete)$/i);
      if (shoppingProdActionMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        if (shoppingProdActionMatch[2] === 'toggle') {
          await handleToggleShoppingProduct(request, response, shoppingProdActionMatch[1]);
        } else {
          await handleDeleteShoppingProduct(request, response, shoppingProdActionMatch[1]);
        }
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/b2c-setting/referral/save' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveB2cReferralSettings(request, response, input);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/b2c-setting/margin/bulk-save' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleBulkSaveB2cDefaults(request, response, input);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/admin/b2c-setting/margin/save-rule' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveB2cRule(request, response, input);
        statusCode = 200;
        return;
      }
      const b2cRuleActionMatch = url.pathname.match(/^\/api\/admin\/b2c-setting\/margin\/([0-9a-f-]{36})\/(toggle|delete)$/i);
      if (b2cRuleActionMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        if (b2cRuleActionMatch[2] === 'toggle') {
          await handleToggleB2cRule(request, response, b2cRuleActionMatch[1]);
        } else {
          await handleDeleteB2cRule(request, response, b2cRuleActionMatch[1]);
        }
        statusCode = 200;
        return;
      }
      const adminUserMarginSaveMatch = url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]{36})\/margins$/i);
      if (adminUserMarginSaveMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveAdminUserMargins(request, response, adminUserMarginSaveMatch[1], input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/routings/general' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveGeneralRouting(request, response, input, admin);
        statusCode = response.statusCode || 201;
        return;
      }
      const generalRoutingActionMatch = url.pathname.match(/^\/api\/admin\/routings\/general\/([0-9a-f-]{36})\/(update|status|delete)$/i);
      if (generalRoutingActionMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        const [, ruleId, action] = generalRoutingActionMatch;
        if (action === 'update') await handleSaveGeneralRouting(request, response, input, admin, ruleId);
        else if (action === 'status') await handleUpdateGeneralRoutingStatus(request, response, ruleId, input);
        else await handleDeleteGeneralRouting(request, response, ruleId);
        statusCode = response.statusCode || 200;
        return;
      }
      const adminApiActionMatch = url.pathname.match(/^\/api\/admin\/apis\/([0-9a-f-]{36})\/(check-balance|toggle|update|opcodes|delete)$/i);
      if (adminApiActionMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        const [, apiId, action] = adminApiActionMatch;
        if (action === 'check-balance') await handleCheckAdminApiBalance(request, response, apiId);
        else if (action === 'toggle') await handleToggleAdminApiStatus(request, response, apiId, input);
        else if (action === 'update') await handleUpdateAdminApiConnection(request, response, apiId, input);
        else if (action === 'opcodes') await handleUpdateAdminApiOpcodes(request, response, apiId, input);
        else await handleDeleteAdminApiConnection(request, response, apiId);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/apis/parse-document' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request, 7_500_000);
        await handleParseApiDocument(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/apis/test-balance' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleTestAdminApiBalance(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/apis/add' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSaveAdminApiConnection(request, response, input, admin);
        statusCode = response.statusCode || 201;
        return;
      }
      if (url.pathname === '/api/admin/apis/plan-api/parse-document' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request, 7_500_000);
        await handleParsePlanApiDocument(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/apis/plan-api/add' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSavePlanApi(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/apis/plan-api/switching' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleSavePlanApiSwitching(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      const planApiDeleteMatch = url.pathname.match(/^\/api\/admin\/apis\/plan-api\/([0-9a-f-]{36})\/delete$/i);
      if (planApiDeleteMatch && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleDeletePlanApi(request, response, planApiDeleteMatch[1]);
        statusCode = response.statusCode || 200;
        return;
      }

      // Recharge Report Actions
      if (url.pathname === '/api/admin/users/add' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request, 3_500_000);
        await handleAdminCreateUser(request, response, input, admin);
        statusCode = response.statusCode || 201;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/mark-failed') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleMarkFailed(request, response, input, admin);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/mark-success') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleMarkSuccess(request, response, input, admin);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/update-ope-id') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleUpdateOpeId(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/resend-callback') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleResendCallback(request, response, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/log') {
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        await handleGetLog(request, response, url);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/admin/recharge-report/raise-dispute') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleRaiseDispute(request, response, input, admin);
        statusCode = response.statusCode || 200;
        return;
      }

      if (url.pathname === '/api/admin/payments/fund-transfer' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleAdminFundTransfer(request, response, admin, input);
        statusCode = response.statusCode || 200;
        return;
      }

      if (url.pathname === '/api/admin/payments/credit-debit-note' && request.method === 'POST') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);
        const input = await readJson(request);
        await handleAdminCreditDebitNote(request, response, admin, input);
        statusCode = response.statusCode || 200;
        return;
      }

      if (url.pathname === '/api/admin/wallet/manual-update') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request);
        const username = String(input.username || '').trim();
        const actionType = String(input.actionType || 'credit').trim().toLowerCase();
        const amount = Number(input.amount || 0);
        const remark = String(input.remark || '').trim();

        if (!username) throw httpError('Username or User ID is required.', 400);
        if (!['credit', 'debit'].includes(actionType)) throw httpError('Action type must be credit or debit.', 400);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) throw httpError('A valid positive amount is required (up to 1,00,00,000).', 400);
        const amountMinor = BigInt(Math.round(amount * 100));

        const userRes = await db.query(
          "SELECT id, username, name, email, phone_ciphertext FROM users WHERE (username = $1 OR id::text = $1) AND deleted_at IS NULL",
          [username]
        );
        if (!userRes.rowCount) throw httpError('User not found with this username.', 404);
        const targetUser = userRes.rows[0];

        const client = await db.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            "INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR') ON CONFLICT (user_id, currency) DO NOTHING",
            [targetUser.id]
          );
          const walletRes = await client.query(
            "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
            [targetUser.id]
          );
          const wallet = walletRes.rows[0];

          const prevBal = BigInt(wallet.balance_minor || 0);
          if (actionType === 'debit' && prevBal < amountMinor) {
            throw httpError(`Insufficient balance. Current balance is ₹${formatMinorUnits(prevBal)}.`, 400);
          }
          const newBal = actionType === 'credit' ? prevBal + amountMinor : prevBal - amountMinor;
          await client.query(
            "UPDATE wallets SET balance_minor = $1, updated_at = now() WHERE id = $2",
            [newBal, wallet.id]
          );

          const refKey = `manual_${actionType}_${Date.now()}`;
          await client.query(
            `INSERT INTO wallet_entries (wallet_id, user_id, amount_minor, entry_type, reference_type, reference_id, idempotency_key, description)
             VALUES ($1, $2, $3, $4, 'manual_admin_update', $5, $6, $7)`,
            [wallet.id, targetUser.id, amountMinor, actionType, admin.id, refKey, remark || `Manual admin ${actionType} by ${admin.username}`]
          );

          await client.query(
            "INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details) VALUES ($1, $2, 'user_wallet', $3, $4)",
            [admin.id, `manual_wallet_${actionType}`, targetUser.id, JSON.stringify({ amountMinor: amountMinor.toString(), remark, prevBal: prevBal.toString(), newBal: newBal.toString() })]
          );

          await client.query('COMMIT');
          if (actionType === 'credit') {
            await evaluateAndCreditReferralReward({
              db,
              refereeUserId: targetUser.id,
              eventType: 'wallet_load',
              serviceCategory: 'wallet_load',
              amountMinor: BigInt(amountMinor || 0),
            }).catch(() => {});
          }
          try {
            let mobile = '';
            if (targetUser.phone_ciphertext && typeof decryptMobile === 'function') {
              try { mobile = decryptMobile(targetUser.phone_ciphertext); } catch (_) {}
            }
            sendNotificationEvent({
              db,
              decryptServiceConfig,
              eventKey: actionType === 'credit' ? 'credit_note' : 'debit_note',
              userId: targetUser.id,
              userName: targetUser.name || targetUser.username,
              recipientMobile: mobile || undefined,
              recipientEmail: targetUser.email || undefined,
              params: {
                name: targetUser.name || targetUser.username,
                username: targetUser.username,
                amount: (Number(amountMinor) / 100).toFixed(2),
                current_balance: (Number(newBal) / 100).toFixed(2),
                remark: remark || `Admin ${actionType === 'credit' ? 'Credit' : 'Debit'} Adjustment`,
                date_time: new Date().toLocaleString('en-IN'),
              },
            }).catch((err) => console.warn('[Credit/Debit Note Notification Error]', err.message));
          } catch (_) {}
          sendJson(response, 200, {
            ok: true,
            message: `Wallet ${actionType === 'credit' ? 'credited' : 'debited'} successfully.`,
            user: targetUser.username,
            amount: (Number(amountMinor) / 100).toFixed(2),
            newBalance: (Number(newBal) / 100).toFixed(2),
          });
          statusCode = 200;
          return;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      }

      if (url.pathname.startsWith('/api/user/')) {
        const apiUserSession = await getSession(request);
        if (apiUserSession && apiUserSession.userType === 'USER') {
          throw httpError('API user access required.', 403);
        }
      }
      if (url.pathname === '/api/user/api-configurations/generate-token' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        if (session.role !== 'user' || session.userType === 'USER') throw httpError('API user access required', 403);
        await handleGenerateApiTokenEndpoint(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/user/api-configurations' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        if (session.role !== 'user' || session.userType === 'USER') throw httpError('API user access required', 403);
        const input = await readJson(request);
        await handleSaveUserApiConfigurations(request, response, session, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/user/profile' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        if (session.role !== 'user' || session.userType === 'USER') throw httpError('API user access required', 403);
        const input = await readJson(request);
        await handleSaveUserProfile(request, response, session, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/user/notifications' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        if (session.role !== 'user' || session.userType === 'USER') throw httpError('API user access required', 403);
        const input = await readJson(request);
        await handleSaveUserNotifications(request, response, session, input);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/user/change-password' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);
        if (session.role !== 'user' || session.userType === 'USER') throw httpError('API user access required', 403);
        const input = await readJson(request);
        await handleUserChangePassword(request, response, session, input);
        statusCode = response.statusCode || 200;
        return;
      }

      if (url.pathname === '/api/user/ip/send-otp') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const action = String(input.action || 'add').toLowerCase();
        const ip = String(input.ip || '').trim();

        const userRow = await db.query(
          'SELECT email, phone_ciphertext FROM users WHERE id = $1',
          [session.id],
        );
        if (!userRow.rowCount) throw httpError('User not found.', 404);
        const user = userRow.rows[0];

        let mobile = '';
        try {
          mobile = decryptMobile(user.phone_ciphertext);
        } catch {}
        const email = user.email || '';

        if (!mobile && !email) {
          throw httpError('No registered mobile or email found for this user.', 400);
        }

        const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
        const challengeKey = `user_ip:${session.id}`;
        const purpose = action === 'delete' ? 'ip_delete' : 'ip_add';

        await db.query(
          `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
           VALUES ($1, $2, $3, now() + interval '5 minutes', 0, now(), NULL)
           ON CONFLICT (phone_lookup_hash) DO UPDATE SET
             otp_hash = EXCLUDED.otp_hash,
             purpose = EXCLUDED.purpose,
             expires_at = EXCLUDED.expires_at,
             attempts = 0,
             sent_at = now(),
             consumed_at = NULL`,
          [challengeKey, otpDigest(challengeKey, otp, purpose), purpose],
        );

        const actionText = action === 'delete' ? 'deleting whitelisted IP' : `whitelisting IP ${ip || ''}`.trim();
        const waMsg = `Recharge Security: Your OTP for ${actionText} is ${otp}. Valid for 5 minutes. Do not share with anyone.`;

        if (mobile) {
          sendWhatsappNotification({
            db,
            decryptServiceConfig,
            toNumber: mobile,
            message: waMsg,
          }).catch((err) => console.warn('[WhatsApp IP OTP Send Error]', err.message));
        }

        if (email) {
          sendEmailNotification({
            db,
            decryptServiceConfig,
            toEmail: email,
            subject: 'Your Verification Code',
            text: `Your One-Time Password (OTP) is ${otp}.`,
            html: `Your One-Time Password (OTP) is ${otp}.\n<div style="font-size:28px; font-weight:bold;">\n  ${otp}\n</div>`,
          }).catch((err) => console.warn('[Email IP OTP Send Error]', err.message));
        }

        sendJson(response, 200, {
          ok: true,
          message: 'OTP sent successfully to both your WhatsApp and Email.',
        });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/ip/verify-add') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const ip = String(input.ip || '').trim();
        const otp = String(input.otp || '').trim();

        if (!ip) throw httpError('IP address is required.', 400);
        if (!/^\d{6}$/.test(otp)) throw httpError('6-digit OTP is required.', 400);

        const isIp = net.isIP(ip);
        if (!isIp) throw httpError('Invalid IP address format.', 400);

        const challengeKey = `user_ip:${session.id}`;
        if (!session.impersonated_by) {
          const challenge = await db.query(
            `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
             WHERE phone_lookup_hash = $1`,
            [challengeKey],
          );
          const row = challenge.rows[0];
          if (!row || row.purpose !== 'ip_add' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
            throw httpError('OTP expired or invalid. Please request a new OTP.', 400);
          }
          if (!constantTimeEqual(row.otp_hash, otpDigest(challengeKey, otp, 'ip_add'))) {
            await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [challengeKey]);
            throw httpError('Incorrect OTP entered.', 400);
          }

          await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [challengeKey]);
        }

        await db.query(
          `INSERT INTO user_whitelisted_ips (user_id, ip_address, status)
           VALUES ($1, $2, 'approved')
           ON CONFLICT (user_id, ip_address) DO UPDATE SET status = 'approved'`,
          [session.id, ip],
        );

        sendJson(response, 200, { ok: true, message: `IP ${ip} approved and added successfully.` });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/ip/verify-delete') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const id = String(input.id || '').trim();
        const otp = String(input.otp || '').trim();

        if (!id) throw httpError('IP ID is required.', 400);
        if (!/^\d{6}$/.test(otp)) throw httpError('6-digit OTP is required.', 400);

        const challengeKey = `user_ip:${session.id}`;
        if (!session.impersonated_by) {
          const challenge = await db.query(
            `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
             WHERE phone_lookup_hash = $1`,
            [challengeKey],
          );
          const row = challenge.rows[0];
          if (!row || row.purpose !== 'ip_delete' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
            throw httpError('OTP expired or invalid. Please request a new OTP.', 400);
          }
          if (!constantTimeEqual(row.otp_hash, otpDigest(challengeKey, otp, 'ip_delete'))) {
            await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [challengeKey]);
            throw httpError('Incorrect OTP entered.', 400);
          }

          await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [challengeKey]);
        }

        await db.query(
          `DELETE FROM user_whitelisted_ips WHERE id = $1 AND user_id = $2`,
          [id, session.id],
        );

        sendJson(response, 200, { ok: true, message: 'IP address removed successfully.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/callback/send-otp') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const action = String(input.action || 'save').toLowerCase();

        const userRow = await db.query(
          'SELECT email, phone_ciphertext FROM users WHERE id = $1',
          [session.id],
        );
        if (!userRow.rowCount) throw httpError('User not found.', 404);
        const user = userRow.rows[0];

        let mobile = '';
        try {
          mobile = decryptMobile(user.phone_ciphertext);
        } catch {}
        const email = user.email || '';

        if (!mobile && !email) {
          throw httpError('No registered mobile or email found for this user.', 400);
        }

        const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
        const challengeKey = `user_cb:${session.id}`;
        const purpose = action === 'delete' ? 'callback_delete' : 'callback_save';

        await db.query(
          `INSERT INTO otp_challenges (phone_lookup_hash, otp_hash, purpose, expires_at, attempts, sent_at, consumed_at)
           VALUES ($1, $2, $3, now() + interval '5 minutes', 0, now(), NULL)
           ON CONFLICT (phone_lookup_hash) DO UPDATE SET
             otp_hash = EXCLUDED.otp_hash,
             purpose = EXCLUDED.purpose,
             expires_at = EXCLUDED.expires_at,
             attempts = 0,
             sent_at = now(),
             consumed_at = NULL`,
          [challengeKey, otpDigest(challengeKey, otp, purpose), purpose],
        );

        const actionText = action === 'delete' ? 'removing callback URL' : 'updating recharge callback URL';
        const waMsg = `Recharge Security: Your OTP for ${actionText} is ${otp}. Valid for 5 minutes. Do not share with anyone.`;

        if (mobile) {
          sendWhatsappNotification({
            db,
            decryptServiceConfig,
            toNumber: mobile,
            message: waMsg,
          }).catch((err) => console.warn('[WhatsApp Callback OTP Send Error]', err.message));
        }

        if (email) {
          sendEmailNotification({
            db,
            decryptServiceConfig,
            toEmail: email,
            subject: 'Your Verification Code',
            text: `Your One-Time Password (OTP) is ${otp}.`,
            html: `Your One-Time Password (OTP) is ${otp}.\n<div style="font-size:28px; font-weight:bold;">\n  ${otp}\n</div>`,
          }).catch((err) => console.warn('[Email Callback OTP Send Error]', err.message));
        }

        sendJson(response, 200, {
          ok: true,
          message: 'OTP sent successfully to both your WhatsApp and Email.',
        });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/callback/verify-save') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const callbackUrl = String(input.callbackUrl || '').trim();
        const otp = String(input.otp || '').trim();

        try {
          await assertSafePublicUrl(callbackUrl);
        } catch (urlErr) {
          throw httpError(urlErr.message || 'Valid public HTTP or HTTPS callback URL is required. Internal or private network URLs are forbidden.', 400);
        }
        if (!/^\d{6}$/.test(otp)) throw httpError('6-digit OTP is required.', 400);

        const challengeKey = `user_cb:${session.id}`;
        if (!session.impersonated_by) {
          const challenge = await db.query(
            `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
             WHERE phone_lookup_hash = $1`,
            [challengeKey],
          );
          const row = challenge.rows[0];
          if (!row || row.purpose !== 'callback_save' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
            throw httpError('OTP expired or invalid. Please request a new OTP.', 400);
          }
          if (!constantTimeEqual(row.otp_hash, otpDigest(challengeKey, otp, 'callback_save'))) {
            await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [challengeKey]);
            throw httpError('Incorrect OTP entered.', 400);
          }

          await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [challengeKey]);
        }

        await db.query(
          'UPDATE users SET callback_url = $1, updated_at = now() WHERE id = $2',
          [callbackUrl, session.id],
        );

        sendJson(response, 200, { ok: true, message: 'Callback URL saved and verified successfully.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/callback/verify-delete') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request);
        const otp = String(input.otp || '').trim();

        if (!/^\d{6}$/.test(otp)) throw httpError('6-digit OTP is required.', 400);

        const challengeKey = `user_cb:${session.id}`;
        if (!session.impersonated_by) {
          const challenge = await db.query(
            `SELECT otp_hash, purpose, expires_at, attempts, consumed_at FROM otp_challenges
             WHERE phone_lookup_hash = $1`,
            [challengeKey],
          );
          const row = challenge.rows[0];
          if (!row || row.purpose !== 'callback_delete' || row.consumed_at || new Date(row.expires_at) <= new Date() || row.attempts >= 5) {
            throw httpError('OTP expired or invalid. Please request a new OTP.', 400);
          }
          if (!constantTimeEqual(row.otp_hash, otpDigest(challengeKey, otp, 'callback_delete'))) {
            await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE phone_lookup_hash = $1', [challengeKey]);
            throw httpError('Incorrect OTP entered.', 400);
          }

          await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone_lookup_hash = $1', [challengeKey]);
        }

        await db.query(
          'UPDATE users SET callback_url = NULL, updated_at = now() WHERE id = $1',
          [session.id],
        );

        sendJson(response, 200, { ok: true, message: 'Callback URL deleted successfully.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/user/kyc/submit' || url.pathname === '/api/user/kyc') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('login required', 401);

        const input = await readJson(request, 12_000_000);
        const aadharNumber = String(input.aadharNumber || input.aadhar_number || '').replace(/\s+/g, '').trim();
        const panNumber = String(input.panNumber || input.pan_number || '').replace(/\s+/g, '').trim().toUpperCase();
        const gstNumber = String(input.gstNumber || input.gst_number || '').replace(/\s+/g, '').trim().toUpperCase();
        let aadharFront = String(input.aadharFront || input.aadhar_front || input.aadhar_front_data || '').trim();
        let aadharBack = String(input.aadharBack || input.aadhar_back || input.aadhar_back_data || '').trim();
        let panCard = String(input.panCard || input.pan_card || input.pan_card_data || '').trim();

        const existingKyc = await db.query(
          'SELECT aadhar_front_data, aadhar_back_data, pan_card_data FROM user_kyc WHERE user_id = $1',
          [session.id]
        );
        if (!aadharFront && existingKyc.rows[0]?.aadhar_front_data) {
          aadharFront = existingKyc.rows[0].aadhar_front_data;
        }
        if (!aadharBack && existingKyc.rows[0]?.aadhar_back_data) {
          aadharBack = existingKyc.rows[0].aadhar_back_data;
        }
        if (!panCard && existingKyc.rows[0]?.pan_card_data) {
          panCard = existingKyc.rows[0].pan_card_data;
        }

        if (!aadharNumber || aadharNumber.length < 12) {
          throw httpError('Please enter a valid 12-digit Aadhaar number.', 400);
        }
        if (!panNumber || panNumber.length !== 10) {
          throw httpError('Please enter a valid 10-character PAN number.', 400);
        }
        if (!aadharFront) {
          throw httpError('Aadhaar card front photo is required.', 400);
        }
        if (!aadharBack) {
          throw httpError('Aadhaar card back photo is required.', 400);
        }
        if (!panCard) {
          throw httpError('PAN card photo is required.', 400);
        }

        await db.query(
          `INSERT INTO user_kyc (
             user_id,
             gst_number,
             aadhar_number,
             pan_number,
             aadhar_front_data,
             aadhar_back_data,
             pan_card_data,
             status,
             rejection_reason,
             submitted_at,
             updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', NULL, now(), now())
           ON CONFLICT (user_id) DO UPDATE SET
             gst_number = EXCLUDED.gst_number,
             aadhar_number = EXCLUDED.aadhar_number,
             pan_number = EXCLUDED.pan_number,
             aadhar_front_data = EXCLUDED.aadhar_front_data,
             aadhar_back_data = EXCLUDED.aadhar_back_data,
             pan_card_data = EXCLUDED.pan_card_data,
             status = 'pending',
             rejection_reason = NULL,
             submitted_at = now(),
             updated_at = now()`,
          [session.id, gstNumber || null, aadharNumber, panNumber, aadharFront, aadharBack, panCard]
        );

        await db.query(
          `UPDATE users SET kyc_status = 'pending', updated_at = now() WHERE id = $1`,
          [session.id]
        );

        sendJson(response, 200, {
          ok: true,
          message: 'KYC submitted successfully. Verification is pending with Admin.',
        });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/admin/kyc/approve') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request);
        const kycId = String(input.kycId || input.id || '').trim();
        if (!kycId) throw httpError('KYC ID is required.', 400);

        const res = await db.query(
          `UPDATE user_kyc
           SET status = 'approved',
               rejection_reason = NULL,
               reviewed_by = $1,
               reviewed_at = now(),
               updated_at = now()
           WHERE id = $2
           RETURNING user_id`,
          [admin.id, kycId]
        );
        if (!res.rowCount) throw httpError('KYC record not found.', 404);

        const userId = res.rows[0].user_id;
        await db.query(
          `UPDATE users SET kyc_status = 'approved', updated_at = now() WHERE id = $1`,
          [userId]
        );

        try {
          const uRes = await db.query(
            'SELECT name, username, email, phone_ciphertext FROM users WHERE id = $1 LIMIT 1',
            [userId],
          );
          if (uRes.rowCount > 0) {
            const u = uRes.rows[0];
            let mobile = '';
            if (u.phone_ciphertext && typeof decryptMobile === 'function') {
              try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
            }
            sendNotificationEvent({
              db,
              decryptServiceConfig,
              eventKey: 'kyc_verified',
              userId,
              userName: u.name || u.username,
              recipientMobile: mobile || undefined,
              recipientEmail: u.email || undefined,
              params: {
                name: u.name || u.username,
                username: u.username,
                date_time: new Date().toLocaleString('en-IN'),
              },
            }).catch((err) => console.warn('[KYC Verified Notification Error]', err.message));
          }
        } catch (_) {}

        sendJson(response, 200, { ok: true, message: 'KYC approved successfully.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/admin/kyc/reject') {
        checkSameOrigin(request);
        const admin = await getSession(request);
        if (!admin) throw httpError('login required', 401);
        if (admin.role !== 'admin') throw httpError('admin access required', 403);

        const input = await readJson(request);
        const kycId = String(input.kycId || input.id || '').trim();
        const reason = String(input.reason || input.rejection_reason || '').trim();
        if (!kycId) throw httpError('KYC ID is required.', 400);
        if (!reason) throw httpError('Rejection reason is required.', 400);

        const res = await db.query(
          `UPDATE user_kyc
           SET status = 'rejected',
               rejection_reason = $1,
               reviewed_by = $2,
               reviewed_at = now(),
               updated_at = now()
           WHERE id = $3
           RETURNING user_id`,
          [reason, admin.id, kycId]
        );
        if (!res.rowCount) throw httpError('KYC record not found.', 404);

        const userId = res.rows[0].user_id;
        await db.query(
          `UPDATE users SET kyc_status = 'rejected', updated_at = now() WHERE id = $1`,
          [userId]
        );

        try {
          const uRes = await db.query(
            'SELECT name, username, email, phone_ciphertext FROM users WHERE id = $1 LIMIT 1',
            [userId],
          );
          if (uRes.rowCount > 0) {
            const u = uRes.rows[0];
            let mobile = '';
            if (u.phone_ciphertext && typeof decryptMobile === 'function') {
              try { mobile = decryptMobile(u.phone_ciphertext); } catch (_) {}
            }
            sendNotificationEvent({
              db,
              decryptServiceConfig,
              eventKey: 'kyc_rejected',
              userId,
              userName: u.name || u.username,
              recipientMobile: mobile || undefined,
              recipientEmail: u.email || undefined,
              params: {
                name: u.name || u.username,
                username: u.username,
                reason,
                date_time: new Date().toLocaleString('en-IN'),
              },
            }).catch((err) => console.warn('[KYC Rejected Notification Error]', err.message));
          }
        } catch (_) {}

        sendJson(response, 200, { ok: true, message: 'KYC rejected with reason.' });
        statusCode = 200;
        return;
      }

      if (url.pathname === '/api/recharge/operator-lookup' || url.pathname === '/api/operator/lookup') {
        const input = await readJson(request).catch(() => ({}));
        const mobile = String(input.mobile || input.number || url.searchParams.get('mobile') || url.searchParams.get('number') || '').trim();
        await handlePublicOperatorLookup(request, response, { mobile });
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/recharge/roffer-lookup' || url.pathname === '/api/roffer/lookup') {
        const input = await readJson(request).catch(() => ({}));
        const mobile = String(input.mobile || input.number || url.searchParams.get('mobile') || url.searchParams.get('number') || '').trim();
        const opCode = String(input.operatorCode || input.opCode || url.searchParams.get('opCode') || url.searchParams.get('operatorCode') || '1').trim();
        if (!mobile || mobile.replace(/\D/g, '').length < 10) {
          throw httpError('10-digit mobile number is required.', 400);
        }
        let apiUserId = String(process.env.EZYTM_PLAN_API_USER_ID || process.env.PLAN_API_USER_ID || '').trim();
        let apiPassword = String(process.env.EZYTM_PLAN_API_PASSWORD || process.env.PLAN_API_PASSWORD || '').trim();
        try {
          const cfgRow = await db.query(`SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'plan_api' AND is_enabled = true LIMIT 1`);
          if (cfgRow.rowCount > 0 && cfgRow.rows[0].config_ciphertext) {
            const dec = decryptServiceConfig(cfgRow.rows[0].config_ciphertext);
            if (dec && dec.apiUserId) apiUserId = dec.apiUserId;
            if (dec && dec.apiPassword) apiPassword = dec.apiPassword;
          }
        } catch (_) {}

        const rofferResult = await fetchEzytmRoffer({
          apiUserId,
          apiPassword,
          mobile,
          operatorCode: opCode,
        });
        sendJson(response, 200, rofferResult);
        statusCode = 200;
        return;
      }
      if (url.pathname === '/api/recharge/user-pay-wallet' && request.method === 'POST') {
        checkSameOrigin(request);
        const session = await getSession(request);
        if (!session) throw httpError('Login required.', 401);
        const input = await readJson(request);
        const result = await executeB2cWalletRecharge({
          db,
          userId: session.id,
          serviceSlug: String(input.serviceSlug || 'mobile').trim(),
          number: String(input.number || '').trim(),
          operatorName: String(input.operator || '').trim(),
          operatorCode: String(input.operatorCode || '').trim(),
          circle: String(input.circle || 'All').trim(),
          amountRupees: Number(input.amount || 0),
          encryptMobile,
          forwardRechargeToAdmin,
          getGeneralSettings,
          httpError,
        });
        sendJson(response, result.ok ? 200 : 400, result);
        statusCode = result.ok ? 200 : 400;
        return;
      }
      if (url.pathname === '/api/auth/user-otp/send' || url.pathname === '/api/auth/user-signup-otp') {
        await sendUserWhatsappOtp(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/user-otp/verify' || url.pathname === '/api/auth/user-signup-verify') {
        await verifyUserWhatsappOtp(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/otp' || url.pathname === '/api/auth/otp/whatsapp') {
        await requestWhatsappOtp(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/otp/email') {
        await requestEmailOtp(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/password-reset-otp') {
        await requestPasswordResetOtp(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/password-reset') {
        await resetPassword(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/signup') {
        await registerUser(request, response);
        statusCode = response.statusCode || 201;
        return;
      }
      if (url.pathname === '/api/auth/login') {
        await loginUser(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/logout') {
        await logoutUser(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/keepalive') {
        await handleKeepalive(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
      if (url.pathname === '/api/auth/window-closing') {
        await handleWindowClosing(request, response);
        statusCode = response.statusCode || 200;
        return;
      }
    }

    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      response.setHeader('allow', 'GET, HEAD, POST, PUT, PATCH, DELETE');
      statusCode = 405;
      sendJson(response, statusCode, { error: 'HTTP method not supported.' });
      return;
    }

    // For HEAD requests, send GET headers without body.
    const routeKey = `${request.method === 'HEAD' ? 'GET' : request.method} ${url.pathname}`;
    const route = routes.get(routeKey);
    if (!route) {
      statusCode = 404;
      if (isApiRequest(request, url)) {
        sendJson(response, statusCode, { error: 'Route not found.' });
      } else {
        const session = await getSession(request).catch(() => null);
        sendNotFoundPage(response, { requestedUrl: url.pathname, session });
      }
      return;
    }

    const result = await route(request, url);
    statusCode = result.statusCode;
    if (request.method === 'HEAD') {
      const body = JSON.stringify(result.body);
      response.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none';",
      });
      response.end();
    } else {
      sendJson(response, statusCode, result.body);
    }
  } catch (error) {
    statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    // Details logged to server log only; stack trace never sent to client.
    if (statusCode === 500) {
      console.error('Error processing request:', error);
      const diagnostic = `${new Date().toISOString()} ${request.method} ${url?.pathname || safePath(request.url)}\n${String(error?.stack || error).slice(0, 6000)}\n\n`;
      await fsp.appendFile(path.join(__dirname, 'recharge-local-error.log'), diagnostic, 'utf8').catch(() => {});
    }
    if (!response.headersSent && !response.destroyed) {
      const message = statusCode === 500 ? 'Internal server error occurred.' : error.message;
      if (statusCode === 401 && !isApiRequest(request, url)) {
        statusCode = 302;
        redirectTo(response, '/admin/login');
      } else if (statusCode === 404 && !isApiRequest(request, url)) {
        const session = await getSession(request).catch(() => null);
        sendNotFoundPage(response, { requestedUrl: url?.pathname, session });
      } else {
        sendJson(response, statusCode, { error: message });
      }
    }
  } finally {
    // Concise operational log without sensitive query/body parameters.
    console.log(`${request.method} ${safePath(request.url)} ${statusCode} ${Date.now() - startedAt}ms`);
  }
}

function safePath(requestUrl) {
  try {
    return new URL(requestUrl || '/', 'http://localhost').pathname.slice(0, 200);
  } catch {
    return '/[invalid-url]';
  }
}

// 5-6) Server setup, request timeouts, and graceful shutdown.
const server = http.createServer((request, response) => {
  void handleRequest(request, response);
});
server.requestTimeout = REQUEST_TIMEOUT_MS;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

server.on('clientError', (_error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});
server.on('error', (error) => {
  console.error('HTTP server failed to start:', error.code || 'Unknown error');
  process.exitCode = 1;
  void db.end();
});

async function startServer() {
  try {
    await initializeDatabase();
    server.listen(PORT, HOST, () => {
      console.log(`Recharge API running at http://${HOST}:${PORT}`);
      console.log('✓ Supabase / PostgreSQL database connection active and ready.');
    });
    // Auto-reconnect WhatsApp if session exists in DB or disk
    try {
      const baileysWhatsappService = require('./lib/baileys-whatsapp-service');
      void baileysWhatsappService.init(db);
    } catch (bErr) {
      console.warn('[WhatsApp] WhatsApp auto-init error:', bErr.message);
    }
    // Background sweep for Auto Success pending recharges (every 15s)
    const autoSuccessTimer = setInterval(() => {
      processPendingAutoSuccess({
        db,
        getGeneralSettings,
        dispatchBuyerCallback,
      }).catch((err) => console.warn('[AutoSuccess Sweep Error]', err.message));
    }, 15_000);
    if (typeof autoSuccessTimer.unref === 'function') autoSuccessTimer.unref();

    // Background scheduler for Daily Morning Message (checks every 20s and fires once at exact configured IST HH:MM)
    let isMorningSweepRunning = false;
    const dailyMorningTimer = setInterval(() => {
      if (isMorningSweepRunning) return;
      isMorningSweepRunning = true;
      sendDailyMorningNotifications({
        db,
        decryptServiceConfig,
        decryptMobile,
        getGeneralSettings,
      })
        .catch((err) => console.warn('[Daily Morning Notification Error]', err.message))
        .finally(() => { isMorningSweepRunning = false; });
    }, 20_000);
    if (typeof dailyMorningTimer.unref === 'function') dailyMorningTimer.unref();
  } catch (error) {
    console.error('✗ Database connection failed; API not started:', error.message);
    process.exitCode = 1;
    await db.end();
  }
}
void startServer();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`${signal} received; server shutting down gracefully.`);
    server.close((error) => {
      if (error) {
        console.error('Error shutting down server:', error);
        process.exitCode = 1;
      }
      void db.end();
    });
    // Prevent shutdown hangs from long-lived connections.
    setTimeout(() => server.closeAllConnections(), 5_000).unref();
  });
}

// Global exception and rejection handlers to prevent process crash
process.on('uncaughtException', (error) => {
  console.error('[CRITICAL] Uncaught exception in process:', error && (error.stack || error.message || error));
});

process.on('unhandledRejection', (reason) => {
  console.error('[CRITICAL] Unhandled promise rejection:', reason && (reason.stack || reason.message || reason));
});
