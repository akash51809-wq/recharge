'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { maskApiToken } = require('../lib/api-token-utils');

module.exports = function createAdminUserListPage({ db, formatMinorUnits, decryptMobile, normalizeIndianMobile, lookupMobile }) {
  async function sendAdminUserListPage(admin, response, searchParams, opts = {}) {
    const deletedOnly = Boolean(opts && opts.deletedOnly);
    const basePath = deletedOnly ? '/admin/users/deleted' : '/admin/users/list';
    // Keep the list usable during a rolling local restart when the app code is newer than its database.
    await db.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type TEXT DEFAULT 'API';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'P2P';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS pincode TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS state TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS parent_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS api_token_preview TEXT;
      CREATE INDEX IF NOT EXISTS users_parent_user_idx ON users (parent_user_id) WHERE parent_user_id IS NOT NULL;
      ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS impersonated_by UUID REFERENCES users(id) ON DELETE SET NULL;
    `);
    const filters = {
      search: String(searchParams.get('search') || '').trim().slice(0, 100),
      userType: String(searchParams.get('userType') || '').trim().toUpperCase(),
      status: String(searchParams.get('status') || '').trim(),
      from: String(searchParams.get('from') || '').trim(),
      to: String(searchParams.get('to') || '').trim(),
      limit: ['10', '25', '50', '100', '500'].includes(searchParams.get('limit')) ? searchParams.get('limit') : '10',
      page: /^\d+$/.test(searchParams.get('page') || '') ? Math.max(1, Number(searchParams.get('page'))) : 1,
    };
    if (!['API', 'USER', 'RETAILER', 'DISTRIBUTOR', 'MASTER DISTRIBUTOR'].includes(filters.userType)) filters.userType = '';
    if (filters.status && !['active', 'blocked', 'pending'].includes(filters.status)) filters.status = '';
    const validDate = (value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && (parsed.getUTCMonth() + 1) === month && parsed.getUTCDate() === day;
    };
    if ((filters.from && !validDate(filters.from)) || (filters.to && !validDate(filters.to))) throw Object.assign(new Error('Invalid date filter.'), { statusCode: 400 });
    if (filters.from && filters.to && filters.from > filters.to) throw Object.assign(new Error('From Date cannot be later than To Date.'), { statusCode: 400 });

    const where = ["u.role = 'user'", deletedOnly ? 'u.deleted_at IS NOT NULL' : 'u.deleted_at IS NULL'];
    const values = [];
    const add = (value) => { values.push(value); return `$${values.length}`; };
    if (filters.userType) where.push(`upper(COALESCE(u.user_type, 'API')) = ${add(filters.userType)}`);
    if (filters.status) where.push(`u.status = ${add(filters.status)}`);
    if (filters.from) where.push(`u.created_at >= (${add(filters.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
    if (filters.to) where.push(`u.created_at < (((${add(filters.to)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')`);
    if (filters.search) {
      let mobileHash = null;
      try { mobileHash = lookupMobile(normalizeIndianMobile(filters.search)); } catch { /* Search other user fields below. */ }
      if (mobileHash) {
        const searchValue = add(`%${filters.search}%`);
        const mobileValue = add(mobileHash);
        where.push(`(u.username ILIKE ${searchValue} OR u.name ILIKE ${searchValue} OR COALESCE(u.business_name,'') ILIKE ${searchValue} OR COALESCE(u.email,'') ILIKE ${searchValue} OR u.phone_lookup_hash = ${mobileValue} OR EXISTS (SELECT 1 FROM users p WHERE p.id=u.parent_user_id AND (p.username ILIKE ${searchValue} OR p.name ILIKE ${searchValue})))`);
      } else {
        const searchValue = add(`%${filters.search}%`);
        where.push(`(u.username ILIKE ${searchValue} OR u.name ILIKE ${searchValue} OR COALESCE(u.business_name,'') ILIKE ${searchValue} OR COALESCE(u.email,'') ILIKE ${searchValue} OR EXISTS (SELECT 1 FROM users p WHERE p.id=u.parent_user_id AND (p.username ILIKE ${searchValue} OR p.name ILIKE ${searchValue})))`);
      }
    }

    const isCsvDownload = searchParams.get('download') === 'csv';
    const countResult = await db.query(`SELECT count(*)::int AS total FROM users u WHERE ${where.join(' AND ')}`, values);
    const total = Number(countResult.rows[0]?.total || 0);
    const pageSize = isCsvDownload ? 2000 : Number(filters.limit);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    filters.page = isCsvDownload ? 1 : Math.min(filters.page, pageCount);
    values.push(pageSize, (filters.page - 1) * pageSize);

    const result = await db.query(
      `SELECT u.id, u.username, u.name, COALESCE(u.business_name, '') AS business_name,
              COALESCE(u.user_type, 'API') AS user_type, COALESCE(u.account_type, 'P2P') AS account_type,
              u.email, u.phone_ciphertext, u.status, u.created_at, u.deleted_at, u.address, u.pincode, u.state, u.city,
              u.callback_url, u.api_token, COALESCE(u.api_token_preview, '') AS api_token_preview,
              p.id AS parent_id, p.username AS parent_username, p.name AS parent_name,
              COALESCE(w.balance_minor, 0) AS balance_minor
       FROM users u LEFT JOIN wallets w ON w.user_id=u.id AND w.currency='INR'
       LEFT JOIN users p ON p.id=u.parent_user_id AND p.deleted_at IS NULL
       WHERE ${where.join(' AND ')} ORDER BY ${deletedOnly ? 'u.deleted_at DESC NULLS LAST, u.created_at DESC' : 'u.created_at DESC'} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );

    if (isCsvDownload) {
      const sanitize = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['Sr', 'User ID', 'Usertype', 'Firm / Name', 'Parent', 'Mobile', 'Email', 'Address', 'Wallet Balance', 'Status', 'Joined', ...(deletedOnly ? ['Deleted At'] : [])].join(',') + '\r\n';
      const csvRows = result.rows.map((user, idx) => {
        let mobile = '';
        try { mobile = decryptMobile(user.phone_ciphertext) || ''; } catch { mobile = ''; }
        const fullAddress = [user.address, user.city, user.state && user.pincode ? `${user.state} - ${user.pincode}` : (user.state || user.pincode)].filter(Boolean).join(', ');
        const joined = new Date(user.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
        const deletedStr = user.deleted_at ? new Date(user.deleted_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
        return [
          sanitize(idx + 1),
          sanitize(user.username),
          sanitize(user.user_type || 'API'),
          sanitize(user.business_name || user.name),
          sanitize(user.parent_name ? `${user.parent_name} (${user.parent_username})` : '-'),
          sanitize(mobile),
          sanitize(user.email || ''),
          sanitize(fullAddress),
          sanitize(formatMinorUnits(user.balance_minor)),
          sanitize(deletedOnly ? 'Deleted' : (user.status === 'blocked' ? 'Inactive' : user.status)),
          sanitize(joined),
          ...(deletedOnly ? [sanitize(deletedStr)] : []),
        ].join(',');
      }).join('\r\n');
      response.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${deletedOnly ? 'deleted-users-list.csv' : 'users-list.csv'}"`,
        'cache-control': 'no-store',
      });
      response.end(header + csvRows);
      return;
    }

    const formatCompactDate = (dt) => {
      try {
        const d = new Date(dt);
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }).formatToParts(d).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
        return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute} ${String(parts.dayPeriod || '').toUpperCase()}`;
      } catch {
        return '-';
      }
    };

    const rows = result.rows.map((user, index) => {
      let mobile = '—';
      try { mobile = decryptMobile(user.phone_ciphertext) || '—'; } catch { mobile = 'Unavailable'; }
      const balance = formatMinorUnits(user.balance_minor);
      const created = formatCompactDate(user.created_at);
      const deletedAt = user.deleted_at ? formatCompactDate(user.deleted_at) : '-';
      const firmTitle = user.business_name || user.name || user.username;
      const personSub = user.business_name && user.name && user.business_name !== user.name ? user.name : user.username;
      const rawUserType = String(user.user_type || 'API').trim();
      const normalizedType = rawUserType.toUpperCase();
      const accountType = String(user.account_type || 'P2P').trim().toUpperCase();
      const typeLabel = normalizedType === 'USER' ? 'USER (Signup)' : `${rawUserType} - (${accountType})`;
      const pkgLabel = normalizedType === 'USER' ? 'Consumer USER' : `Package - ${firmTitle} (${rawUserType})`;
      const initials = String(firmTitle || 'U').trim().slice(0, 2).toUpperCase();
      const parentName = user.parent_name ? `${user.parent_name} (${user.parent_username})` : '';
      const fullAddress = [user.address, user.city, user.state && user.pincode ? `${user.state} - ${user.pincode}` : (user.state || user.pincode)].filter(Boolean).join(', ');
      const details = {
        id: user.id,
        userId: user.username,
        name: user.name,
        businessName: user.business_name || '',
        email: user.email || '',
        mobile,
        address: user.address || '',
        pincode: user.pincode || '',
        state: user.state || '',
        city: user.city || '',
        parentUser: user.parent_username || '',
        parentName,
        status: deletedOnly ? 'deleted' : user.status,
        joined: created,
        deletedAt,
        balance,
        callbackUrl: user.callback_url || '',
        apiTokenPreview: user.api_token_preview || (user.api_token ? maskApiToken(user.api_token) : ''),
      };
      const encoded = escapeHtml(JSON.stringify(details));
      const srNum = (filters.page - 1) * pageSize + index + 1;
      const statusColHtml = deletedOnly
        ? `<span class="ul-del-pill">Deleted</span>
           <div class="ul-joined" style="color:#be123c;" title="Deleted Timestamp"><i class="fa fa-trash-o"></i> ${escapeHtml(deletedAt)}</div>
           <div class="ul-joined"><i class="fa fa-clock-o"></i> ${escapeHtml(created)}</div>`
        : `<select class="status-select" data-status-user="${user.id}" aria-label="Status for ${escapeHtml(user.username)}">
            <option value="active"${user.status === 'active' ? ' selected' : ''}>Active</option>
            <option value="blocked"${user.status === 'blocked' ? ' selected' : ''}>Inactive</option>
            <option value="pending"${user.status === 'pending' ? ' selected' : ''}>Pending</option>
          </select>
          <div class="ul-joined"><i class="fa fa-clock-o"></i> ${escapeHtml(created)}</div>`;
      const actionColHtml = deletedOnly
        ? `<div class="user-actions" style="grid-template-columns:repeat(2,24px);">
            <button class="user-action configure" type="button" title="View Archived Details" data-view-deleted="${encoded}"><i class="fa fa-eye"></i></button>
            <button class="user-action ul-ft" type="button" title="Restore User Account" data-restore="${user.id}" data-user="${escapeHtml(user.username)}"><i class="fa fa-undo"></i></button>
          </div>`
        : `<div class="user-actions">
            <button class="user-action edit" type="button" title="Edit User" data-edit="${encoded}"><i class="fa fa-pencil"></i></button>
            <button class="user-action password" type="button" title="Change Password" data-password="${user.id}" data-user="${escapeHtml(user.username)}"><i class="fa fa-lock"></i></button>
            <button class="user-action configure" type="button" title="Configure" data-configure="${encoded}"><i class="fa fa-cogs"></i></button>
            <a class="user-action switch-user" href="/admin/users/${user.id}/switch" target="_blank" rel="noopener noreferrer" title="Switch to User" data-switch-user="${user.id}" data-user="${escapeHtml(user.username)}"><i class="fa fa-sign-in"></i></a>
            <a class="user-action ul-ft" href="/admin/payment/wallet-update?userId=${encodeURIComponent(user.username)}" title="Fund Transfer / Wallet Update">FT</a>
            <a class="user-action ul-margin" href="/admin/users/${user.id}/margin" title="Set Operator Margin"><i class="fa fa-percent"></i></a>
            <button class="user-action delete" type="button" title="Delete User" data-delete="${user.id}" data-user="${escapeHtml(user.username)}"><i class="fa fa-trash"></i></button>
          </div>`;
      return `<tr>
        <td class="ul-id-col">${srNum}</td>
        <td>
          <div class="ul-user-cell">
            <span class="ul-avatar">${escapeHtml(initials)}</span>
            <div class="ul-user-meta">
              <div class="ul-firm text-truncate" title="${escapeHtml(firmTitle)}">${escapeHtml(firmTitle)}</div>
              <div class="ul-person text-truncate">${escapeHtml(personSub)}</div>
              <div class="ul-type-tag">${escapeHtml(typeLabel)} &bull; ${escapeHtml(user.username)}</div>
            </div>
          </div>
        </td>
        <td>
          <div class="ul-parent-main">${user.parent_name ? `${escapeHtml(user.parent_name)} (${escapeHtml(user.parent_username)})` : '-'}</div>
          <div class="ul-pkg-line">${escapeHtml(pkgLabel)}</div>
        </td>
        <td>
          <div class="ul-mob">${escapeHtml(mobile)}</div>
          <div class="ul-email text-truncate" title="${escapeHtml(user.email || '')}">${escapeHtml(user.email || 'No email')}</div>
        </td>
        <td class="ul-addr-cell" title="${escapeHtml(fullAddress || '')}">${fullAddress ? escapeHtml(fullAddress) : '<span class="text-muted">Not provided</span>'}</td>
        <td class="ul-bal-cell">
          <div class="ul-bal-main">Main : <span class="balance-chip" data-balance-user="${user.id}" title="Archived wallet balance">₹${balance}</span></div>
          <span class="ul-child-badge">Child : 0.00</span>
        </td>
        <td class="ul-status-cell">
          ${statusColHtml}
        </td>
        <td>
          ${actionColHtml}
        </td>
      </tr>`;
    }).join('');

    const buildQueryUrl = (overrides = {}) => {
      const params = new URLSearchParams();
      for (const key of ['search', 'userType', 'status', 'from', 'to', 'limit']) {
        const val = overrides[key] !== undefined ? overrides[key] : filters[key];
        if (val) params.set(key, val);
      }
      if (overrides.page !== undefined) params.set('page', String(overrides.page));
      if (overrides.download) params.set('download', overrides.download);
      return `${basePath}?${params.toString()}`;
    };

    const start = total ? (filters.page - 1) * pageSize + 1 : 0;
    const end = Math.min(filters.page * pageSize, total);
    const pagination = `
      <div class="user-pagination">
        <span>Showing ${start}&ndash;${end} of ${total} ${deletedOnly ? 'deleted' : 'registered'} users</span>
        <div class="ul-page-btns">
          <a class="ul-pg-btn ${filters.page <= 1 ? 'disabled' : ''}" href="${buildQueryUrl({ page: Math.max(1, filters.page - 1) })}">Previous</a>
          <span class="page-count">Page ${filters.page} of ${pageCount}</span>
          <a class="ul-pg-btn ${filters.page >= pageCount ? 'disabled' : ''}" href="${buildQueryUrl({ page: Math.min(pageCount, filters.page + 1) })}">Next</a>
        </div>
      </div>`;

    const sel = (name, value) => filters[name] === value ? ' selected' : '';
    const extraCss = `
      .user-page{padding:4px 8px 12px}
      .ul-card-3d {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 14px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 8px;
      }
      .ul-filter-body { padding: 7px 11px 8px; }
      .user-filters {
        display: grid;
        grid-template-columns: 1.55fr 1fr 0.85fr 0.85fr 0.95fr auto;
        gap: 7px;
        align-items: end;
      }
      @media (max-width: 1100px) {
        .user-filters { grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); }
      }
      .user-filters label {
        font-weight: 700;
        color: #51657a;
        font-size: 10.5px;
        margin-bottom: 2px;
        display: block;
        white-space: nowrap;
      }
      .ul-input, .ul-select {
        width: 100%;
        height: 27px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        padding: 2px 8px;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 8px;
        box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.06);
        outline: none;
      }
      .ul-input:focus, .ul-select:focus {
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.18);
      }
      .filter-buttons { display: flex; gap: 6px; align-items: center; }
      .ul-btn-search {
        height: 27px;
        padding: 0 13px;
        border: 1px solid rgba(5, 150, 105, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #34d399 0%, #059669 100%);
        color: #fff;
        font-size: 11.5px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 5px 12px -3px rgba(5, 150, 105, 0.36), inset 0 1px 1px rgba(255,255,255,0.5);
      }
      .ul-btn-search:hover { transform: translateY(-1px); color: #fff; }
      .ul-btn-download {
        height: 27px;
        padding: 0 13px;
        border: 1px solid rgba(2, 132, 199, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #38bdf8 0%, #0284c7 100%);
        color: #fff !important;
        font-size: 11.5px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        text-decoration: none !important;
        box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.36), inset 0 1px 1px rgba(255,255,255,0.5);
      }
      .ul-btn-download:hover { transform: translateY(-1px); color: #fff !important; }
      .ul-table-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 11px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        flex-wrap: wrap;
      }
      .ul-show-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11.5px;
        font-weight: 700;
        color: #0f2942;
      }
      .ul-count-pill {
        background: #e0f2fe;
        color: #0369a1;
        padding: 1px 8px;
        border-radius: 99px;
        font-size: 10.5px;
        font-weight: 800;
      }
      .ul-right-tools {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .ul-right-tools label { margin: 0; font-size: 11.5px; font-weight: 700; color: #51657a; }
      .ul-refresh-btn {
        height: 26px;
        padding: 0 9px;
        border-radius: 8px;
        border: 1px solid #d4e3f3;
        background: #fff;
        color: #0284c7;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .ul-refresh-btn:hover { background: #e0f2fe; }
      .user-table-wrap { overflow-x: auto; }
      .user-table { width: 100%; border-collapse: collapse; margin: 0; }
      .user-table thead th {
        background: #e9f1fa;
        color: #51657a;
        border-bottom: 1px solid #d8e5f3;
        border-top: none;
        white-space: nowrap;
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 6px 6px;
      }
      .user-table tbody td {
        vertical-align: middle;
        border-bottom: 1px solid rgba(216, 229, 243, 0.85);
        font-size: 10.5px;
        line-height: 1.25;
        padding: 4px 6px;
        color: #0f2942;
      }
      .user-table tbody tr:hover { background: rgba(224, 242, 254, 0.38); }
      .ul-id-col { width: 34px; text-align: center; font-weight: 800; color: #51657a; }
      .ul-user-cell { display: flex; align-items: center; gap: 7px; min-width: 170px; }
      .ul-avatar {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 800;
        color: #0369a1;
        background: linear-gradient(145deg, #f0faff, #bae6fd);
        border: 1.5px solid rgba(255, 255, 255, 0.95);
        box-shadow: 0 4px 10px -2px rgba(2, 132, 199, 0.25);
      }
      .ul-user-meta { min-width: 0; max-width: 165px; }
      .ul-firm { font-weight: 800; font-size: 11px; color: #0f2942; text-transform: uppercase; }
      .ul-person { font-weight: 600; font-size: 10px; color: #475569; }
      .ul-type-tag { font-size: 9.5px; font-weight: 700; color: #0284c7; }
      .ul-parent-main { font-size: 10.5px; font-weight: 700; color: #0f2942; }
      .ul-pkg-line { font-size: 10px; font-weight: 700; color: #51657a; margin-top: 2px; max-width: 175px; }
      .ul-mob { font-weight: 800; font-size: 11px; color: #0f2942; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
      .ul-email { font-size: 10px; color: #475569; max-width: 165px; }
      .ul-addr-cell { font-size: 10px; color: #334155; max-width: 165px; }
      .ul-bal-cell { white-space: nowrap; }
      .ul-bal-main { font-size: 10.5px; font-weight: 700; color: #0f2942; }
      .balance-chip { font-weight: 800; color: #059669; font-size: 11px; }
      .ul-child-badge {
        display: inline-block;
        margin-top: 2px;
        padding: 1px 7px;
        border-radius: 5px;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff;
        font-size: 9.5px;
        font-weight: 700;
        box-shadow: 0 2px 6px rgba(2, 132, 199, 0.25);
      }
      .ul-status-cell { min-width: 118px; }
      .status-select {
        width: 100%;
        height: 24px;
        font-size: 10.5px;
        font-weight: 700;
        padding: 1px 6px;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 6px;
      }
      .ul-joined { font-size: 9.5px; font-weight: 600; color: #0284c7; margin-top: 2px; white-space: nowrap; }
      .user-actions {
        display: grid;
        grid-template-columns: repeat(4, 22px);
        gap: 3px;
        justify-content: center;
      }
      .user-action {
        width: 22px;
        height: 22px;
        font-size: 9.5px;
        font-weight: 800;
        border: 1px solid rgba(255, 255, 255, 0.78);
        border-radius: 50%;
        color: #fff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        text-decoration: none !important;
        box-shadow: 0 3px 7px -2px rgba(24, 58, 102, 0.24), inset 0 1px 1px rgba(255, 255, 255, 0.5);
        transition: transform 0.14s ease;
      }
      .user-action:hover { transform: translateY(-1px) scale(1.06); color: #fff; }
      .user-action.edit { background: linear-gradient(145deg, #60a5fa, #2563eb); }
      .user-action.password { background: linear-gradient(145deg, #334155, #0f2942); }
      .user-action.configure { background: linear-gradient(145deg, #38bdf8, #0284c7); }
      .user-action.switch-user { background: linear-gradient(145deg, #a78bfa, #7c3aed); }
      .user-action.ul-ft { background: linear-gradient(145deg, #34d399, #059669); font-size: 8.5px; }
      .user-action.ul-margin { background: linear-gradient(145deg, #fbbf24, #d97706); font-size: 9px; }
      .user-action.delete { background: linear-gradient(145deg, #fb7185, #e11d48); }
      .user-empty { text-align: center; color: #5b7087; padding: 18px 10px; font-weight: 700; }
      .user-pagination {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        padding: 6px 11px;
        background: rgba(244, 249, 255, 0.75);
        border-top: 1px solid #d8e5f3;
        color: #51657a;
        font-size: 11px;
        font-weight: 700;
      }
      .ul-page-btns { display: flex; align-items: center; gap: 6px; }
      .ul-pg-btn {
        padding: 2px 10px;
        border-radius: 7px;
        border: 1px solid #d4e3f3;
        background: #fff;
        color: #0284c7 !important;
        font-weight: 700;
        text-decoration: none !important;
      }
      .ul-pg-btn.disabled { pointer-events: none; opacity: 0.45; }
      .user-modal{position:fixed;inset:0;padding:18px;z-index:1060;display:none;align-items:center;justify-content:center}
      .user-modal.open{display:flex}
      .user-modal-backdrop{position:absolute;inset:0;background:rgba(15,41,66,0.45);backdrop-filter:blur(3px)}
      .user-modal-card{position:relative;background:#fff;width:min(780px,100%);max-height:92vh;overflow:auto;border-radius:14px;border:1px solid rgba(255,255,255,0.95);box-shadow:0 18px 60px rgba(15,41,66,0.28)}
      .user-modal-head{padding:11px 16px;background:linear-gradient(180deg,#f6faff,#e8f2fd);border-bottom:1px solid #d8e5f3;display:flex;justify-content:space-between;align-items:center}
      .user-modal-head h4{margin:0;color:#0f2942;font-weight:800;font-size:14px}
      .user-modal-body{padding:14px}
      .user-modal-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      .user-modal-grid .wide{grid-column:1/-1}
      .user-modal-body label{font-size:11.5px;font-weight:700;color:#51657a}
      .user-modal-body .form-control{border-radius:7px;font-size:12px}
      .user-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
      .user-modal-error{display:none;color:#bd374c;background:#fff0f2;padding:6px 8px;border-radius:6px;margin-bottom:10px}
      .user-modal-error.show{display:block}
      .user-modal-success{display:none;color:#155724;background:#d4edda;padding:6px 8px;border-radius:6px;margin-bottom:10px}
      .user-modal-success.show{display:block}
      .user-save{background:linear-gradient(145deg,#38bdf8,#0284c7);color:#fff;border:0;border-radius:8px;padding:7px 16px;font-weight:700;font-size:12.5px}
      .config-nav{display:flex;gap:6px;border-bottom:2px solid #e2edf8;margin-bottom:14px}
      .config-nav-btn{background:none;border:none;padding:8px 14px;font-weight:700;font-size:12px;color:#5b7087;border-bottom:3px solid transparent;cursor:pointer}
      .config-nav-btn.active{color:#0284c7;border-bottom-color:#0284c7;background:#f0f9ff}
      .config-tab{display:none}.config-tab.active{display:block}
      .ul-del-pill{display:inline-block;padding:2px 8px;border-radius:99px;background:#ffe4e6;color:#be123c;font-size:10px;font-weight:800;border:1px solid #fecdd3}
    `;

    const bodyHtml = `
      <div class="user-page">
        <!-- Compact Filter Card -->
        <section class="ul-card-3d" id="userFiltersFormWrap" aria-label="${deletedOnly ? 'Deleted Users Filters' : 'Registered Users Filters'}">
          <div class="ul-filter-body">
            <form method="get" action="${basePath}" class="user-filters" id="userFilterForm">
              <div>
                <label for="userSearch">Parent</label>
                <input id="userSearch" name="search" class="ul-input" value="${escapeHtml(filters.search)}" maxlength="100" placeholder="Search user by firm name, mobile, email, id.">
              </div>
              <div>
                <label for="userTypeSelect">Usertype</label>
                <select id="userTypeSelect" name="userType" class="ul-select">
                  <option value="">All Types</option>
                  <option value="USER"${sel('userType', 'USER')}>USER</option>
                  <option value="API"${sel('userType', 'API')}>API User</option>
                  <option value="RETAILER"${sel('userType', 'RETAILER')}>Retailer</option>
                  <option value="DISTRIBUTOR"${sel('userType', 'DISTRIBUTOR')}>Distributor</option>
                  <option value="MASTER DISTRIBUTOR"${sel('userType', 'MASTER DISTRIBUTOR')}>Master Distributor</option>
                </select>
              </div>
              <div>
                <label for="fromDate">From Date</label>
                <input id="fromDate" name="from" type="date" class="ul-input" value="${escapeHtml(filters.from)}">
              </div>
              <div>
                <label for="toDate">To Date</label>
                <input id="toDate" name="to" type="date" class="ul-input" value="${escapeHtml(filters.to)}">
              </div>
              <div>
                <label for="userStatus">Status</label>
                <select id="userStatus" name="status" class="ul-select">
                  <option value="">All Status</option>
                  <option value="active"${sel('status', 'active')}>Active</option>
                  <option value="blocked"${sel('status', 'blocked')}>Inactive</option>
                  <option value="pending"${sel('status', 'pending')}>Pending</option>
                </select>
              </div>
              <div class="filter-buttons">
                <input type="hidden" name="limit" value="${escapeHtml(filters.limit)}">
                <button class="ul-btn-search" type="submit">Search</button>
                <a class="ul-btn-download" href="${buildQueryUrl({ download: 'csv' })}">Download</a>
              </div>
            </form>
          </div>
        </section>

        <!-- Compact Users Table Card -->
        <section class="ul-card-3d" aria-label="Registered Users">
          <div class="ul-table-toolbar user-card-head">
            <div class="ul-show-wrap">
              <span>Show</span>
              <select id="ulShowLimit" class="ul-select" style="width:66px;height:25px;" onchange="var f=document.getElementById('userFilterForm'); if(f){ f.elements.namedItem('limit').value=this.value; f.submit(); }">
                <option value="10"${sel('limit', '10')}>10</option>
                <option value="25"${sel('limit', '25')}>25</option>
                <option value="50"${sel('limit', '50')}>50</option>
                <option value="100"${sel('limit', '100')}>100</option>
                <option value="500"${sel('limit', '500')}>500</option>
              </select>
              <span>entries</span>
              <span class="ul-count-pill">${deletedOnly ? 'Deleted Users' : 'Registered Users'}: ${total}</span>
            </div>
            <div class="ul-right-tools">
              <label for="ulQuickSearch">Search:</label>
              <input id="ulQuickSearch" type="text" class="ul-input" style="width:170px;height:25px;" placeholder="Quick filter rows...">
              ${deletedOnly ? `<a href="/admin/users/list" class="ul-refresh-btn" title="Active Users List" style="display:inline-flex;align-items:center;text-decoration:none;"><i class="fa fa-users mr-1"></i> Active</a>` : `<button type="button" class="ul-refresh-btn" title="Refresh Live Balances"><i class="fa fa-refresh"></i></button>`}
            </div>
          </div>

          <div class="user-table-wrap">
            <table class="table table-hover user-table" id="usersListTable">
              <thead>
                <tr>
                  <th class="text-center">ID</th>
                  <th>USER DETAILS</th>
                  <th>PARENT</th>
                  <th>CONTACT DETAILS</th>
                  <th>ADDRESS</th>
                  <th>BALANCE</th>
                  <th>${deletedOnly ? 'DELETED / JOINED' : 'STATUS'}</th>
                  <th class="text-center">ACTION</th>
                </tr>
              </thead>
              <tbody>
                ${rows || `<tr><td colspan="8" class="user-empty">${deletedOnly ? 'No deleted users found.' : 'No registered users found.'}</td></tr>`}
              </tbody>
            </table>
          </div>
          ${pagination}
        </section>
      </div>
      <div class="user-modal" id="userModal">
        <div class="user-modal-backdrop" data-close></div>
        <section class="user-modal-card" role="dialog" aria-modal="true">
          <header class="user-modal-head"><h4 id="modalTitle">User</h4><button type="button" class="close" data-close>&times;</button></header>
          <div class="user-modal-body" id="modalBody"></div>
        </section>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var q = document.getElementById('ulQuickSearch');
          var tbl = document.getElementById('usersListTable');
          if (q && tbl && tbl.tBodies[0]) {
            q.addEventListener('input', function () {
              var term = q.value.trim().toLowerCase();
              var trs = tbl.tBodies[0].rows;
              for (var i = 0; i < trs.length; i++) {
                var txt = (trs[i].textContent || '').toLowerCase();
                trs[i].style.display = (!term || txt.indexOf(term) !== -1) ? '' : 'none';
              }
            });
          }
          ${deletedOnly ? `
          var delModal = document.getElementById('userModal');
          var delTitle = document.getElementById('modalTitle');
          var delBody = document.getElementById('modalBody');
          function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
          function closeDelModal(){ if(delModal){ delModal.classList.remove('open'); document.body.style.overflow=''; } }
          document.querySelectorAll('#userModal [data-close]').forEach(function(b){ b.addEventListener('click', closeDelModal); });
          document.querySelectorAll('[data-view-deleted]').forEach(function(btn){
            btn.addEventListener('click', function(){
              try {
                var u = JSON.parse(btn.getAttribute('data-view-deleted'));
                delTitle.textContent = 'Archived User Details — ' + (u.userId || '');
                delBody.innerHTML =
                  '<div class="user-modal-grid">' +
                    '<div><label>User ID</label><input class="form-control" readonly value="' + esc(u.userId) + '"></div>' +
                    '<div><label>Firm / Name</label><input class="form-control" readonly value="' + esc(u.businessName || u.name) + '"></div>' +
                    '<div><label>Mobile</label><input class="form-control" readonly value="' + esc(u.mobile) + '"></div>' +
                    '<div><label>Email</label><input class="form-control" readonly value="' + esc(u.email) + '"></div>' +
                    '<div><label>Wallet Balance</label><input class="form-control" readonly value="₹' + esc(u.balance) + '"></div>' +
                    '<div><label>Parent</label><input class="form-control" readonly value="' + esc(u.parentName || '-') + '"></div>' +
                    '<div><label>Joined At</label><input class="form-control" readonly value="' + esc(u.joined) + '"></div>' +
                    '<div><label>Deleted At</label><input class="form-control" readonly value="' + esc(u.deletedAt) + '"></div>' +
                    '<div class="wide"><label>Address</label><input class="form-control" readonly value="' + esc([u.address, u.city, u.state, u.pincode].filter(Boolean).join(', ') || '-') + '"></div>' +
                    '<div class="wide"><label>Callback URL</label><input class="form-control" readonly value="' + esc(u.callbackUrl || '-') + '"></div>' +
                  '</div>' +
                  '<div class="user-modal-actions"><button type="button" class="btn btn-secondary btn-sm" data-close>Close</button></div>';
                delBody.querySelectorAll('[data-close]').forEach(function(b){ b.addEventListener('click', closeDelModal); });
                delModal.classList.add('open');
                document.body.style.overflow='hidden';
              } catch (_) {}
            });
          });
          document.querySelectorAll('[data-restore]').forEach(function(btn){
            btn.addEventListener('click', async function(){
              var uname = btn.getAttribute('data-user') || 'this user';
              if(!window.confirm('Restore archived user ' + uname + ' back to active Users List?')) return;
              btn.disabled = true;
              try {
                var r = await fetch('/api/admin/users/' + btn.getAttribute('data-restore') + '/restore', {
                  method: 'POST', credentials: 'same-origin', headers: {'content-type':'application/json'}, body: '{}'
                });
                var d = await r.json();
                if(!r.ok) throw new Error(d.error || 'Could not restore user.');
                location.reload();
              } catch (err) {
                window.alert(err.message);
                btn.disabled = false;
              }
            });
          });
          ` : ''}
        })();
      </script>
      ${deletedOnly ? '' : '<script src="/admin/users/list-client.js"></script>'}
    `;

    const html = renderAdminShellPage({
      title: deletedOnly ? 'Deleted Users List - Admin Panel' : 'Users List - Admin Panel',
      activePath: basePath,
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

  async function sendAdminDeletedUsersPage(admin, response, searchParams) {
    return sendAdminUserListPage(admin, response, searchParams, { deletedOnly: true });
  }

  return { sendAdminUserListPage, sendAdminDeletedUsersPage };
};


