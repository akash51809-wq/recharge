'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_APK_PATH = path.resolve(__dirname, '..', 'public', 'easy-recharge-app.apk');

/**
 * Resolve APK file path safely and return file metadata when present.
 */
function resolveApkFile(apkPath = DEFAULT_APK_PATH) {
  const resolved = path.resolve(apkPath);
  if (!fs.existsSync(resolved)) return null;
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size <= 0) return null;
  return { filePath: resolved, size: stat.size, mtimeMs: stat.mtimeMs };
}

function formatMinorToRupees(minorValue) {
  const minor = BigInt(minorValue || 0);
  const absMinor = minor < 0n ? -minor : minor;
  const prefix = minor < 0n ? '-' : '';
  return `${prefix}${(absMinor / 100n).toString()}.${String(absMinor % 100n).padStart(2, '0')}`;
}

function createMobileApi({ db, getUserWalletData, redisService, sendJson, apkPath = DEFAULT_APK_PATH }) {
  /**
   * Stream the compiled Android APK directly to browsers or mobile clients.
   */
  async function serveApkDownload(request, response) {
    const fileInfo = resolveApkFile(apkPath);
    if (!fileInfo) {
      sendJson(response, 404, {
        ok: false,
        error: 'Android APK build is not available yet.',
      });
      return 404;
    }

    const headers = {
      'content-type': 'application/vnd.android.package-archive',
      'content-length': String(fileInfo.size),
      'content-disposition': 'attachment; filename="EasyRechargeSolution.apk"',
      'cache-control': 'no-cache, no-store, must-revalidate',
      'x-content-type-options': 'nosniff',
    };

    if (request.method === 'HEAD') {
      response.writeHead(200, headers);
      response.end();
      return 200;
    }

    response.writeHead(200, headers);
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(fileInfo.filePath);
      stream.on('error', reject);
      stream.on('end', resolve);
      response.on('close', () => {
        stream.destroy();
        resolve();
      });
      stream.pipe(response);
    });
    return 200;
  }

  /**
   * Build authenticated Mobile Dashboard payload using PostgreSQL + Redis cache.
   */
  async function handleMobileDashboard(user, response) {
    const cacheKey = `mobile:dashboard:${user.id}`;
    if (redisService) {
      try {
        const cached = await redisService.get(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          sendJson(response, 200, { ...parsed, cached: true });
          return 200;
        }
      } catch (_) {}
    }

    const [
      walletData,
      userRowRes,
      todayStatsRes,
      recentRechargesRes,
      recentFundsRes,
      unreadAlertsRes,
      websiteRes,
    ] = await Promise.all([
      getUserWalletData(db, user.id),
      db.query(
        `SELECT id, username, name, business_name, role, COALESCE(user_type, 'API') AS user_type, city, state, kyc_status
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [user.id],
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'successful')::int AS success_count,
           COALESCE(SUM(amount_minor) FILTER (WHERE status = 'successful'), 0)::bigint AS success_minor,
           COUNT(*) FILTER (WHERE status IN ('pending', 'processing'))::int AS pending_count,
           COALESCE(SUM(margin_minor) FILTER (WHERE status = 'successful'), 0)::bigint AS margin_minor
         FROM recharge_orders
         WHERE user_id = $1
           AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
        [user.id],
      ).catch(() => ({ rows: [{}] })),
      db.query(
        `SELECT r.id, r.mobile_number, r.operator_name, r.amount_minor, r.status, r.created_at
         FROM recharge_orders r
         WHERE r.user_id = $1
         ORDER BY r.created_at DESC
         LIMIT 5`,
        [user.id],
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, amount_minor, status, reference_number, payment_mode, created_at
         FROM wallet_fund_requests
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 5`,
        [user.id],
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT COUNT(*)::int AS cnt
         FROM user_notifications
         WHERE user_id = $1 AND is_read = false`,
        [user.id],
      ).catch(() => ({ rows: [{ cnt: 0 }] })),
      db.query(
        `SELECT website_name, news_ticker, news_ticker_enabled
         FROM website_settings
         WHERE id = 1
         LIMIT 1`,
      ).catch(() => ({ rows: [] })),
    ]);

    const u = userRowRes.rows[0] || {};
    const stats = todayStatsRes.rows[0] || {};
    const ws = websiteRes.rows[0] || {};

    const activity = [];
    for (const r of recentRechargesRes.rows || []) {
      activity.push({
        id: `rch-${r.id}`,
        kind: 'recharge',
        title: `${r.operator_name || 'Mobile'} Recharge`,
        subtitle: r.mobile_number || '-',
        amountFormatted: formatMinorToRupees(r.amount_minor || 0),
        amountMinor: String(r.amount_minor || 0),
        status: String(r.status || 'pending').toLowerCase(),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      });
    }
    for (const f of recentFundsRes.rows || []) {
      activity.push({
        id: `fund-${f.id}`,
        kind: 'order',
        title: `Fund Request #${String(f.reference_number || f.id).slice(-6)}`,
        subtitle: f.payment_mode || 'Wallet Topup',
        amountFormatted: formatMinorToRupees(f.amount_minor || 0),
        amountMinor: String(f.amount_minor || 0),
        status: String(f.status || 'pending').toLowerCase(),
        createdAt: f.created_at ? new Date(f.created_at).toISOString() : null,
      });
    }
    activity.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    const payload = {
      ok: true,
      brandName: ws.website_name || 'Easy Recharge Solution',
      ticker: ws.news_ticker_enabled !== false && ws.news_ticker ? String(ws.news_ticker).trim() : null,
      user: {
        id: user.id,
        userId: u.username || user.username,
        name: u.name || user.name || 'Partner',
        businessName: u.business_name || '',
        tierLabel: String(u.user_type || user.userType || 'API').toUpperCase() === 'USER'
          ? 'USER'
          : (u.kyc_status === 'approved' ? 'Premium User' : 'Verified Partner'),
        role: u.role || user.role || 'user',
        userType: String(u.user_type || user.userType || 'API').trim().toUpperCase(),
        city: u.city || '',
        state: u.state || '',
      },
      wallet: {
        balanceFormatted: walletData.formatted.totalBalance,
        balanceMinor: String(walletData.balanceMinor || 0),
      },
      todayStats: {
        successCount: Number(stats.success_count || 0),
        successFormatted: formatMinorToRupees(stats.success_minor || 0),
        pendingCount: Number(stats.pending_count || 0),
        marginFormatted: formatMinorToRupees(stats.margin_minor || 0),
      },
      unreadNotifications: Number(unreadAlertsRes.rows?.[0]?.cnt || 0),
      recentActivity: activity.slice(0, 6),
    };

    if (redisService) {
      try {
        await redisService.set(cacheKey, JSON.stringify(payload), 10);
      } catch (_) {}
    }

    sendJson(response, 200, payload);
    return 200;
  }

  return {
    serveApkDownload,
    handleMobileDashboard,
  };
}

module.exports = {
  createMobileApi,
  resolveApkFile,
  DEFAULT_APK_PATH,
};
