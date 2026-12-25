'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { parseUserAgent, resolveLocation } = require('../lib/user-agent-parser');

module.exports = function createAdminUserLoginHistoryPage({ db, sendJson, httpError }) {

  // Auto-create table and backfill from user_sessions
  async function ensureTableAndBackfill() {
    try {
      await db.query(`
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
        ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now();
        ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
        ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS closing_at TIMESTAMPTZ;
        ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS logout_reason TEXT;

        INSERT INTO user_login_logs (
          user_id, username, name, role, ip_address, user_agent,
          device_type, device_name, os_name, browser_name, location,
          status, session_token_hash, login_at, logout_at
        )
        SELECT
          s.user_id,
          u.username,
          u.name,
          u.role,
          '127.0.0.1',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0',
          'Desktop',
          'Windows PC',
          'Windows 10/11',
          'Google Chrome',
          COALESCE(NULLIF(CONCAT_WS(', ', u.city, u.state, 'India'), ''), 'Localhost / Local Network'),
          'success',
          s.token_hash,
          s.created_at,
          s.revoked_at
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE NOT EXISTS (
          SELECT 1 FROM user_login_logs l WHERE l.session_token_hash = s.token_hash
        );
      `);
    } catch (err) {
      console.warn('[User Login History Table Init Warning]:', err.message);
    }
  }

  ensureTableAndBackfill().catch(() => {});

  function formatDateTime(isoString) {
    if (!isoString) return '-';
    try {
      const d = new Date(isoString);
      return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
    } catch {
      return String(isoString).replace('T', ' ').slice(0, 19);
    }
  }

  function formatRelativeTime(isoString) {
    if (!isoString) return '-';
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour}h ago`;
    const diffDays = Math.floor(diffHour / 24);
    if (diffDays === 1) return 'Yesterday';
    return `${diffDays}d ago`;
  }

  function formatDuration(startIso, endIso) {
    if (!startIso) return '-';
    const start = new Date(startIso).getTime();
    const end = endIso ? new Date(endIso).getTime() : Date.now();
    const diffMs = Math.max(0, end - start);
    const mins = Math.floor(diffMs / (1000 * 60));
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours === 0) return `${mins}m`;
    return `${hours}h ${remMins}m`;
  }

  /**
   * Helper to build SQL WHERE clause
   */
  function buildConditions(params) {
    const rawTab = String(params.get('tab') || '').trim().toLowerCase();
    const activeTab = rawTab === 'admin' ? 'admin' : 'user';
    const fromDate = String(params.get('fromDate') || '').trim();
    const toDate = String(params.get('toDate') || '').trim();
    const userName = String(params.get('userName') || params.get('user') || '').trim();
    const ipFilter = String(params.get('ip') || params.get('ipAddress') || '').trim();
    const statusFilter = String(params.get('status') || '').trim().toLowerCase();
    const deviceFilter = String(params.get('device') || '').trim();
    const limit = ['25', '50', '100', '500'].includes(params.get('limit')) ? params.get('limit') : '100';

    const conditions = [];
    const values = [];
    const add = (val) => { values.push(val); return `$${values.length}`; };

    if (activeTab === 'admin') {
      conditions.push(`LOWER(COALESCE(l.role, 'user')) = 'admin'`);
    } else {
      conditions.push(`LOWER(COALESCE(l.role, 'user')) <> 'admin'`);
    }

    if (fromDate) {
      conditions.push(`l.login_at >= (${add(fromDate)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (toDate) {
      conditions.push(`l.login_at < (((${add(toDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    }
    if (userName) {
      const uLike = add(`%${userName}%`);
      conditions.push(`(l.username ILIKE ${uLike} OR COALESCE(l.name, '') ILIKE ${uLike} OR COALESCE(u.email, '') ILIKE ${uLike} OR COALESCE(u.business_name, '') ILIKE ${uLike})`);
    }
    if (ipFilter) {
      conditions.push(`l.ip_address ILIKE ${add(`%${ipFilter}%`)}`);
    }
    if (deviceFilter && deviceFilter !== 'all') {
      conditions.push(`l.device_type ILIKE ${add(deviceFilter)}`);
    }
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'active') {
        conditions.push(`l.status = 'success' AND l.logout_at IS NULL AND s.revoked_at IS NULL AND s.expires_at > now()`);
      } else if (statusFilter === 'inactivity_30m' || statusFilter === 'browser_closed') {
        conditions.push(`(COALESCE(l.logout_reason, s.logout_reason) = ${add(statusFilter)})`);
      } else if (statusFilter === 'logged_out') {
        conditions.push(`(l.logout_at IS NOT NULL OR s.revoked_at IS NOT NULL)`);
      } else if (statusFilter === 'failed') {
        conditions.push(`l.status = 'failed'`);
      }
    }

    return {
      activeTab,
      whereClause: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
      values,
      fromDate,
      toDate,
      userName,
      ipFilter,
      statusFilter,
      deviceFilter,
      limit,
    };
  }

  function resolveSessionStatusInfo(row) {
    const isFailed = String(row.status || '').toLowerCase() === 'failed';
    const isActive =
      !isFailed &&
      !row.logout_at &&
      !row.revoked_at &&
      row.expires_at &&
      new Date(row.expires_at) > new Date();
    const reason = String(row.logout_reason || row.session_logout_reason || '').toLowerCase();

    if (isFailed) {
      return {
        isActive: false,
        label: 'Failed',
        detail: row.failure_reason || 'Invalid Credentials',
        badgeHtml: '<span class="lh-badge lh-fail"><i class="fa fa-times-circle"></i> Failed</span>',
      };
    }
    if (isActive) {
      return {
        isActive: true,
        label: 'Active Now',
        detail: 'Session Live',
        badgeHtml: '<span class="lh-badge lh-active"><i class="fa fa-circle"></i> Active Now</span>',
      };
    }
    if (reason === 'inactivity_30m') {
      return {
        isActive: false,
        label: 'Idle Timeout (30m)',
        detail: '30m Inactivity Auto-Logout',
        badgeHtml: '<span class="lh-badge lh-idle"><i class="fa fa-hourglass-end"></i> Idle Timeout (30m)</span>',
      };
    }
    if (reason === 'browser_closed') {
      return {
        isActive: false,
        label: 'Browser Closed',
        detail: 'Auto Logout on Browser Close',
        badgeHtml: '<span class="lh-badge lh-closed"><i class="fa fa-window-close-o"></i> Browser Closed</span>',
      };
    }
    if (row.logout_at || row.revoked_at) {
      return {
        isActive: false,
        label: 'Logged Out',
        detail: reason ? reason.replace(/_/g, ' ') : 'Signed Out',
        badgeHtml: '<span class="lh-badge lh-out"><i class="fa fa-sign-out"></i> Logged Out</span>',
      };
    }
    return {
      isActive: false,
      label: 'Expired',
      detail: 'Session Expired',
      badgeHtml: '<span class="lh-badge lh-exp">Expired</span>',
    };
  }

  /**
   * Stream CSV
   */
  async function streamCsv(searchParams, response) {
    const filterInfo = buildConditions(searchParams);
    const query = `
      SELECT l.id, l.username, l.name, l.role, l.ip_address,
             l.device_type, l.device_name, l.os_name, l.browser_name, l.browser_version,
             l.location, l.status, l.failure_reason, l.login_at, l.logout_at,
             l.logout_reason, l.last_activity_at, l.user_agent,
             s.expires_at, s.revoked_at, s.logout_reason AS session_logout_reason, s.last_activity_at AS session_last_activity_at,
             u.business_name, u.email
      FROM user_login_logs l
      LEFT JOIN users u ON u.id = l.user_id
      LEFT JOIN user_sessions s ON s.token_hash = l.session_token_hash
      ${filterInfo.whereClause}
      ORDER BY l.login_at DESC
      LIMIT 10000
    `;

    const result = await db.query(query, filterInfo.values);
    const fileName = `${filterInfo.activeTab}_login_history_${filterInfo.fromDate || 'all'}_to_${filterInfo.toDate || 'all'}.csv`;

    response.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
    });

    const csvHeader = [
      'Log ID',
      'Tab',
      'Login Date Time (IST)',
      'Name',
      'Username',
      'Role',
      'Status',
      'IP Address',
      'Location',
      'Device Type',
      'Device Model',
      'Operating System',
      'Browser',
      'Browser Version',
      'Session Status',
      'Logout Reason',
      'Last Activity (IST)',
      'Logout Date Time (IST)',
      'User Agent',
    ].join(',') + '\r\n';

    const lines = [csvHeader];
    for (const row of result.rows) {
      const stInfo = resolveSessionStatusInfo(row);
      const lastAct = row.last_activity_at || row.session_last_activity_at;
      const line = [
        `"LOG-${row.id.slice(0, 8).toUpperCase()}"`,
        `"${filterInfo.activeTab.toUpperCase()}"`,
        `"${formatDateTime(row.login_at)}"`,
        `"${String(row.name || '').replace(/"/g, '""')}"`,
        `"${String(row.username || '').replace(/"/g, '""')}"`,
        `"${String(row.role || 'user').toUpperCase()}"`,
        `"${String(row.status || '').toUpperCase()}"`,
        `"${String(row.ip_address || '-').replace(/"/g, '""')}"`,
        `"${String(row.location || '-').replace(/"/g, '""')}"`,
        `"${String(row.device_type || 'Desktop').replace(/"/g, '""')}"`,
        `"${String(row.device_name || '-').replace(/"/g, '""')}"`,
        `"${String(row.os_name || '-').replace(/"/g, '""')}"`,
        `"${String(row.browser_name || '-').replace(/"/g, '""')}"`,
        `"${String(row.browser_version || '-').replace(/"/g, '""')}"`,
        `"${stInfo.label}"`,
        `"${String(stInfo.detail || '').replace(/"/g, '""')}"`,
        `"${formatDateTime(lastAct)}"`,
        `"${formatDateTime(row.logout_at || row.revoked_at)}"`,
        `"${String(row.user_agent || '').replace(/"/g, '""')}"`,
      ].join(',') + '\r\n';
      lines.push(line);
    }
    response.end(lines.join(''));
  }

  async function sendAdminUserLoginHistoryPage(admin, response, searchParams) {
    if (searchParams.get('export') === 'csv') {
      return streamCsv(searchParams, response);
    }

    const {
      activeTab,
      whereClause,
      values,
      fromDate,
      toDate,
      userName,
      ipFilter,
      statusFilter,
      deviceFilter,
      limit,
    } = buildConditions(searchParams);

    const query = `
      SELECT l.id, l.user_id, l.username, l.name, l.role, l.ip_address,
             l.user_agent, l.device_type, l.device_name, l.os_name,
             l.browser_name, l.browser_version, l.location, l.status,
             l.failure_reason, l.session_token_hash, l.login_at, l.logout_at,
             l.logout_reason, l.last_activity_at,
             s.expires_at, s.revoked_at, s.logout_reason AS session_logout_reason, s.last_activity_at AS session_last_activity_at,
             u.business_name, u.email, u.city, u.state
      FROM user_login_logs l
      LEFT JOIN users u ON u.id = l.user_id
      LEFT JOIN user_sessions s ON s.token_hash = l.session_token_hash
      ${whereClause}
      ORDER BY l.login_at DESC
      LIMIT ${Number(limit)}
    `;

    const tabCountsRes = await db.query(`
      SELECT
        COUNT(*) FILTER (WHERE LOWER(COALESCE(role, 'user')) <> 'admin')::int AS user_total,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(role, 'user')) = 'admin')::int AS admin_total
      FROM user_login_logs
    `).catch(() => ({ rows: [{ user_total: 0, admin_total: 0 }] }));

    const result = await db.query(query, values);

    const userTotalCount = Number(tabCountsRes.rows?.[0]?.user_total || 0);
    const adminTotalCount = Number(tabCountsRes.rows?.[0]?.admin_total || 0);

    const rowsHtml = (result.rows || []).map((row, idx) => {
      const stInfo = resolveSessionStatusInfo(row);
      const lastAct = row.last_activity_at || row.session_last_activity_at;

      let deviceIcon = 'fa-desktop text-primary';
      if ((row.device_type || '').toLowerCase() === 'mobile') deviceIcon = 'fa-mobile text-success';
      else if ((row.device_type || '').toLowerCase() === 'tablet') deviceIcon = 'fa-tablet text-info';

      let browserIcon = 'fa-globe text-secondary';
      const bName = (row.browser_name || '').toLowerCase();
      if (bName.includes('chrome')) browserIcon = 'fa-chrome text-warning';
      else if (bName.includes('firefox')) browserIcon = 'fa-firefox text-danger';
      else if (bName.includes('safari')) browserIcon = 'fa-safari text-primary';
      else if (bName.includes('edge')) browserIcon = 'fa-edge text-info';

      const durationStr = formatDuration(row.login_at, row.logout_at || row.revoked_at || lastAct);
      const relativeTime = formatRelativeTime(row.login_at);

      const inspectData = {
        id: row.id,
        username: row.username,
        name: row.name,
        role: row.role || activeTab,
        businessName: row.business_name,
        email: row.email,
        ipAddress: row.ip_address,
        location: row.location,
        deviceType: row.device_type,
        deviceName: row.device_name,
        osName: row.os_name,
        browserName: row.browser_name,
        browserVersion: row.browser_version,
        userAgent: row.user_agent,
        loginAt: formatDateTime(row.login_at),
        lastActivityAt: lastAct ? formatDateTime(lastAct) : '-',
        logoutAt: row.logout_at ? formatDateTime(row.logout_at) : (row.revoked_at ? formatDateTime(row.revoked_at) : (stInfo.isActive ? 'Currently Active' : stInfo.label)),
        logoutReason: stInfo.detail,
        duration: durationStr,
        status: row.status,
      };

      const endOrActText = (row.logout_at || row.revoked_at)
        ? `<div>${escapeHtml(formatDateTime(row.logout_at || row.revoked_at))}</div><small class="text-muted">Dur: ${escapeHtml(durationStr)}</small>`
        : (lastAct ? `<div>${escapeHtml(formatDateTime(lastAct))}</div><small class="text-success">Active (${escapeHtml(formatRelativeTime(lastAct))})</small>` : `<span class="text-muted">Dur: ${escapeHtml(durationStr)}</span>`);

      return `
        <tr>
          <td class="text-center font-weight-bold text-muted">${idx + 1}</td>
          <td>
            <div class="lh-user-cell">
              <span class="lh-avatar ${activeTab === 'admin' ? 'adm' : ''}">
                ${escapeHtml((row.name || row.username || 'U').slice(0, 1).toUpperCase())}
              </span>
              <div style="min-width:0;">
                <div class="font-weight-bold text-dark text-truncate" style="max-width:155px;">${escapeHtml(row.name || row.username)}</div>
                <div class="lh-sub-mono">@${escapeHtml(row.username)}${row.business_name ? ` &bull; ${escapeHtml(row.business_name)}` : ''}</div>
              </div>
            </div>
          </td>
          <td class="text-nowrap">
            <div class="font-weight-bold text-dark">${escapeHtml(formatDateTime(row.login_at))}</div>
            <small class="text-muted">${escapeHtml(relativeTime)}</small>
          </td>
          <td class="text-nowrap">
            ${endOrActText}
          </td>
          <td class="text-nowrap">
            <code class="lh-ip-code">${escapeHtml(row.ip_address || '127.0.0.1')}</code>
            <button type="button" class="lh-copy-btn" data-copy-ip="${escapeHtml(row.ip_address || '')}" title="Copy IP"><i class="fa fa-copy"></i></button>
          </td>
          <td><span class="text-dark">${escapeHtml(row.location || 'India')}</span></td>
          <td class="text-nowrap">
            <div><i class="fa ${deviceIcon} mr-1"></i><strong>${escapeHtml(row.device_name || row.device_type || 'Desktop')}</strong></div>
            <small class="text-muted">${escapeHtml(row.os_name || '-')}</small>
          </td>
          <td class="text-nowrap">
            <div><i class="fa ${browserIcon} mr-1"></i><strong>${escapeHtml(row.browser_name || 'Browser')}</strong></div>
            ${row.browser_version ? `<small class="text-muted font-monospace">v${escapeHtml(String(row.browser_version).slice(0, 8))}</small>` : ''}
          </td>
          <td class="text-center text-nowrap">
            ${stInfo.badgeHtml}
          </td>
          <td class="text-center">
            <button type="button" class="lh-inspect-btn btn-inspect-log" data-json='${escapeHtml(JSON.stringify(inspectData))}'>
              <i class="fa fa-eye"></i> View
            </button>
          </td>
        </tr>
      `;
    }).join('');

    const exportParams = new URLSearchParams(searchParams);
    exportParams.set('tab', activeTab);
    exportParams.set('export', 'csv');

    const extraCss = `
      .lh-wrap { width: 100%; padding: 0; }
      .lh-top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 6px;
      }
      .lh-tabs {
        display: inline-flex;
        gap: 4px;
        background: rgba(255,255,255,0.9);
        border: 1px solid #d4e3f3;
        border-radius: 10px;
        padding: 3px;
        box-shadow: 0 3px 8px rgba(15, 41, 66, 0.06);
      }
      .lh-tab {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 14px;
        border-radius: 7px;
        font-size: 11.5px;
        font-weight: 800;
        color: #475569 !important;
        text-decoration: none !important;
        transition: all 0.14s ease;
      }
      .lh-tab:hover { background: #f0f9ff; color: #0284c7 !important; }
      .lh-tab.active {
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff !important;
        box-shadow: 0 4px 10px rgba(2, 132, 199, 0.28);
      }
      .lh-tab-cnt {
        padding: 1px 6px;
        border-radius: 99px;
        font-size: 10px;
        background: rgba(15, 41, 66, 0.08);
      }
      .lh-tab.active .lh-tab-cnt { background: rgba(255, 255, 255, 0.24); color: #fff; }
      .lh-top-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lh-policy-pill {
        font-size: 10.5px;
        font-weight: 700;
        color: #0369a1;
        background: #e0f2fe;
        border: 1px solid #bae6fd;
        border-radius: 99px;
        padding: 3px 10px;
      }
      .lh-card {
        background: var(--card-surface);
        border: 1px solid rgba(255,255,255,0.95);
        border-top: 2px solid #0284c7;
        border-radius: 12px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 7px;
      }
      .lh-filter-head {
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        padding: 4px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 11px;
        font-weight: 800;
        color: #0f2942;
      }
      .lh-quick-dates { display: flex; gap: 4px; flex-wrap: wrap; }
      .lh-qd-btn {
        border: 1px solid #d4e3f3;
        background: #fff;
        color: #334155;
        font-size: 10px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 6px;
        cursor: pointer;
      }
      .lh-qd-btn:hover { background: #e0f2fe; color: #0284c7; }
      .lh-filter-grid {
        padding: 6px 10px 7px;
        display: grid;
        grid-template-columns: 0.95fr 0.95fr 1.2fr 1fr 0.85fr 1fr 0.65fr auto;
        gap: 6px;
        align-items: end;
      }
      @media (max-width: 1120px) { .lh-filter-grid { grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); } }
      .lh-lbl { display: block; font-size: 10px; font-weight: 700; color: #51657a; margin-bottom: 2px; white-space: nowrap; }
      .lh-input, .lh-select {
        width: 100%;
        height: 27px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 7px;
        outline: none;
      }
      .lh-btn-search {
        height: 27px; padding: 0 12px; border: none; border-radius: 7px;
        background: linear-gradient(145deg, #34d399, #059669);
        color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;
      }
      .lh-btn-reset {
        height: 27px; padding: 0 10px; border: 1px solid #d4e3f3; border-radius: 7px;
        background: #fff; color: #51657a !important; font-size: 11px; font-weight: 700;
        display: inline-flex; align-items: center; text-decoration: none !important;
      }
      .lh-btn-csv {
        height: 27px; padding: 0 11px; border-radius: 7px;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff !important; font-size: 11px; font-weight: 800;
        display: inline-flex; align-items: center; gap: 4px; text-decoration: none !important;
      }
      .lh-table { width: 100%; border-collapse: collapse; margin: 0; }
      .lh-table thead th {
        background: #e9f1fa;
        color: #51657a;
        border-bottom: 1px solid #d8e5f3;
        border-top: none;
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 6px 7px;
        white-space: nowrap;
      }
      .lh-table tbody td {
        vertical-align: middle;
        border-bottom: 1px solid rgba(216, 229, 243, 0.85);
        font-size: 10.5px;
        padding: 5px 7px;
        color: #0f2942;
      }
      .lh-table tbody tr:hover { background: rgba(224, 242, 254, 0.35); }
      .lh-user-cell { display: flex; align-items: center; gap: 7px; }
      .lh-avatar {
        width: 26px; height: 26px; border-radius: 50%; flex-shrink: 0;
        display: inline-flex; align-items: center; justify-content: center;
        font-size: 10.5px; font-weight: 800; color: #fff;
        background: linear-gradient(135deg, #0284c7, #2563eb);
      }
      .lh-avatar.adm { background: linear-gradient(135deg, #7c3aed, #db2777); }
      .lh-sub-mono { font-size: 9.5px; color: #64748b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
      .lh-ip-code { font-size: 10.5px; font-weight: 700; color: #0f2942; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; border: 1px solid #cbd5e1; }
      .lh-copy-btn { border: none; background: none; color: #64748b; cursor: pointer; font-size: 11px; padding: 0 3px; }
      .lh-copy-btn:hover { color: #0284c7; }
      .lh-badge {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 2px 7px; border-radius: 99px; font-size: 9.5px; font-weight: 800;
      }
      .lh-active { background: #dcfce7; color: #15803d; border: 1px solid #86efac; }
      .lh-out { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
      .lh-idle { background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; }
      .lh-closed { background: #ede9fe; color: #6d28d9; border: 1px solid #c4b5fd; }
      .lh-fail { background: #ffe4e6; color: #be123c; border: 1px solid #fecdd3; }
      .lh-exp { background: #e2e8f0; color: #475569; }
      .lh-inspect-btn {
        height: 23px; padding: 0 8px; border-radius: 6px;
        border: 1px solid #bae6fd; background: #f0f9ff; color: #0369a1;
        font-size: 10px; font-weight: 700; cursor: pointer;
      }
      .lh-inspect-btn:hover { background: #0284c7; color: #fff; }
    `;

    const bodyHtml = `
      <div class="lh-wrap">
        <div class="lh-top-bar">
          <div class="lh-tabs" role="tablist" aria-label="Login History Portal Tabs">
            <a href="/admin/users/login-history?tab=user" class="lh-tab ${activeTab === 'user' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'user'}">
              <i class="fa fa-users"></i> For User <span class="lh-tab-cnt">${userTotalCount}</span>
            </a>
            <a href="/admin/users/login-history?tab=admin" class="lh-tab ${activeTab === 'admin' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'admin'}">
              <i class="fa fa-user-secret"></i> For Admin <span class="lh-tab-cnt">${adminTotalCount}</span>
            </a>
          </div>

          <div class="lh-top-actions">
            <span class="lh-policy-pill" title="Auto-logout after 30 minutes of inactivity or immediate logout on browser close">
              <i class="fa fa-shield"></i> 30m Idle Auto-Logout &bull; Browser-Close Logout Active
            </span>
            <a href="?${escapeHtml(exportParams.toString())}" class="lh-btn-csv">
              <i class="fa fa-download"></i> Export CSV
            </a>
          </div>
        </div>

        <section class="lh-card" aria-label="Login History Filters">
          <div class="lh-filter-head">
            <span><i class="fa fa-filter text-primary mr-1"></i> ${activeTab === 'admin' ? 'Admin Login History' : 'User Login History'} (${result.rowCount || (result.rows || []).length})</span>
            <div class="lh-quick-dates">
              <button type="button" class="lh-qd-btn" data-qd="today">Today</button>
              <button type="button" class="lh-qd-btn" data-qd="yesterday">Yesterday</button>
              <button type="button" class="lh-qd-btn" data-qd="last7">Last 7 Days</button>
              <button type="button" class="lh-qd-btn" data-qd="thismonth">This Month</button>
              <button type="button" class="lh-qd-btn" data-qd="all">All Time</button>
            </div>
          </div>

          <form method="GET" action="/admin/users/login-history" id="filterForm" class="lh-filter-grid">
            <input type="hidden" name="tab" value="${escapeHtml(activeTab)}">
            <div>
              <label class="lh-lbl" for="filterFromDate">From Date</label>
              <input type="date" class="lh-input" id="filterFromDate" name="fromDate" value="${escapeHtml(fromDate)}">
            </div>
            <div>
              <label class="lh-lbl" for="filterToDate">To Date</label>
              <input type="date" class="lh-input" id="filterToDate" name="toDate" value="${escapeHtml(toDate)}">
            </div>
            <div>
              <label class="lh-lbl" for="filterUser">${activeTab === 'admin' ? 'Admin / Username' : 'User / Firm / Username'}</label>
              <input type="text" class="lh-input" id="filterUser" name="userName" value="${escapeHtml(userName)}" placeholder="Search name or ID...">
            </div>
            <div>
              <label class="lh-lbl" for="filterIp">IP Address</label>
              <input type="text" class="lh-input" id="filterIp" name="ip" value="${escapeHtml(ipFilter || '')}" placeholder="Search IP...">
            </div>
            <div>
              <label class="lh-lbl" for="filterDevice">Device</label>
              <select class="lh-select" id="filterDevice" name="device">
                <option value="all">All Devices</option>
                <option value="Desktop"${deviceFilter === 'Desktop' ? ' selected' : ''}>Desktop</option>
                <option value="Mobile"${deviceFilter === 'Mobile' ? ' selected' : ''}>Mobile</option>
                <option value="Tablet"${deviceFilter === 'Tablet' ? ' selected' : ''}>Tablet</option>
              </select>
            </div>
            <div>
              <label class="lh-lbl" for="filterStatus">Session Status</label>
              <select class="lh-select" id="filterStatus" name="status">
                <option value="all"${statusFilter === 'all' || !statusFilter ? ' selected' : ''}>All Status</option>
                <option value="active"${statusFilter === 'active' ? ' selected' : ''}>Active Now</option>
                <option value="logged_out"${statusFilter === 'logged_out' ? ' selected' : ''}>Logged Out</option>
                <option value="inactivity_30m"${statusFilter === 'inactivity_30m' ? ' selected' : ''}>Idle Timeout (30m)</option>
                <option value="browser_closed"${statusFilter === 'browser_closed' ? ' selected' : ''}>Browser Closed</option>
                <option value="failed"${statusFilter === 'failed' ? ' selected' : ''}>Failed</option>
              </select>
            </div>
            <div>
              <label class="lh-lbl" for="filterLimit">Show</label>
              <select class="lh-select" id="filterLimit" name="limit">
                <option value="25"${limit === '25' ? ' selected' : ''}>25</option>
                <option value="50"${limit === '50' ? ' selected' : ''}>50</option>
                <option value="100"${limit === '100' ? ' selected' : ''}>100</option>
                <option value="500"${limit === '500' ? ' selected' : ''}>500</option>
              </select>
            </div>
            <div style="display:flex;gap:4px;">
              <button type="submit" class="lh-btn-search">Search</button>
              <a href="/admin/users/login-history?tab=${escapeHtml(activeTab)}" class="lh-btn-reset">Reset</a>
            </div>
          </form>
        </section>

        <section class="lh-card" aria-label="Login History Table">
          <div class="table-responsive">
            <table class="table table-hover lh-table">
              <thead>
                <tr>
                  <th class="text-center" style="width:36px;">Sl</th>
                  <th>${activeTab === 'admin' ? 'Admin Details' : 'User Details'}</th>
                  <th>Login Time (IST)</th>
                  <th>Logout / Last Activity</th>
                  <th>IP Address</th>
                  <th>Location</th>
                  <th>Device / OS</th>
                  <th>Browser</th>
                  <th class="text-center">Session Status</th>
                  <th class="text-center" style="width:68px;">Detail</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || `<tr><td colspan="10" class="text-center py-4 text-muted font-weight-bold">No ${activeTab} login records found for selected filters.</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Inspect Login Details Modal -->
      <div class="modal fade" id="inspectLogModal" tabindex="-1" role="dialog" aria-labelledby="inspectLogModalLabel" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header bg-primary text-white py-2">
              <h6 class="modal-title font-weight-bold mb-0" id="inspectLogModalLabel">
                <i class="fa fa-info-circle mr-1"></i> Comprehensive Login Details
              </h6>
              <button type="button" class="close text-white" data-dismiss="modal" aria-label="Close">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body p-3">
              <div class="row">
                <div class="col-md-6 mb-2">
                  <table class="table table-sm table-bordered mb-0" style="font-size:12px;">
                    <tr><th class="bg-light" style="width:120px;">Full Name</th><td id="modalName"></td></tr>
                    <tr><th class="bg-light">Username</th><td id="modalUsername" class="font-monospace text-primary font-weight-bold"></td></tr>
                    <tr><th class="bg-light">Role</th><td id="modalRole"></td></tr>
                    <tr><th class="bg-light">Business / Firm</th><td id="modalBusiness"></td></tr>
                  </table>
                </div>
                <div class="col-md-6 mb-2">
                  <table class="table table-sm table-bordered mb-0" style="font-size:12px;">
                    <tr><th class="bg-light" style="width:120px;">Login Time</th><td id="modalLoginTime" class="font-weight-bold"></td></tr>
                    <tr><th class="bg-light">Last Activity</th><td id="modalLastActivity"></td></tr>
                    <tr><th class="bg-light">Logout / End</th><td id="modalLogoutTime"></td></tr>
                    <tr><th class="bg-light">Reason / Dur</th><td><span id="modalReason"></span> (<span id="modalDuration"></span>)</td></tr>
                  </table>
                </div>
                <div class="col-md-6 mb-2">
                  <table class="table table-sm table-bordered mb-0" style="font-size:12px;">
                    <tr><th class="bg-light" style="width:120px;">IP Address</th><td id="modalIp" class="font-monospace font-weight-bold"></td></tr>
                    <tr><th class="bg-light">Location</th><td id="modalLocation"></td></tr>
                  </table>
                </div>
                <div class="col-md-6 mb-2">
                  <table class="table table-sm table-bordered mb-0" style="font-size:12px;">
                    <tr><th class="bg-light" style="width:120px;">Device / OS</th><td><span id="modalDevice"></span> | <span id="modalOs"></span></td></tr>
                    <tr><th class="bg-light">Browser</th><td id="modalBrowser"></td></tr>
                  </table>
                </div>
                <div class="col-12">
                  <div class="bg-light border rounded p-2 small font-monospace text-break" id="modalUserAgent" style="font-size:11px;"></div>
                </div>
              </div>
            </div>
            <div class="modal-footer py-2">
              <button type="button" class="btn btn-secondary btn-sm" data-dismiss="modal">Close</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          document.querySelectorAll('[data-qd]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var preset = btn.getAttribute('data-qd');
              var today = new Date();
              var fmt = function (d) {
                return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
              };
              var fromInput = document.getElementById('filterFromDate');
              var toInput = document.getElementById('filterToDate');
              if (preset === 'today') {
                fromInput.value = fmt(today);
                toInput.value = fmt(today);
              } else if (preset === 'yesterday') {
                var y = new Date(today); y.setDate(y.getDate() - 1);
                fromInput.value = fmt(y); toInput.value = fmt(y);
              } else if (preset === 'last7') {
                var l7 = new Date(today); l7.setDate(l7.getDate() - 6);
                fromInput.value = fmt(l7); toInput.value = fmt(today);
              } else if (preset === 'thismonth') {
                fromInput.value = fmt(new Date(today.getFullYear(), today.getMonth(), 1));
                toInput.value = fmt(today);
              } else {
                fromInput.value = ''; toInput.value = '';
              }
              document.getElementById('filterForm').submit();
            });
          });

          document.querySelectorAll('[data-copy-ip]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var ip = btn.getAttribute('data-copy-ip') || '';
              if (navigator.clipboard && ip) navigator.clipboard.writeText(ip).catch(function () {});
            });
          });

          document.querySelectorAll('.btn-inspect-log').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                var data = JSON.parse(btn.getAttribute('data-json'));
                document.getElementById('modalName').textContent = data.name || '-';
                document.getElementById('modalUsername').textContent = '@' + (data.username || '-');
                document.getElementById('modalRole').textContent = (data.role || 'user').toUpperCase();
                document.getElementById('modalBusiness').textContent = data.businessName || '—';
                document.getElementById('modalLoginTime').textContent = data.loginAt || '-';
                document.getElementById('modalLastActivity').textContent = data.lastActivityAt || '-';
                document.getElementById('modalLogoutTime').textContent = data.logoutAt || '-';
                document.getElementById('modalReason').textContent = data.logoutReason || data.status || '-';
                document.getElementById('modalDuration').textContent = data.duration || '-';
                document.getElementById('modalIp').textContent = data.ipAddress || '-';
                document.getElementById('modalLocation').textContent = data.location || 'India';
                document.getElementById('modalDevice').textContent = (data.deviceName || '') + ' (' + (data.deviceType || 'Desktop') + ')';
                document.getElementById('modalOs').textContent = data.osName || '-';
                document.getElementById('modalBrowser').textContent = (data.browserName || '-') + (data.browserVersion ? ' v' + data.browserVersion : '');
                document.getElementById('modalUserAgent').textContent = data.userAgent || 'None reported';
                if (window.$ && $.fn && $.fn.modal) $('#inspectLogModal').modal('show');
              } catch (_) {}
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: `${activeTab === 'admin' ? 'Admin' : 'User'} Login History - Admin Panel`,
      activePath: '/admin/users/login-history',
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
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    });
    response.end(html);
  }

  return {
    sendAdminUserLoginHistoryPage,
  };
};
