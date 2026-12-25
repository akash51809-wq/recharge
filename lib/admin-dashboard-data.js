'use strict';

/**
 * Data aggregation module for the Admin Live Dashboard.
 * Queries PostgreSQL in parallel with strict parameter binding,
 * BigInt minor-unit arithmetic, and graceful fallbacks on empty schemas.
 */

const PERIOD_TYPES = ['daily', 'weekly', 'live'];

function normalizePeriod(rawPeriod) {
  const candidate = String(rawPeriod || 'daily').trim().toLowerCase();
  return PERIOD_TYPES.includes(candidate) ? candidate : 'daily';
}

function getTodayRangeIST() {
  const now = new Date();
  const istDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return {
    istDateStr,
    startOfDay: `${istDateStr} 00:00:00+05:30`,
    endOfDay: `${istDateStr} 23:59:59.999+05:30`,
  };
}

function getPeriodRangeIST(period) {
  const normalized = normalizePeriod(period);
  const { istDateStr, startOfDay, endOfDay } = getTodayRangeIST();

  if (normalized === 'weekly') {
    const todayUtc = new Date(`${istDateStr}T00:00:00Z`);
    const weekAgoUtc = new Date(todayUtc.getTime() - 6 * 24 * 60 * 60 * 1000);
    const weekStartStr = weekAgoUtc.toISOString().slice(0, 10);
    return {
      period: normalized,
      label: `${weekStartStr} to ${istDateStr} (7D IST)`,
      startAt: `${weekStartStr} 00:00:00+05:30`,
      endAt: endOfDay,
    };
  }

  if (normalized === 'live') {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    return {
      period: normalized,
      label: 'Last 60 Minutes (Live)',
      startAt: hourAgo.toISOString(),
      endAt: now.toISOString(),
    };
  }

  return {
    period: 'daily',
    label: `Today (${istDateStr} IST)`,
    startAt: startOfDay,
    endAt: endOfDay,
  };
}

function formatRupeesFromMinor(minorValue, formatMinorUnits) {
  if (typeof formatMinorUnits === 'function') {
    return formatMinorUnits(minorValue);
  }
  const minor = BigInt(minorValue || 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const whole = abs / 100n;
  const cents = abs % 100n;
  return `${sign}${whole.toLocaleString('en-IN')}.${String(cents).padStart(2, '0')}`;
}

function formatCompactRupees(minorValue) {
  const minor = BigInt(minorValue || 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const whole = abs / 100n;
  const cents = abs % 100n;
  if (cents === 0n) {
    return `${sign}${whole.toLocaleString('en-IN')}`;
  }
  return `${sign}${whole.toLocaleString('en-IN')}.${String(cents).padStart(2, '0')}`;
}

function getOperatorColor(opName = '') {
  const n = String(opName).toLowerCase();
  if (n.includes('jio')) return '#0284c7';
  if (n.includes('airtel')) return '#ef4444';
  if (n.includes('vi') || n.includes('vodafone') || n.includes('idea')) return '#f59e0b';
  if (n.includes('bsnl')) return '#10b981';
  if (n.includes('dish') || n.includes('dth')) return '#f97316';
  if (n.includes('tata') || n.includes('play')) return '#8b5cf6';
  return '#475569';
}

function getWhatsAppRuntimeStatus() {
  try {
    const resolved = require.resolve('./baileys-whatsapp-service');
    const cached = require.cache && require.cache[resolved];
    if (cached && cached.exports && typeof cached.exports.getStatus === 'function') {
      return cached.exports.getStatus();
    }
  } catch (_) {
    // Ignore when Baileys service has not been loaded in isolated unit tests
  }
  return null;
}

function buildServiceMatrix(serviceRows, fundRows, fallbackOperatorRows, period) {
  const buckets = {
    Mobile: { key: 'mobile', name: 'Mobile', successCount: 0, successMinor: 0n, pendingCount: 0, pendingMinor: 0n, failedCount: 0, failedMinor: 0n, totalCount: 0, totalMinor: 0n },
    DTH: { key: 'dth', name: 'DTH', successCount: 0, successMinor: 0n, pendingCount: 0, pendingMinor: 0n, failedCount: 0, failedMinor: 0n, totalCount: 0, totalMinor: 0n },
    Postpaid: { key: 'postpaid', name: 'Postpaid', successCount: 0, successMinor: 0n, pendingCount: 0, pendingMinor: 0n, failedCount: 0, failedMinor: 0n, totalCount: 0, totalMinor: 0n },
    Utility: { key: 'utility', name: 'Utility', successCount: 0, successMinor: 0n, pendingCount: 0, pendingMinor: 0n, failedCount: 0, failedMinor: 0n, totalCount: 0, totalMinor: 0n },
    'Online Payments': { key: 'online', name: 'Online Payments', successCount: 0, successMinor: 0n, pendingCount: 0, pendingMinor: 0n, failedCount: 0, failedMinor: 0n, totalCount: 0, totalMinor: 0n },
  };

  if (Array.isArray(serviceRows) && serviceRows.length > 0) {
    for (const row of serviceRows) {
      const target = buckets[row.service_bucket] || buckets.Utility;
      target.successCount += Number(row.ok_cnt || 0);
      target.successMinor += BigInt(row.ok_minor || 0);
      target.pendingCount += Number(row.wait_cnt || 0);
      target.pendingMinor += BigInt(row.wait_minor || 0);
      target.failedCount += Number(row.fail_cnt || 0);
      target.failedMinor += BigInt(row.fail_minor || 0);
      target.totalCount += Number(row.all_cnt || 0);
      target.totalMinor += BigInt(row.all_minor || 0);
    }
  } else if (period === 'daily' && Array.isArray(fallbackOperatorRows) && fallbackOperatorRows.length > 0) {
    for (const op of fallbackOperatorRows) {
      const st = String(op.service_type || '').toLowerCase();
      let target = buckets.Mobile;
      if (st.includes('dth')) target = buckets.DTH;
      else if (st.includes('postpaid')) target = buckets.Postpaid;
      else if (st && !st.includes('mobile') && !st.includes('prepaid')) target = buckets.Utility;

      const sCnt = Number(op.success_count || 0);
      const sVal = BigInt(op.success_val || 0);
      const tCnt = Number(op.total_count || 0);
      const tVal = BigInt(op.total_val || 0);
      const pCnt = Number(op.pending_count || 0);
      const fCnt = Number(op.failed_count || 0);
      const remVal = tVal > sVal ? tVal - sVal : 0n;
      const pVal = (pCnt + fCnt) > 0 && pCnt > 0 ? (remVal * BigInt(pCnt)) / BigInt(pCnt + fCnt) : 0n;
      const fVal = remVal > pVal ? remVal - pVal : 0n;

      target.successCount += sCnt;
      target.successMinor += sVal;
      target.pendingCount += pCnt;
      target.pendingMinor += pVal;
      target.failedCount += fCnt;
      target.failedMinor += fVal;
      target.totalCount += tCnt;
      target.totalMinor += tVal;
    }
  }

  if (Array.isArray(fundRows) && fundRows.length > 0) {
    const online = buckets['Online Payments'];
    for (const row of fundRows) {
      const cnt = Number(row.cnt || 0);
      const amt = BigInt(row.amt || 0);
      const status = String(row.fund_status || '').toLowerCase();
      if (status === 'approved' || status === 'success' || status === 'successful') {
        online.successCount += cnt;
        online.successMinor += amt;
      } else if (status === 'pending') {
        online.pendingCount += cnt;
        online.pendingMinor += amt;
      } else {
        online.failedCount += cnt;
        online.failedMinor += amt;
      }
      online.totalCount += cnt;
      online.totalMinor += amt;
    }
  }

  const orderedRows = [
    buckets.Mobile,
    buckets.DTH,
    buckets.Postpaid,
    buckets['Online Payments'],
    buckets.Utility,
  ];

  // Keep Utility visible only when it has activity, or always show the 4 main rows + Utility when present
  const visibleRows = orderedRows[4].totalCount > 0
    ? orderedRows
    : orderedRows.slice(0, 4);

  const contributionTotalMinor = visibleRows.reduce((acc, item) => acc + item.totalMinor, 0n);
  const contributionPalette = {
    Mobile: { start: '#38bdf8', end: '#2563eb', depth: '#1d4ed8', dot: '#38bdf8' },
    DTH: { start: '#4ade80', end: '#16a34a', depth: '#15803d', dot: '#22c55e' },
    Postpaid: { start: '#fde047', end: '#f59e0b', depth: '#d97706', dot: '#f59e0b' },
    'Online Payments': { start: '#fb7185', end: '#e11d48', depth: '#be123c', dot: '#f43f5e' },
    Utility: { start: '#a78bfa', end: '#7c3aed', depth: '#5b21b6', dot: '#8b5cf6' },
  };

  const contributionSlices = visibleRows.map((item) => {
    const sharePct = contributionTotalMinor > 0n
      ? Number((item.totalMinor * 1000n) / contributionTotalMinor) / 10
      : 0;
    const colors = contributionPalette[item.name] || contributionPalette.Utility;
    return {
      key: item.key,
      name: item.name,
      totalCount: item.totalCount,
      totalMinor: item.totalMinor,
      totalFormatted: formatCompactRupees(item.totalMinor),
      sharePct,
      colors,
    };
  });

  return {
    rows: visibleRows,
    contributionTotalMinor,
    contributionSlices,
  };
}

function buildSegmentTables(userSegmentRows, todayMarginMinor, rechargeStatRow) {
  const orderedSegments = ['Distributors', 'Buyers / Retailers', 'Pending / Blocked'];
  const segmentMap = new Map();
  for (const seg of orderedSegments) {
    segmentMap.set(seg, {
      segment: seg,
      userCount: 0,
      kycApproved: 0,
      balanceMinor: 0n,
    });
  }

  let adminCount = 0;
  let adminBalanceMinor = 0n;

  for (const r of (userSegmentRows || [])) {
    const segName = String(r.user_segment || 'Buyers / Retailers');
    const balM = BigInt(r.balance_sum_minor || 0);
    const cnt = Number(r.user_count || 0);
    const kycCnt = Number(r.kyc_approved_count || 0);

    if (segName === 'Admin') {
      adminCount += cnt;
      adminBalanceMinor += balM;
      continue;
    }

    const bucket = segmentMap.get(segName) || segmentMap.get('Buyers / Retailers');
    bucket.userCount += cnt;
    bucket.kycApproved += kycCnt;
    bucket.balanceMinor += balM;
  }

  const balanceRows = orderedSegments.map((name) => {
    const item = segmentMap.get(name);
    return {
      segment: item.segment,
      balanceMinor: item.balanceMinor,
    };
  });

  const totals = balanceRows.reduce((acc, row) => ({
    balanceMinor: acc.balanceMinor + row.balanceMinor,
  }), { balanceMinor: 0n });

  const adminRow = {
    segment: 'Admin / Margin',
    balanceMinor: adminBalanceMinor,
    marginMinor: todayMarginMinor,
    totalMinor: adminBalanceMinor + todayMarginMinor,
    isAdmin: true,
  };

  const totalUsers = orderedSegments.reduce((acc, name) => acc + segmentMap.get(name).userCount, 0);
  const kycVerifiedTotal = orderedSegments.reduce((acc, name) => acc + segmentMap.get(name).kycApproved, 0);

  const accountRows = [
    { label: 'Distributors', count: segmentMap.get('Distributors').userCount, icon: 'dist', path: '/admin/users/list' },
    { label: 'Buyers / Retailers', count: segmentMap.get('Buyers / Retailers').userCount, icon: 'buyer', path: '/admin/users/list' },
    { label: 'KYC Verified', count: kycVerifiedTotal, icon: 'kyc', path: '/admin/users/pending-kyc' },
    { label: 'Total Users', count: totalUsers, icon: 'total', isTotal: true, path: '/admin/users/list' },
    { label: 'Admin Accounts', count: adminCount, icon: 'admin', path: '/admin/users/list' },
  ];

  const rs = rechargeStatRow || {};
  const successStatMinor = BigInt(rs.success_stat_minor || 0);
  const pendingStatMinor = BigInt(rs.pending_stat_minor || 0);
  const failedStatMinor = BigInt(rs.failed_stat_minor || 0);
  const totalStatMinor = BigInt(rs.total_stat_minor || 0);
  const marginStatMinor = BigInt(rs.margin_stat_minor || todayMarginMinor || 0);

  const rechargeStatRows = [
    { label: 'Success Volume', amountMinor: successStatMinor, icon: 'bag', tone: 'teal' },
    { label: 'Pending Queue', amountMinor: pendingStatMinor, icon: 'clock', tone: 'amber' },
    { label: 'Failed / Refunded', amountMinor: failedStatMinor, icon: 'alert', tone: 'rose' },
    { label: 'Total Volume', amountMinor: totalStatMinor, icon: 'sum', tone: 'slate', isTotal: true },
    { label: 'Margin Earned', amountMinor: marginStatMinor, icon: 'trend', tone: 'emerald', isMargin: true },
  ];

  return {
    balanceRows,
    balanceTotals: totals,
    adminBalanceRow: adminRow,
    accountRows,
    rechargeStatRows,
  };
}

async function fetchAdminDashboardData({ db, formatMinorUnits, period = 'daily', admin = {} }) {
  const { istDateStr, startOfDay, endOfDay } = getTodayRangeIST();
  const periodInfo = getPeriodRangeIST(period);

  const [
    pendingRechargeRes,
    pendingComplaintRes,
    pendingFundRes,
    pendingKycRes,
    todayTxnsRes,
    operatorSummaryRes,
    periodServiceRes,
    periodFundRes,
    userSegmentRes,
    rechargeSegmentRes,
    topBuyersRes,
    websiteSettingsRes,
  ] = await Promise.all([
    // 1. Pending Recharge
    db.query(`
      SELECT
        COUNT(*)::int AS count,
        COALESCE(SUM(amount_minor), 0)::bigint AS amount_minor
      FROM recharge_orders
      WHERE UPPER(status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS')
    `).catch(() => ({ rows: [{ count: 0, amount_minor: 0 }] })),

    // 2. Pending Complaint / Dispute
    db.query(`
      SELECT
        COUNT(*)::int AS count,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS amount_minor
      FROM recharge_orders r
      LEFT JOIN recharge_disputes d ON d.order_id = r.id
      WHERE (r.dispute_status IS NOT NULL AND LOWER(r.dispute_status) = 'pending')
         OR (d.id IS NOT NULL AND LOWER(COALESCE(d.status, 'pending')) = 'pending' AND (r.dispute_status IS NULL OR LOWER(r.dispute_status) = 'pending'))
    `).catch(() => ({ rows: [{ count: 0, amount_minor: 0 }] })),

    // 3. Pending Payment (Fund Requests)
    db.query(`
      SELECT
        COUNT(*)::int AS count,
        COALESCE(SUM(amount_minor), 0)::bigint AS amount_minor
      FROM wallet_fund_requests
      WHERE LOWER(status) = 'pending'
    `).catch(() => ({ rows: [{ count: 0, amount_minor: 0 }] })),

    // 4. Pending KYC
    db.query(`
      SELECT COUNT(*)::int AS count
      FROM user_kyc
      WHERE LOWER(status) = 'pending'
    `).catch(() => ({ rows: [{ count: 0 }] })),

    // 5. Today Recharge Transactions & Purchase
    db.query(`
      SELECT
        COUNT(*)::int AS total_txns,
        COALESCE(SUM(amount_minor), 0)::bigint AS total_volume_minor,
        COUNT(*) FILTER (WHERE UPPER(status) IN ('SUCCESS', 'SUCCESSFUL'))::int AS success_txns,
        COALESCE(SUM(amount_minor) FILTER (WHERE UPPER(status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS success_volume_minor,
        COUNT(*) FILTER (WHERE UPPER(status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS'))::int AS pending_txns,
        COALESCE(SUM(amount_minor) FILTER (WHERE UPPER(status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS')), 0)::bigint AS pending_volume_minor,
        COUNT(*) FILTER (WHERE UPPER(status) IN ('FAILED', 'FAILURE', 'REFUNDED'))::int AS failed_txns,
        COALESCE(SUM(amount_minor) FILTER (WHERE UPPER(status) IN ('FAILED', 'FAILURE', 'REFUNDED')), 0)::bigint AS failed_volume_minor,
        COALESCE(SUM(cost_minor) FILTER (WHERE UPPER(status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS purchase_cost_minor,
        COALESCE(SUM(margin_minor) FILTER (WHERE UPPER(status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS purchase_margin_minor,
        COUNT(DISTINCT user_id) FILTER (WHERE UPPER(status) IN ('SUCCESS', 'SUCCESSFUL'))::int AS active_buyers
      FROM recharge_orders
      WHERE created_at >= $1 AND created_at <= $2
    `, [startOfDay, endOfDay]).catch(() => ({ rows: [{
      total_txns: 0, total_volume_minor: 0,
      success_txns: 0, success_volume_minor: 0,
      pending_txns: 0, pending_volume_minor: 0,
      failed_txns: 0, failed_volume_minor: 0,
      purchase_cost_minor: 0, purchase_margin_minor: 0,
      active_buyers: 0,
    }] })),

    // 6. Today Operator-wise Summary
    db.query(`
      SELECT
        COALESCE(o.operator_name, r.operator_name, r.operator_code, 'Unknown') AS op_name,
        COALESCE(o.service_type, 'Mobile Recharge') AS service_type,
        COUNT(*)::int AS total_count,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS total_val,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL'))::int AS success_count,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS success_val,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('FAILED', 'FAILURE', 'REFUNDED'))::int AS failed_count,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS'))::int AS pending_count,
        COALESCE(SUM(r.margin_minor) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS margin_val
      FROM recharge_orders r
      LEFT JOIN operator_definitions o ON o.id = r.operator_id
      WHERE r.created_at >= $1 AND r.created_at <= $2
      GROUP BY 1, 2
      ORDER BY total_val DESC
    `, [startOfDay, endOfDay]).catch(() => ({ rows: [] })),

    // 7. Period Service Matrix (Daily / Weekly / Live)
    db.query(`
      SELECT
        CASE
          WHEN LOWER(COALESCE(o.service_type, 'Mobile Recharge')) IN ('mobile recharge', 'prepaid', 'mobile') THEN 'Mobile'
          WHEN LOWER(COALESCE(o.service_type, '')) = 'dth' THEN 'DTH'
          WHEN LOWER(COALESCE(o.service_type, '')) = 'postpaid' THEN 'Postpaid'
          ELSE 'Utility'
        END AS service_bucket,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL'))::int AS ok_cnt,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS ok_minor,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS'))::int AS wait_cnt,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS')), 0)::bigint AS wait_minor,
        COUNT(*) FILTER (WHERE UPPER(r.status) IN ('FAILED', 'FAILURE', 'REFUNDED'))::int AS fail_cnt,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('FAILED', 'FAILURE', 'REFUNDED')), 0)::bigint AS fail_minor,
        COUNT(*)::int AS all_cnt,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS all_minor
      FROM public.recharge_orders r
      LEFT JOIN public.operator_definitions o ON o.id = r.operator_id
      WHERE r.created_at >= $1 AND r.created_at <= $2
      GROUP BY service_bucket
    `, [periodInfo.startAt, periodInfo.endAt]).catch(() => ({ rows: [] })),

    // 8. Period Online Payments (Wallet Fund Requests)
    db.query(`
      SELECT
        LOWER(wfr.status) AS fund_status,
        COUNT(*)::int AS cnt,
        COALESCE(SUM(wfr.amount_minor), 0)::bigint AS amt
      FROM public.wallet_fund_requests wfr
      WHERE wfr.created_at >= $1 AND wfr.created_at <= $2
      GROUP BY LOWER(wfr.status)
    `, [periodInfo.startAt, periodInfo.endAt]).catch(() => ({ rows: [] })),

    // 9. User & Balance Segments (Single Unified Wallet)
    db.query(`
      WITH user_segments AS (
        SELECT
          u.id,
          u.role,
          u.status,
          u.kyc_status,
          CASE
            WHEN u.role = 'admin' THEN 'Admin'
            WHEN EXISTS (
              SELECT 1 FROM public.users ch
              WHERE ch.parent_user_id = u.id AND ch.deleted_at IS NULL
            ) THEN 'Distributors'
            WHEN u.status <> 'active' THEN 'Pending / Blocked'
            ELSE 'Buyers / Retailers'
          END AS user_segment,
          COALESCE(w.balance_minor, 0)::bigint AS balance_minor
        FROM public.users u
        LEFT JOIN public.wallets w ON w.user_id = u.id AND w.currency = 'INR'
        WHERE u.deleted_at IS NULL
      )
      SELECT
        user_segment,
        COUNT(*)::int AS user_count,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(kyc_status, '')) = 'approved')::int AS kyc_approved_count,
        COALESCE(SUM(balance_minor), 0)::bigint AS balance_sum_minor
      FROM user_segments
      GROUP BY user_segment
    `).catch(() => ({ rows: [] })),

    // 10. Recharge Stats Breakdown (Today IST)
    db.query(`
      SELECT
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS success_stat_minor,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('PENDING', 'PROCESSING', 'IN_PROCESS')), 0)::bigint AS pending_stat_minor,
        COALESCE(SUM(r.amount_minor) FILTER (WHERE UPPER(r.status) IN ('FAILED', 'FAILURE', 'REFUNDED')), 0)::bigint AS failed_stat_minor,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS total_stat_minor,
        COALESCE(SUM(r.margin_minor) FILTER (WHERE UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')), 0)::bigint AS margin_stat_minor
      FROM public.recharge_orders r
      WHERE r.created_at >= $1 AND r.created_at <= $2
    `, [startOfDay, endOfDay]).catch(() => ({ rows: [] })),

    // 11. Top Buyers (Today IST)
    db.query(`
      SELECT
        u.id,
        COALESCE(u.name, u.username, 'Buyer') AS display_name,
        COALESCE(u.username, '') AS username,
        COUNT(*)::int AS txn_count,
        COALESCE(SUM(r.amount_minor), 0)::bigint AS vol_minor
      FROM public.recharge_orders r
      JOIN public.users u ON u.id = r.user_id
      WHERE r.created_at >= $1 AND r.created_at <= $2
        AND UPPER(r.status) IN ('SUCCESS', 'SUCCESSFUL')
      GROUP BY u.id, u.name, u.username
      ORDER BY vol_minor DESC
      LIMIT 5
    `, [startOfDay, endOfDay]).catch(() => ({ rows: [] })),

    // 12. Website Settings (brand name)
    db.query(`
      SELECT website_name
      FROM public.website_settings
      WHERE id = 1
      LIMIT 1
    `).catch(() => ({ rows: [] })),
  ]);

  const pRecharge = pendingRechargeRes.rows[0] || { count: 0, amount_minor: 0 };
  const pComplaint = pendingComplaintRes.rows[0] || { count: 0, amount_minor: 0 };
  const pFund = pendingFundRes.rows[0] || { count: 0, amount_minor: 0 };
  const pKyc = pendingKycRes.rows[0] || { count: 0 };

  const todayTxn = todayTxnsRes.rows[0] || {};
  const totalTxns = Number(todayTxn.total_txns || 0);
  const totalVolMinor = BigInt(todayTxn.total_volume_minor || 0);
  const successTxns = Number(todayTxn.success_txns || 0);
  const successVolMinor = BigInt(todayTxn.success_volume_minor || 0);
  const pendingTxns = Number(todayTxn.pending_txns || 0);
  const pendingVolMinor = BigInt(todayTxn.pending_volume_minor || 0);
  const failedTxns = Number(todayTxn.failed_txns || 0);
  const failedVolMinor = BigInt(todayTxn.failed_volume_minor || 0);
  const purchaseCostMinor = BigInt(todayTxn.purchase_cost_minor || 0);
  const purchaseMarginMinor = BigInt(todayTxn.purchase_margin_minor || 0);
  const activeBuyers = Number(todayTxn.active_buyers || 0);

  const txnSuccessRate = totalTxns > 0 ? ((successTxns * 100) / totalTxns).toFixed(1) : '0.0';
  const marginPercent = successVolMinor > 0n ? (Number(purchaseMarginMinor * 10000n / successVolMinor) / 100).toFixed(2) : '0.00';

  const operatorRows = operatorSummaryRes.rows || [];
  let grandOpTotalCount = 0;
  let grandOpTotalValMinor = 0n;
  let grandOpSuccessCount = 0;
  let grandOpSuccessValMinor = 0n;
  let grandOpMarginMinor = 0n;

  const normalizedOperatorRows = operatorRows.map((op) => {
    const opCount = Number(op.total_count || 0);
    const opValMinor = BigInt(op.total_val || 0);
    const opSuccessCount = Number(op.success_count || 0);
    const opSuccessValMinor = BigInt(op.success_val || 0);
    const opMarginMinor = BigInt(op.margin_val || 0);

    grandOpTotalCount += opCount;
    grandOpTotalValMinor += opValMinor;
    grandOpSuccessCount += opSuccessCount;
    grandOpSuccessValMinor += opSuccessValMinor;
    grandOpMarginMinor += opMarginMinor;

    return {
      opName: op.op_name,
      serviceType: op.service_type,
      totalCount: opCount,
      totalValMinor: opValMinor,
      successCount: opSuccessCount,
      successValMinor: opSuccessValMinor,
      failedCount: Number(op.failed_count || 0),
      pendingCount: Number(op.pending_count || 0),
      marginMinor: opMarginMinor,
      color: getOperatorColor(op.op_name),
    };
  });

  const operatorBreakdown = normalizedOperatorRows.map((op) => {
    const sharePct = grandOpTotalValMinor > 0n
      ? (Number(op.totalValMinor * 10000n / grandOpTotalValMinor) / 100).toFixed(1)
      : '0.0';
    const successPct = op.totalCount > 0 ? ((op.successCount * 100) / op.totalCount).toFixed(1) : '0.0';
    const avgTicketRupees = op.totalCount > 0 ? (Number(op.totalValMinor) / (op.totalCount * 100)).toFixed(2) : '0.00';
    const opMarginPct = op.successValMinor > 0n
      ? (Number(op.marginMinor * 10000n / op.successValMinor) / 100).toFixed(2)
      : '0.00';
    return {
      ...op,
      sharePct,
      successPct,
      avgTicketRupees,
      opMarginPct,
    };
  });

  const grandSuccessPct = grandOpTotalCount > 0 ? ((grandOpSuccessCount * 100) / grandOpTotalCount).toFixed(1) : '0.0';
  const grandAvgTicket = grandOpTotalCount > 0 ? (Number(grandOpTotalValMinor) / (grandOpTotalCount * 100)).toFixed(2) : '0.00';
  const grandMarginPct = grandOpSuccessValMinor > 0n ? (Number(grandOpMarginMinor * 10000n / grandOpSuccessValMinor) / 100).toFixed(2) : '0.00';

  const serviceMatrix = buildServiceMatrix(
    periodServiceRes.rows,
    periodFundRes.rows,
    operatorRows,
    periodInfo.period,
  );

  const websiteRow = (websiteSettingsRes.rows && websiteSettingsRes.rows[0]) || {};
  const websiteName = String(websiteRow.website_name || 'Recharge Platform').trim() || 'Recharge Platform';

  const segmentTables = buildSegmentTables(
    userSegmentRes.rows,
    purchaseMarginMinor,
    rechargeSegmentRes.rows && rechargeSegmentRes.rows[0],
  );

  const topOperators = operatorBreakdown.slice(0, 5).map((op) => ({
    name: op.opName,
    serviceType: op.serviceType,
    count: op.totalCount,
    volumeFormatted: formatRupeesFromMinor(op.totalValMinor, formatMinorUnits),
    sharePct: op.sharePct,
    successPct: op.successPct,
    color: op.color,
  }));

  const topBuyers = (topBuyersRes.rows || []).map((row) => ({
    name: row.display_name || row.username || 'Buyer',
    username: row.username || '',
    count: Number(row.txn_count || 0),
    volumeFormatted: formatRupeesFromMinor(row.vol_minor || 0, formatMinorUnits),
  }));

  const waStatus = getWhatsAppRuntimeStatus();

  return {
    istDateStr,
    periodInfo,
    websiteName,
    adminName: String(admin?.name || admin?.username || 'Admin').trim() || 'Admin',
    whatsappConnected: Boolean(waStatus && waStatus.isConnected),
    pending: {
      recharges: { count: Number(pRecharge.count || 0), amountMinor: BigInt(pRecharge.amount_minor || 0) },
      complaints: { count: Number(pComplaint.count || 0), amountMinor: BigInt(pComplaint.amount_minor || 0) },
      payments: { count: Number(pFund.count || 0), amountMinor: BigInt(pFund.amount_minor || 0) },
      kyc: { count: Number(pKyc.count || 0) },
    },
    today: {
      totalTxns,
      totalVolMinor,
      successTxns,
      successVolMinor,
      pendingTxns,
      pendingVolMinor,
      failedTxns,
      failedVolMinor,
      purchaseCostMinor,
      purchaseMarginMinor,
      activeBuyers,
      txnSuccessRate,
      marginPercent,
    },
    serviceMatrix,
    segmentTables,
    topOperators,
    topBuyers,
    operatorBreakdown,
    operatorTotals: {
      totalCount: grandOpTotalCount,
      totalValMinor: grandOpTotalValMinor,
      successCount: grandOpSuccessCount,
      successPct: grandSuccessPct,
      avgTicket: grandAvgTicket,
      marginMinor: grandOpMarginMinor,
      marginPct: grandMarginPct,
    },
    formatRupees: (v) => formatRupeesFromMinor(v, formatMinorUnits),
    formatCompactRupees,
  };
}

function serializeDashboardJson(data) {
  const fmt = data.formatRupees;
  return {
    istDateStr: data.istDateStr,
    period: data.periodInfo.period,
    periodLabel: data.periodInfo.label,
    pending: {
      recharges: { count: data.pending.recharges.count, amount: fmt(data.pending.recharges.amountMinor) },
      complaints: { count: data.pending.complaints.count, amount: fmt(data.pending.complaints.amountMinor) },
      payments: { count: data.pending.payments.count, amount: fmt(data.pending.payments.amountMinor) },
      kyc: { count: data.pending.kyc.count },
    },
    serviceRows: data.serviceMatrix.rows.map((row) => ({
      key: row.key,
      name: row.name,
      successCount: row.successCount,
      successRupees: data.formatCompactRupees(row.successMinor),
      pendingCount: row.pendingCount,
      pendingRupees: data.formatCompactRupees(row.pendingMinor),
      failedCount: row.failedCount,
      failedRupees: data.formatCompactRupees(row.failedMinor),
      totalCount: row.totalCount,
      totalRupees: data.formatCompactRupees(row.totalMinor),
    })),
    contributionSlices: data.serviceMatrix.contributionSlices.map((s) => ({
      key: s.key,
      name: s.name,
      totalCount: s.totalCount,
      totalFormatted: s.totalFormatted,
      sharePct: s.sharePct,
      colors: s.colors,
    })),
    balanceRows: data.segmentTables.balanceRows.map((r) => ({
      segment: r.segment,
      balance: fmt(r.balanceMinor),
    })),
    balanceTotals: {
      balance: fmt(data.segmentTables.balanceTotals.balanceMinor),
    },
    adminBalanceRow: {
      segment: data.segmentTables.adminBalanceRow.segment,
      balance: fmt(data.segmentTables.adminBalanceRow.balanceMinor),
      margin: fmt(data.segmentTables.adminBalanceRow.marginMinor),
      total: fmt(data.segmentTables.adminBalanceRow.totalMinor),
    },
    accountRows: data.segmentTables.accountRows,
    rechargeStatRows: data.segmentTables.rechargeStatRows.map((r) => ({
      label: r.label,
      amount: fmt(r.amountMinor),
      tone: r.tone,
      isTotal: Boolean(r.isTotal),
      isMargin: Boolean(r.isMargin),
    })),
    topOperators: data.topOperators,
    topBuyers: data.topBuyers,
  };
}

module.exports = {
  fetchAdminDashboardData,
  serializeDashboardJson,
  normalizePeriod,
  formatRupeesFromMinor,
  formatCompactRupees,
};
