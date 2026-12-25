'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SPECIAL_API_INSTANT_FAIL = '__INSTANT_FAIL__';
const SPECIAL_API_MANUAL = '__MANUAL__';

function isValidApiTarget(val) {
  const s = String(val || '').trim();
  return s === SPECIAL_API_INSTANT_FAIL || s === SPECIAL_API_MANUAL || UUID_REGEX.test(s);
}

function hasApiTarget(val) {
  const s = String(val || '').trim();
  return s.length > 0 && s !== 'null' && s !== 'undefined';
}

function formatApiTargetDisplay(target, apiMap) {
  if (!target) return '';
  if (target === SPECIAL_API_INSTANT_FAIL) return 'Instant Fail';
  if (target === SPECIAL_API_MANUAL) return 'Manual';
  return apiMap?.get(target)?.name || 'API';
}

const CIRCLES = [
  'Andhra Pradesh', 'Assam', 'Bihar & Jharkhand', 'Chennai', 'Delhi', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu Kashmir', 'Karnataka', 'Kerala', 'Kolkata',
  'Maharashtra & Goa', 'Mumbai', 'North East', 'Orissa', 'Punjab', 'Rajasthan',
  'Tamil Nadu', 'UP East', 'UP West', 'West Bengal',
];

/**
 * Validate and normalize Amount rules:
 * Blank => '' (any amount)
 * Supports single ('199'), range ('1-50'), comma-separated ('10,20,50'), or multi-range ('1-50, 100-150').
 */
function parseAndValidateAmountsSpec(rawSpec) {
  const cleaned = String(rawSpec || '').trim();
  if (!cleaned) return '';

  const tokens = cleaned.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return '';
  if (tokens.length > 50) {
    throw Object.assign(new Error('Too many amount tokens (maximum 50).'), { statusCode: 400 });
  }

  const normalized = [];
  for (const tok of tokens) {
    if (/^\d{1,8}(?:\.\d{1,2})?$/.test(tok)) {
      const val = Number(tok);
      if (!Number.isFinite(val) || val < 0) {
        throw Object.assign(new Error(`Invalid amount: ${tok}`), { statusCode: 400 });
      }
      normalized.push(tok);
    } else if (/^\d{1,8}(?:\.\d{1,2})?\s*-\s*\d{1,8}(?:\.\d{1,2})?$/.test(tok)) {
      const [minStr, maxStr] = tok.split('-').map((s) => s.trim());
      const minVal = Number(minStr);
      const maxVal = Number(maxStr);
      if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal < minVal) {
        throw Object.assign(new Error(`Invalid amount range "${tok}". Max must be >= Min.`), { statusCode: 400 });
      }
      normalized.push(`${minStr}-${maxStr}`);
    } else {
      throw Object.assign(
        new Error(`Invalid amount format "${tok}". Use numbers or ranges like 199, 1-50, or 1-50, 100-150.`),
        { statusCode: 400 },
      );
    }
  }
  return normalized.join(', ');
}

function doesAmountMatchSpec(amountRupees, amountsSpec) {
  const spec = String(amountsSpec || '').trim();
  if (!spec) return true; // Blank means any amount
  const amt = Number(amountRupees);
  if (!Number.isFinite(amt)) return false;

  for (const tok of spec.split(',').map((t) => t.trim()).filter(Boolean)) {
    if (tok.includes('-')) {
      const [lo, hi] = tok.split('-').map(Number);
      if (amt >= lo && amt <= hi) return true;
    } else if (amt === Number(tok)) {
      return true;
    }
  }
  return false;
}

function normalizePrimarySlots(rule) {
  const rawConfigs = Array.isArray(rule?.primary_api_configs) ? rule.primary_api_configs : [];
  if (rawConfigs.length > 0) {
    return rawConfigs
      .filter((c) => c && hasApiTarget(c.apiId))
      .slice(0, 6)
      .map((c) => {
        const apiId = String(c.apiId).trim();
        const isSpecial = apiId === SPECIAL_API_INSTANT_FAIL || apiId === SPECIAL_API_MANUAL;
        const n = Number(c.pendingLimit);
        return {
          apiId,
          pendingLimit: !isSpecial && Number.isInteger(n) && n > 0 ? n : null,
        };
      });
  }
  const rawIds = Array.isArray(rule?.primary_api_ids) ? rule.primary_api_ids : [];
  return rawIds
    .filter((id) => hasApiTarget(id))
    .slice(0, 6)
    .map((id) => ({ apiId: String(id).trim(), pendingLimit: null }));
}

function getLivePendingCount(livePendingMap, apiId) {
  if (!livePendingMap || !apiId) return 0;
  if (typeof livePendingMap.get === 'function') return Number(livePendingMap.get(apiId) || 0);
  return Number(livePendingMap[apiId] || 0);
}

/**
 * Evaluate routing order for live recharge processing:
 * - 'pending' (or legacy 'fail'): tries non-full Primary APIs in order, then Rehit API on fail.
 * - 'one_by_one': ignores Primary APIs whose live pending count reached their limit, rotates
 *   1-by-1 across available Primary APIs, then Rehit API if hit fails.
 * - If ALL set Primary APIs have reached their Pending Limit -> routes directly to After Pending API!
 */
function buildExecutionPlanFromRule(rule, nextRotationCounter = 0, livePendingMap = null) {
  const slots = normalizePrimarySlots(rule);
  const rehitTarget = hasApiTarget(rule?.rehit_api_target)
    ? String(rule.rehit_api_target).trim()
    : (hasApiTarget(rule?.rehit_api_id) ? String(rule.rehit_api_id).trim() : null);
  const afterPendingTarget = hasApiTarget(rule?.after_pending_api_target)
    ? String(rule.after_pending_api_target).trim()
    : null;

  if (slots.length === 0) {
    return {
      sequence: rehitTarget ? [rehitTarget] : [],
      allPrimariesFull: false,
      skippedByPending: [],
    };
  }

  const skippedByPending = [];
  const availablePrimaries = [];
  for (const slot of slots) {
    const isSpecial = slot.apiId === SPECIAL_API_INSTANT_FAIL || slot.apiId === SPECIAL_API_MANUAL;
    if (!isSpecial && slot.pendingLimit && slot.pendingLimit > 0 && livePendingMap) {
      const currPending = getLivePendingCount(livePendingMap, slot.apiId);
      if (currPending >= slot.pendingLimit) {
        skippedByPending.push({ apiId: slot.apiId, currentPending: currPending, limit: slot.pendingLimit });
        continue;
      }
    }
    availablePrimaries.push(slot.apiId);
  }

  // All Primary APIs hit their Pending Limit
  if (availablePrimaries.length === 0) {
    const fallbackTarget = afterPendingTarget || rehitTarget;
    return {
      sequence: fallbackTarget ? [fallbackTarget] : [],
      allPrimariesFull: true,
      skippedByPending,
    };
  }

  let orderedPrimaries = availablePrimaries.slice();
  if (rule.routing_type === 'one_by_one' && availablePrimaries.length > 1) {
    const startIdx = Math.abs(Number(nextRotationCounter || 0)) % availablePrimaries.length;
    orderedPrimaries = [availablePrimaries[startIdx]];
  } else if (rule.routing_type === 'one_by_one') {
    orderedPrimaries = [availablePrimaries[0]];
  }

  if (rehitTarget && !orderedPrimaries.includes(rehitTarget)) {
    orderedPrimaries.push(rehitTarget);
  }

  return {
    sequence: orderedPrimaries,
    allPrimariesFull: false,
    skippedByPending,
  };
}

function buildExecutionSequenceFromRule(rule, nextRotationCounter = 0, livePendingMap = null) {
  return buildExecutionPlanFromRule(rule, nextRotationCounter, livePendingMap).sequence;
}

module.exports = function createAdminGeneralRoutingsPage({ db, sendJson, httpError }) {
  async function ensureRoutingTable() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_general_routings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        operator_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        circles JSONB NOT NULL DEFAULT '[]'::jsonb,
        amounts_spec TEXT NOT NULL DEFAULT '',
        routing_type TEXT NOT NULL DEFAULT 'pending',
        primary_api_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        primary_api_configs JSONB NOT NULL DEFAULT '[]'::jsonb,
        rehit_api_id UUID,
        rehit_api_target TEXT,
        after_pending_api_target TEXT,
        rotation_index INT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE admin_general_routings ADD COLUMN IF NOT EXISTS primary_api_configs JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE admin_general_routings ADD COLUMN IF NOT EXISTS rehit_api_target TEXT;
      ALTER TABLE admin_general_routings ADD COLUMN IF NOT EXISTS after_pending_api_target TEXT;
      ALTER TABLE admin_general_routings DROP CONSTRAINT IF EXISTS admin_general_routings_routing_type_check;
      ALTER TABLE admin_general_routings ADD CONSTRAINT admin_general_routings_routing_type_check CHECK (routing_type IN ('pending', 'fail', 'one_by_one'));
      CREATE INDEX IF NOT EXISTS idx_admin_general_routings_status ON admin_general_routings (status, created_at DESC);
    `);
  }

  async function sendAdminGeneralRoutingsPage(admin, response, searchParams) {
    await ensureRoutingTable();

    const filterOp = String(searchParams.get('operatorId') || '').trim();
    const filterCircle = String(searchParams.get('circle') || '').trim();
    const filterUser = String(searchParams.get('userSearch') || '').trim();
    const filterApi = String(searchParams.get('apiId') || '').trim();
    const limit = ['10', '25', '50', '100', '500'].includes(searchParams.get('limit')) ? searchParams.get('limit') : '100';

    const [usersRes, opsRes, apisRes, rulesRes] = await Promise.all([
      db.query(
        `SELECT id, username, name, COALESCE(business_name, '') AS business_name, COALESCE(user_type, 'API') AS user_type
         FROM users WHERE role = 'user' AND deleted_at IS NULL ORDER BY name ASC LIMIT 1000`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, operator_name, operator_code, service_type
         FROM operator_definitions WHERE deleted_at IS NULL ORDER BY operator_name ASC`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, name, source_type, is_active
         FROM admin_api_connections ORDER BY name ASC`,
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, user_ids, operator_ids, circles, amounts_spec, routing_type,
                primary_api_ids, primary_api_configs, rehit_api_id, rehit_api_target,
                after_pending_api_target, status, created_at
         FROM admin_general_routings
         ORDER BY created_at DESC
         LIMIT 500`,
      ).catch(() => ({ rows: [] })),
    ]);

    const users = usersRes.rows || [];
    const operators = opsRes.rows || [];
    const apis = apisRes.rows || [];

    const userMap = new Map(users.map((u) => [u.id, u]));
    const opMap = new Map(operators.map((o) => [o.id, o]));
    const apiMap = new Map(apis.map((a) => [a.id, a]));

    // Filter saved rules in JS cleanly for JSONB arrays (user_ids / operator_ids / circles / primary_api_ids)
    let filteredRules = rulesRes.rows || [];
    if (filterOp && UUID_REGEX.test(filterOp)) {
      filteredRules = filteredRules.filter((r) => {
        const ids = Array.isArray(r.operator_ids) ? r.operator_ids : [];
        return ids.length === 0 || ids.includes(filterOp);
      });
    }
    if (filterCircle) {
      filteredRules = filteredRules.filter((r) => {
        const cs = Array.isArray(r.circles) ? r.circles : [];
        return cs.length === 0 || cs.includes(filterCircle);
      });
    }
    if (filterUser) {
      const q = filterUser.toLowerCase();
      filteredRules = filteredRules.filter((r) => {
        const ids = Array.isArray(r.user_ids) ? r.user_ids : [];
        if (ids.length === 0) return true;
        return ids.some((uid) => {
          const u = userMap.get(uid);
          if (!u) return false;
          return (
            String(u.name || '').toLowerCase().includes(q) ||
            String(u.business_name || '').toLowerCase().includes(q) ||
            String(u.username || '').toLowerCase().includes(q)
          );
        });
      });
    }
    if (filterApi && isValidApiTarget(filterApi)) {
      filteredRules = filteredRules.filter((r) => {
        const slots = normalizePrimarySlots(r);
        const rehitT = r.rehit_api_target || r.rehit_api_id || '';
        const afterT = r.after_pending_api_target || '';
        return slots.some((s) => s.apiId === filterApi) || rehitT === filterApi || afterT === filterApi;
      });
    }

    const totalRules = filteredRules.length;
    filteredRules = filteredRules.slice(0, Number(limit));

    const rowsHtml = filteredRules.map((rule) => {
      const opIds = Array.isArray(rule.operator_ids) ? rule.operator_ids : [];
      const circleList = Array.isArray(rule.circles) ? rule.circles : [];
      const userIds = Array.isArray(rule.user_ids) ? rule.user_ids : [];
      const primarySlots = normalizePrimarySlots(rule);
      const rehitTarget = isValidApiTarget(rule.rehit_api_target)
        ? String(rule.rehit_api_target)
        : (isValidApiTarget(rule.rehit_api_id) ? String(rule.rehit_api_id) : '');
      const afterPendingTarget = isValidApiTarget(rule.after_pending_api_target)
        ? String(rule.after_pending_api_target)
        : '';

      const opDisplay = opIds.length === 0
        ? '<span class="gr-all-pill">ALL OPERATORS</span>'
        : opIds.map((id) => escapeHtml(opMap.get(id)?.operator_name || 'Operator')).join(', ');

      const circleDisplay = circleList.length === 0
        ? 'All Circles'
        : circleList.map(escapeHtml).join(', ');

      const userDisplay = userIds.length === 0
        ? '<span class="gr-all-pill">All Users</span>'
        : userIds.map((id) => {
          const u = userMap.get(id);
          if (!u) return 'User';
          const label = u.business_name && u.business_name !== u.name ? `${u.username} - ${u.business_name}` : `${u.username} - ${u.name}`;
          return `<div>${escapeHtml(label)}</div>`;
        }).join('');

      const amountDisplay = rule.amounts_spec
        ? `<span class="gr-amt-chip">${escapeHtml(rule.amounts_spec)}</span>`
        : '<span class="text-muted">Any Amount</span>';

      const primaryNames = primarySlots.map((slot, i) => {
        const nm = formatApiTargetDisplay(slot.apiId, apiMap) || ('API #' + (i + 1));
        const isSpecial = slot.apiId === SPECIAL_API_INSTANT_FAIL || slot.apiId === SPECIAL_API_MANUAL;
        const limitTag = isSpecial
          ? `<span class="gr-lim-tag special">${slot.apiId === SPECIAL_API_INSTANT_FAIL ? 'Direct Fail' : 'Manual Queue'}</span>`
          : (slot.pendingLimit ? `<span class="gr-lim-tag">Pend: ${slot.pendingLimit}</span>` : `<span class="gr-lim-tag unlim">Unlim</span>`);
        return `<div class="gr-pri-line"><strong>${i + 1}.</strong> ${escapeHtml(nm)} ${limitTag}</div>`;
      }).join('');

      const isRot = rule.routing_type === 'one_by_one';
      const typeLabel = isRot ? '1 by 1' : 'Pending';
      const rehitName = rehitTarget ? formatApiTargetDisplay(rehitTarget, apiMap) : '';
      const afterPendingName = afterPendingTarget ? formatApiTargetDisplay(afterPendingTarget, apiMap) : '';
      const otherApisHtml = [
        rehitName ? `<div><span class="gr-rehit-chip">Rehit : ${escapeHtml(rehitName)}</span></div>` : '',
        afterPendingName ? `<div style="margin-top:2px;"><span class="gr-after-chip">After Pending : ${escapeHtml(afterPendingName)}</span></div>` : '',
      ].filter(Boolean).join('') || '<span class="text-muted">—</span>';

      const encodedRule = escapeHtml(JSON.stringify({
        id: rule.id,
        userIds,
        operatorIds: opIds,
        circles: circleList,
        amountsSpec: rule.amounts_spec || '',
        routingType: isRot ? 'one_by_one' : 'pending',
        primarySlots,
        rehitApiId: rehitTarget,
        afterPendingApiId: afterPendingTarget,
        status: rule.status || 'active',
      }));

      const isActive = rule.status !== 'inactive';

      return `<tr>
        <td><div class="gr-cell-op">${opDisplay}</div></td>
        <td class="gr-cell-cir">${circleDisplay}</td>
        <td class="gr-cell-usr">${userDisplay}</td>
        <td class="gr-cell-amt">${amountDisplay}</td>
        <td>
          <div class="gr-pri-list">${primaryNames || '-'}</div>
          <span class="gr-type-badge ${isRot ? 'rot' : 'fail'}">Type : ${typeLabel}</span>
        </td>
        <td>${otherApisHtml}</td>
        <td>
          <select class="gr-status-select" data-rule-status-id="${rule.id}" aria-label="Status">
            <option value="active"${isActive ? ' selected' : ''}>Active</option>
            <option value="inactive"${!isActive ? ' selected' : ''}>Inactive</option>
          </select>
        </td>
        <td>
          <div class="gr-actions">
            <button type="button" class="gr-act-btn edit" title="Edit Routing" data-edit-rule="${encodedRule}"><i class="fa fa-pencil"></i></button>
            <button type="button" class="gr-act-btn del" title="Delete Routing" data-delete-rule="${rule.id}"><i class="fa fa-trash"></i></button>
          </div>
        </td>
      </tr>`;
    }).join('');

    const userDatalist = users.map((u) => {
      const val = u.business_name || u.name || u.username;
      return `<option value="${escapeHtml(val)}">${escapeHtml(u.username)} - ${escapeHtml(u.name)}</option>`;
    }).join('');

    const activeApis = apis.filter((a) => a.is_active !== false);
    const specialApiOptions = `<option value="${SPECIAL_API_INSTANT_FAIL}">Instant Fail</option><option value="${SPECIAL_API_MANUAL}">Manual</option>`;
    const apiOptions = specialApiOptions + activeApis.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join('');
    const usersJson = JSON.stringify(users.map((u) => ({
      id: u.id,
      label: `${u.username} - ${u.business_name || u.name} (${u.user_type || 'API'})`,
    }))).replace(/</g, '\\u003c');
    const opsJson = JSON.stringify(operators.map((o) => ({
      id: o.id,
      label: `${o.operator_name} (${o.operator_code})`,
    }))).replace(/</g, '\\u003c');
    const circlesJson = JSON.stringify(CIRCLES.map((c) => ({ id: c, label: c }))).replace(/</g, '\\u003c');

    const extraCss = `
      .gr-wrap { width: 100%; padding: 0; }
      .gr-top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 5px;
      }
      .gr-page-h { font-size: 15px; font-weight: 800; color: #0f2942; margin: 0; }
      .gr-btn-add {
        height: 28px;
        padding: 0 13px;
        border: none;
        border-radius: 8px;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        color: #fff;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.36), inset 0 1px 1px rgba(255,255,255,0.5);
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .gr-btn-add:hover { transform: translateY(-1px); }
      .gr-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2px solid #0284c7;
        border-radius: 11px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 6px;
      }
      .gr-head {
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        padding: 4px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 10.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        color: #0f2942;
      }
      .gr-filter-grid {
        padding: 5px 10px 6px;
        display: grid;
        grid-template-columns: 1fr 1fr 1.35fr 1fr auto;
        gap: 6px;
        align-items: end;
      }
      @media (max-width: 960px) { .gr-filter-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); } }
      .gr-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-bottom: 2px;
      }
      .gr-lbl .req { color: #e11d48; }
      .gr-input, .gr-select {
        width: 100%;
        height: 28px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 7px;
        outline: none;
      }
      .gr-btn-search {
        height: 28px;
        padding: 0 13px;
        border: none;
        border-radius: 8px;
        background: linear-gradient(145deg, #34d399, #059669);
        color: #fff;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .gr-btn-reset {
        height: 28px;
        padding: 0 10px;
        border: 1px solid #d4e3f3;
        border-radius: 8px;
        background: #fff;
        color: #51657a !important;
        font-size: 11px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        text-decoration: none !important;
      }
      .gr-toolbar {
        padding: 6px 11px;
        background: linear-gradient(180deg, rgba(246, 250, 255, 0.98) 0%, rgba(232, 242, 253, 0.92) 100%);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11.5px;
        font-weight: 700;
        color: #0f2942;
      }
      .gr-table { width: 100%; border-collapse: collapse; margin: 0; }
      .gr-table thead th {
        background: #e9f1fa;
        color: #51657a;
        border-bottom: 1px solid #d8e5f3;
        border-top: none;
        white-space: nowrap;
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        padding: 6px 7px;
      }
      .gr-table tbody td {
        vertical-align: middle;
        border-bottom: 1px solid rgba(216, 229, 243, 0.85);
        font-size: 10.5px;
        padding: 5px 7px;
        color: #0f2942;
      }
      .gr-table tbody tr:hover { background: rgba(224, 242, 254, 0.38); }
      .gr-all-pill {
        display: inline-block;
        padding: 1px 7px;
        border-radius: 99px;
        background: #e0f2fe;
        color: #0369a1;
        font-size: 10px;
        font-weight: 800;
      }
      .gr-amt-chip {
        background: #fef3c7;
        color: #92400e;
        padding: 2px 7px;
        border-radius: 6px;
        font-weight: 700;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .gr-pri-list { line-height: 1.3; font-size: 10.5px; }
      .gr-type-badge {
        display: inline-block;
        margin-top: 2px;
        padding: 1px 7px;
        border-radius: 99px;
        font-size: 9.5px;
        font-weight: 800;
      }
      .gr-type-badge.fail { background: #e0f2fe; color: #0284c7; }
      .gr-type-badge.rot { background: #ede9fe; color: #6d28d9; }
      .gr-rehit-chip {
        display: inline-block;
        padding: 1px 7px;
        border-radius: 6px;
        background: #ffe4e6;
        color: #be123c;
        font-weight: 700;
        font-size: 10px;
      }
      .gr-after-chip {
        display: inline-block;
        padding: 1px 7px;
        border-radius: 6px;
        background: #fef3c7;
        color: #92400e;
        font-weight: 700;
        font-size: 10px;
      }
      .gr-pri-line { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; line-height: 1.35; }
      .gr-lim-tag {
        font-size: 9px;
        font-weight: 800;
        padding: 0 5px;
        border-radius: 4px;
        background: #dbeafe;
        color: #1d4ed8;
      }
      .gr-lim-tag.unlim { background: #f1f5f9; color: #64748b; }
      .gr-lim-tag.special { background: #fae8ff; color: #86198f; }
      .gr-status-select {
        height: 24px;
        padding: 1px 6px;
        font-size: 10.5px;
        font-weight: 700;
        color: #0f2942;
        background: #fff;
        border: 1px solid #d4e3f3;
        border-radius: 6px;
      }
      .gr-actions { display: flex; gap: 5px; justify-content: center; }
      .gr-act-btn {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        border: 1px solid rgba(255,255,255,0.8);
        color: #fff;
        font-size: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow: 0 3px 7px -2px rgba(24, 58, 102, 0.24);
      }
      .gr-act-btn.edit { background: linear-gradient(145deg, #34d399, #059669); }
      .gr-act-btn.del { background: linear-gradient(145deg, #fbbf24, #d97706); }

      /* Add/Edit Routing Modal */
      .gr-modal {
        position: fixed;
        inset: 0;
        z-index: 1070;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 14px;
        background: rgba(15, 41, 66, 0.45);
        backdrop-filter: blur(3px);
      }
      .gr-modal.open { display: flex; }
      .gr-modal-card {
        width: min(860px, 100%);
        max-height: 92vh;
        overflow-y: auto;
        background: #ffffff;
        border-radius: 15px;
        border-top: 3px solid #0284c7;
        box-shadow: 0 24px 60px rgba(15, 41, 66, 0.28);
      }
      .gr-modal-head {
        padding: 10px 16px;
        background: linear-gradient(180deg, #f6faff, #e8f2fd);
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .gr-modal-head h4 { margin: 0; font-size: 14.5px; font-weight: 800; color: #0f2942; }
      .gr-modal-body { padding: 12px 15px; }
      .gr-m-row1 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 9px;
        margin-bottom: 9px;
      }
      .gr-m-row2 {
        display: grid;
        grid-template-columns: 1.55fr 0.95fr;
        gap: 9px;
        margin-bottom: 9px;
      }
      .gr-m-row4 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 9px;
        margin-top: 9px;
      }
      @media (max-width: 720px) { .gr-m-row1, .gr-m-row2, .gr-m-row4 { grid-template-columns: 1fr; } }

      /* Searchable Multi-Select Control */
      .gr-ms { position: relative; }
      .gr-ms-btn {
        width: 100%;
        min-height: 29px;
        padding: 3px 26px 3px 9px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 7px;
        text-align: left;
        cursor: pointer;
        position: relative;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .gr-ms-btn::after {
        content: "▾";
        position: absolute;
        right: 9px;
        top: 50%;
        transform: translateY(-50%);
        color: #51657a;
      }
      .gr-ms-pop {
        display: none;
        position: absolute;
        left: 0;
        right: 0;
        top: 100%;
        margin-top: 3px;
        z-index: 40;
        background: #ffffff;
        border: 1px solid #93c5fd;
        border-radius: 9px;
        box-shadow: 0 12px 28px rgba(15, 41, 66, 0.22);
        padding: 6px;
      }
      .gr-ms-pop.open { display: block; }
      .gr-ms-search {
        width: 100%;
        height: 25px;
        padding: 2px 7px;
        font-size: 11px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        margin-bottom: 5px;
        outline: none;
      }
      .gr-ms-tools {
        display: flex;
        justify-content: space-between;
        font-size: 10px;
        margin-bottom: 4px;
      }
      .gr-ms-tools button { border: none; background: none; color: #0284c7; font-weight: 700; cursor: pointer; padding: 0; }
      .gr-ms-list { max-height: 155px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
      .gr-ms-opt {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 5px;
        border-radius: 5px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        cursor: pointer;
        margin: 0;
      }
      .gr-ms-opt:hover { background: #eff6ff; }
      .gr-ms-opt input { accent-color: #0284c7; }

      /* Primary API 1-6 Frosted Sky Box */
      .gr-pri-box {
        background: linear-gradient(145deg, #f0f8ff 0%, #e0effe 100%);
        border: 1.5px solid #93c5fd;
        border-radius: 11px;
        padding: 9px 11px;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      @media (max-width: 760px) { .gr-pri-box { grid-template-columns: 1fr; } }
      .gr-pri-box .gr-lbl { color: #0f2942; font-weight: 800; }
      .gr-pri-pair {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 74px;
        gap: 4px;
        align-items: center;
      }
      .gr-pend-input {
        width: 74px;
        height: 28px;
        padding: 2px 5px;
        font-size: 10.5px;
        font-weight: 700;
        text-align: center;
        color: #0f2942;
        background: #ffffff;
        border: 1px solid #bfdbfe;
        border-radius: 7px;
        outline: none;
      }
      .gr-pend-input:disabled {
        background: #f1f5f9;
        color: #94a3b8;
        cursor: not-allowed;
      }

      .gr-modal-foot {
        padding: 9px 15px;
        background: #f8fafc;
        border-top: 1px solid #d8e5f3;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .gr-modal-err {
        display: none;
        background: #ffe4e6;
        color: #be123c;
        border: 1px solid #fda4af;
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 11.5px;
        font-weight: 700;
        margin-bottom: 8px;
      }
      .gr-modal-err.show { display: block; }
    `;

    const bodyHtml = `
      <div class="gr-wrap">
        <div class="gr-top-bar">
          <h4 class="gr-page-h">General Routings</h4>
          <button type="button" id="btnOpenAddRouting" class="gr-btn-add">
            <i class="fa fa-plus"></i> Add Routing
          </button>
        </div>

        <!-- Filters Card -->
        <section class="gr-card" aria-label="Routing Filters">
          <div class="gr-head"><span>Filters</span></div>
          <form method="GET" action="/admin/routings/general" id="grFilterForm" class="gr-filter-grid">
            <div>
              <label class="gr-lbl" for="fltOperator">Operator</label>
              <select id="fltOperator" name="operatorId" class="gr-select">
                <option value="">Select Operator</option>
                ${operators.map((o) => `<option value="${escapeHtml(o.id)}" ${filterOp === o.id ? 'selected' : ''}>${escapeHtml(o.operator_name)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="gr-lbl" for="fltCircle">Circle</label>
              <select id="fltCircle" name="circle" class="gr-select">
                <option value="">All Circle</option>
                ${CIRCLES.map((c) => `<option value="${escapeHtml(c)}" ${filterCircle === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="gr-lbl" for="fltUser">User / Client</label>
              <input id="fltUser" name="userSearch" list="grFilterUserList" class="gr-input" value="${escapeHtml(filterUser)}" placeholder="Search user by firm name, mobile, email, id.">
              <datalist id="grFilterUserList">${userDatalist}</datalist>
            </div>
            <div>
              <label class="gr-lbl" for="fltApi">API</label>
              <select id="fltApi" name="apiId" class="gr-select">
                <option value="">ALL APIS</option>
                <option value="${SPECIAL_API_INSTANT_FAIL}" ${filterApi === SPECIAL_API_INSTANT_FAIL ? 'selected' : ''}>Instant Fail</option>
                <option value="${SPECIAL_API_MANUAL}" ${filterApi === SPECIAL_API_MANUAL ? 'selected' : ''}>Manual</option>
                ${apis.map((a) => `<option value="${escapeHtml(a.id)}" ${filterApi === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
              </select>
            </div>
            <div style="display:flex;gap:5px;">
              <input type="hidden" name="limit" value="${escapeHtml(limit)}">
              <button type="submit" class="gr-btn-search">Search</button>
              <a href="/admin/routings/general" class="gr-btn-reset">Reset</a>
            </div>
          </form>
        </section>

        <!-- Saved Routings Table -->
        <section class="gr-card" aria-label="General Routings Table">
          <div class="gr-toolbar">
            <div style="display:flex;align-items:center;gap:6px;">
              <span>Show</span>
              <select class="gr-select" style="width:68px;height:25px;" onchange="var f=document.getElementById('grFilterForm'); if(f){ f.elements.namedItem('limit').value=this.value; f.submit(); }">
                <option value="10"${limit === '10' ? ' selected' : ''}>10</option>
                <option value="25"${limit === '25' ? ' selected' : ''}>25</option>
                <option value="50"${limit === '50' ? ' selected' : ''}>50</option>
                <option value="100"${limit === '100' ? ' selected' : ''}>100</option>
                <option value="500"${limit === '500' ? ' selected' : ''}>500</option>
              </select>
              <span>entries</span>
            </div>
            <span style="background:#e0f2fe;color:#0369a1;padding:2px 9px;border-radius:99px;font-size:10.5px;">${totalRules} Rule(s)</span>
          </div>

          <div class="table-responsive">
            <table class="table table-hover gr-table">
              <thead>
                <tr>
                  <th>OPERATOR</th>
                  <th>CIRCLE</th>
                  <th>USER</th>
                  <th>AMOUNTS</th>
                  <th>PRIMARY APIS</th>
                  <th>OTHER APIS</th>
                  <th>STATUS</th>
                  <th class="text-center">ACTION</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || '<tr><td colspan="8" class="text-center py-4 text-muted font-weight-bold">No general routing rule created yet. Click "+ Add Routing" to configure.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Add / Edit Routing Modal -->
      <div class="gr-modal" id="routingModal" role="dialog" aria-modal="true" aria-labelledby="routingModalTitle">
        <div class="gr-modal-card">
          <div class="gr-modal-head">
            <h4 id="routingModalTitle">Routing</h4>
            <button type="button" id="btnCloseRoutingModal" class="close" aria-label="Close">&times;</button>
          </div>
          <form id="routingRuleForm" autocomplete="off">
            <div class="gr-modal-body">
              <div class="gr-modal-err" id="routingModalError"></div>
              <input type="hidden" id="editingRuleId" value="">

              <!-- Row 1: Users | Operator | Circle (Multi-Select, Blank = All) -->
              <div class="gr-m-row1">
                <div>
                  <label class="gr-lbl">Users <span style="font-weight:500;color:#64748b;">(Blank = All Users)</span></label>
                  <div class="gr-ms" id="msUsers">
                    <button type="button" class="gr-ms-btn" data-ms-btn>All Users (Default)</button>
                    <div class="gr-ms-pop" data-ms-pop>
                      <input type="text" class="gr-ms-search" placeholder="Search user by name or ID..." data-ms-search>
                      <div class="gr-ms-tools">
                        <button type="button" data-ms-all>Select Filtered</button>
                        <button type="button" data-ms-clear>Clear (All Users)</button>
                      </div>
                      <div class="gr-ms-list" data-ms-list></div>
                    </div>
                  </div>
                </div>

                <div>
                  <label class="gr-lbl">Operator <span style="font-weight:500;color:#64748b;">(Blank = All Operators)</span></label>
                  <div class="gr-ms" id="msOperators">
                    <button type="button" class="gr-ms-btn" data-ms-btn>All Operators (Default)</button>
                    <div class="gr-ms-pop" data-ms-pop>
                      <input type="text" class="gr-ms-search" placeholder="Search operator..." data-ms-search>
                      <div class="gr-ms-tools">
                        <button type="button" data-ms-all>Select Filtered</button>
                        <button type="button" data-ms-clear>Clear (All Operators)</button>
                      </div>
                      <div class="gr-ms-list" data-ms-list></div>
                    </div>
                  </div>
                </div>

                <div>
                  <label class="gr-lbl">Circle <span style="font-weight:500;color:#64748b;">(Blank = All Circles)</span></label>
                  <div class="gr-ms" id="msCircles">
                    <button type="button" class="gr-ms-btn" data-ms-btn>All Circles (Default)</button>
                    <div class="gr-ms-pop" data-ms-pop>
                      <input type="text" class="gr-ms-search" placeholder="Search circle..." data-ms-search>
                      <div class="gr-ms-tools">
                        <button type="button" data-ms-all>Select Filtered</button>
                        <button type="button" data-ms-clear>Clear (All Circles)</button>
                      </div>
                      <div class="gr-ms-list" data-ms-list></div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Row 2: Amounts | Routing Type (Pending / 1 by 1) -->
              <div class="gr-m-row2">
                <div>
                  <label class="gr-lbl" for="rtAmounts">Amounts <span style="font-style:italic;font-weight:500;">(Use -(dash) for range, ,(comma) for seperate. Ex : 1-148,149,150-200 | Blank = All)</span></label>
                  <input id="rtAmounts" type="text" class="gr-input" placeholder="e.g. 1-148,149,150-200 (leave blank for any)">
                </div>
                <div>
                  <label class="gr-lbl" for="rtRoutingType">Routing Type <span class="req">*</span></label>
                  <select id="rtRoutingType" class="gr-select" required>
                    <option value="pending">Pending</option>
                    <option value="one_by_one">1 by 1</option>
                  </select>
                </div>
              </div>

              <!-- Row 3: Primary API 1 .. Primary API 6 + Pending Count Cap -->
              <div class="gr-pri-box">
                <div>
                  <label class="gr-lbl" for="rtPri1">Primary API 1 <span class="req">*</span> <small style="font-weight:600;color:#475569;">| Pending Limit</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri1" class="gr-select" required>
                      <option value="">No Primary API</option>
                      ${apiOptions}
                    </select>
                    <input id="rtPriLim1" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
                <div>
                  <label class="gr-lbl" for="rtPri2">Primary API 2 <small style="font-weight:600;color:#475569;">| Pending</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri2" class="gr-select"><option value="">No Primary API</option>${apiOptions}</select>
                    <input id="rtPriLim2" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
                <div>
                  <label class="gr-lbl" for="rtPri3">Primary API 3 <small style="font-weight:600;color:#475569;">| Pending</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri3" class="gr-select"><option value="">No Primary API</option>${apiOptions}</select>
                    <input id="rtPriLim3" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
                <div>
                  <label class="gr-lbl" for="rtPri4">Primary API 4 <small style="font-weight:600;color:#475569;">| Pending</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri4" class="gr-select"><option value="">No Primary API</option>${apiOptions}</select>
                    <input id="rtPriLim4" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
                <div>
                  <label class="gr-lbl" for="rtPri5">Primary API 5 <small style="font-weight:600;color:#475569;">| Pending</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri5" class="gr-select"><option value="">No Primary API</option>${apiOptions}</select>
                    <input id="rtPriLim5" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
                <div>
                  <label class="gr-lbl" for="rtPri6">Primary API 6 <small style="font-weight:600;color:#475569;">| Pending</small></label>
                  <div class="gr-pri-pair">
                    <select id="rtPri6" class="gr-select"><option value="">No Primary API</option>${apiOptions}</select>
                    <input id="rtPriLim6" type="number" min="1" max="99999" class="gr-pend-input" placeholder="Unlim" title="Pending txn limit (blank = Unlimited)">
                  </div>
                </div>
              </div>

              <!-- Row 4: Rehit API & After Pending API -->
              <div class="gr-m-row4">
                <div>
                  <label class="gr-lbl" for="rtRehitApi">Rehit API <span style="font-weight:500;color:#64748b;">(Used when Primary API fails)</span></label>
                  <select id="rtRehitApi" class="gr-select">
                    <option value="">No Rehit API</option>
                    ${apiOptions}
                  </select>
                </div>
                <div>
                  <label class="gr-lbl" for="rtAfterPendingApi">After Pending API <span style="font-weight:500;color:#64748b;">(Used when all Primary APIs hit Pending Limit)</span></label>
                  <select id="rtAfterPendingApi" class="gr-select">
                    <option value="">No After Pending API</option>
                    ${apiOptions}
                  </select>
                </div>
              </div>
            </div>

            <div class="gr-modal-foot">
              <button type="button" id="btnCancelRoutingModal" class="gr-btn-reset">Close</button>
              <button type="submit" id="btnSaveRouting" class="gr-btn-search" style="padding:0 20px;">Save</button>
            </div>
          </form>
        </div>
      </div>

      <script id="grUsersJson" type="application/json">${usersJson}</script>
      <script id="grOpsJson" type="application/json">${opsJson}</script>
      <script id="grCirclesJson" type="application/json">${circlesJson}</script>
    `;

    const extraScripts = `
      <script>
        (function () {
          var usersData = [], opsData = [], circlesData = [];
          try { usersData = JSON.parse(document.getElementById('grUsersJson').textContent || '[]'); } catch (_) {}
          try { opsData = JSON.parse(document.getElementById('grOpsJson').textContent || '[]'); } catch (_) {}
          try { circlesData = JSON.parse(document.getElementById('grCirclesJson').textContent || '[]'); } catch (_) {}

          function createMultiSelect(rootId, items, defaultLabel) {
            var root = document.getElementById(rootId);
            var btn = root.querySelector('[data-ms-btn]');
            var pop = root.querySelector('[data-ms-pop]');
            var search = root.querySelector('[data-ms-search]');
            var list = root.querySelector('[data-ms-list]');
            var selected = new Set();

            function renderOptions(filter) {
              var q = (filter || '').trim().toLowerCase();
              list.innerHTML = '';
              items.forEach(function (item) {
                if (q && item.label.toLowerCase().indexOf(q) === -1) return;
                var lbl = document.createElement('label');
                lbl.className = 'gr-ms-opt';
                var chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = selected.has(item.id);
                chk.onchange = function () {
                  if (chk.checked) selected.add(item.id);
                  else selected.delete(item.id);
                  updateBtnLabel();
                };
                var span = document.createElement('span');
                span.textContent = item.label;
                lbl.appendChild(chk);
                lbl.appendChild(span);
                list.appendChild(lbl);
              });
            }

            function updateBtnLabel() {
              if (selected.size === 0) {
                btn.textContent = defaultLabel;
                return;
              }
              var names = [];
              items.forEach(function (it) { if (selected.has(it.id)) names.push(it.label); });
              btn.textContent = names.length <= 2 ? names.join(', ') : (names.length + ' selected');
            }

            btn.addEventListener('click', function (e) {
              e.stopPropagation();
              var isOpen = pop.classList.contains('open');
              document.querySelectorAll('[data-ms-pop].open').forEach(function (p) { p.classList.remove('open'); });
              if (!isOpen) {
                pop.classList.add('open');
                search.focus();
              }
            });

            pop.addEventListener('click', function (e) { e.stopPropagation(); });
            search.addEventListener('input', function () { renderOptions(search.value); });

            root.querySelector('[data-ms-all]').addEventListener('click', function () {
              var q = (search.value || '').trim().toLowerCase();
              items.forEach(function (it) {
                if (!q || it.label.toLowerCase().indexOf(q) !== -1) selected.add(it.id);
              });
              renderOptions(search.value);
              updateBtnLabel();
            });

            root.querySelector('[data-ms-clear]').addEventListener('click', function () {
              selected.clear();
              renderOptions(search.value);
              updateBtnLabel();
            });

            renderOptions('');
            return {
              getValues: function () { return Array.from(selected); },
              setValues: function (arr) {
                selected = new Set(Array.isArray(arr) ? arr : []);
                search.value = '';
                renderOptions('');
                updateBtnLabel();
              },
            };
          }

          document.addEventListener('click', function () {
            document.querySelectorAll('[data-ms-pop].open').forEach(function (p) { p.classList.remove('open'); });
          });

          var msUsers = createMultiSelect('msUsers', usersData, 'All Users (Default)');
          var msOperators = createMultiSelect('msOperators', opsData, 'All Operators (Default)');
          var msCircles = createMultiSelect('msCircles', circlesData, 'All Circles (Default)');

          var modal = document.getElementById('routingModal');
          var form = document.getElementById('routingRuleForm');
          var errBox = document.getElementById('routingModalError');

          function syncPendingBoxState(slotIdx) {
            var sel = document.getElementById('rtPri' + slotIdx);
            var inp = document.getElementById('rtPriLim' + slotIdx);
            if (!sel || !inp) return;
            var v = sel.value;
            var disable = !v || v === '${SPECIAL_API_INSTANT_FAIL}' || v === '${SPECIAL_API_MANUAL}';
            inp.disabled = disable;
            if (disable) inp.value = '';
          }

          for (var sIdx = 1; sIdx <= 6; sIdx++) {
            (function (idx) {
              var selEl = document.getElementById('rtPri' + idx);
              if (selEl) selEl.addEventListener('change', function () { syncPendingBoxState(idx); });
            })(sIdx);
          }

          function openModal(rule) {
            errBox.classList.remove('show');
            errBox.textContent = '';
            document.getElementById('editingRuleId').value = rule ? rule.id : '';
            document.getElementById('routingModalTitle').textContent = rule ? 'Edit Routing' : 'Add Routing';
            msUsers.setValues(rule ? rule.userIds : []);
            msOperators.setValues(rule ? rule.operatorIds : []);
            msCircles.setValues(rule ? rule.circles : []);
            document.getElementById('rtAmounts').value = rule ? (rule.amountsSpec || '') : '';
            var rType = rule && rule.routingType === 'one_by_one' ? 'one_by_one' : 'pending';
            document.getElementById('rtRoutingType').value = rType;
            var slots = rule && Array.isArray(rule.primarySlots) ? rule.primarySlots : [];
            for (var i = 1; i <= 6; i++) {
              var sl = slots[i - 1] || {};
              document.getElementById('rtPri' + i).value = sl.apiId || '';
              document.getElementById('rtPriLim' + i).value = sl.pendingLimit ? String(sl.pendingLimit) : '';
              syncPendingBoxState(i);
            }
            document.getElementById('rtRehitApi').value = rule ? (rule.rehitApiId || '') : '';
            document.getElementById('rtAfterPendingApi').value = rule ? (rule.afterPendingApiId || '') : '';
            modal.classList.add('open');
          }

          function closeModal() {
            modal.classList.remove('open');
          }

          document.getElementById('btnOpenAddRouting').addEventListener('click', function () { openModal(null); });
          document.getElementById('btnCloseRoutingModal').addEventListener('click', closeModal);
          document.getElementById('btnCancelRoutingModal').addEventListener('click', closeModal);

          document.querySelectorAll('[data-edit-rule]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try { openModal(JSON.parse(btn.dataset.editRule)); } catch (_) {}
            });
          });

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            errBox.classList.remove('show');
            var primarySlots = [];
            for (var i = 1; i <= 6; i++) {
              var v = document.getElementById('rtPri' + i).value;
              var limRaw = document.getElementById('rtPriLim' + i).value.trim();
              if (v) {
                var isSpecial = v === '${SPECIAL_API_INSTANT_FAIL}' || v === '${SPECIAL_API_MANUAL}';
                primarySlots.push({
                  apiId: v,
                  pendingLimit: !isSpecial && limRaw ? Number(limRaw) : null,
                });
              }
            }
            if (!document.getElementById('rtPri1').value) {
              errBox.textContent = 'Please select Primary API 1.';
              errBox.classList.add('show');
              return;
            }
            var btn = document.getElementById('btnSaveRouting');
            btn.disabled = true;
            try {
              var editId = document.getElementById('editingRuleId').value;
              var endpoint = editId ? ('/api/admin/routings/general/' + editId + '/update') : '/api/admin/routings/general';
              var res = await fetch(endpoint, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  userIds: msUsers.getValues(),
                  operatorIds: msOperators.getValues(),
                  circles: msCircles.getValues(),
                  amountsSpec: document.getElementById('rtAmounts').value.trim(),
                  routingType: document.getElementById('rtRoutingType').value,
                  primarySlots: primarySlots,
                  rehitApiId: document.getElementById('rtRehitApi').value || null,
                  afterPendingApiId: document.getElementById('rtAfterPendingApi').value || null,
                }),
              });
              var data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Could not save routing rule.');
              location.reload();
            } catch (err) {
              errBox.textContent = err.message;
              errBox.classList.add('show');
            } finally {
              btn.disabled = false;
            }
          });

          document.querySelectorAll('[data-rule-status-id]').forEach(function (sel) {
            var prev = sel.value;
            sel.addEventListener('change', async function () {
              sel.disabled = true;
              try {
                var res = await fetch('/api/admin/routings/general/' + sel.dataset.ruleStatusId + '/status', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ status: sel.value }),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Status update failed.');
                prev = sel.value;
              } catch (err) {
                sel.value = prev;
                window.alert(err.message);
              } finally {
                sel.disabled = false;
              }
            });
          });

          document.querySelectorAll('[data-delete-rule]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              if (!window.confirm('Delete this general routing rule?')) return;
              btn.disabled = true;
              try {
                var res = await fetch('/api/admin/routings/general/' + btn.dataset.deleteRule + '/delete', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Delete failed.');
                location.reload();
              } catch (err) {
                window.alert(err.message);
                btn.disabled = false;
              }
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'General Routings - Admin Panel',
      activePath: '/admin/routings/general',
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
    });
    response.end(html);
  }

  function validateRoutingInput(input) {
    const userIds = Array.isArray(input.userIds)
      ? input.userIds.map(String).filter((id) => UUID_REGEX.test(id))
      : [];
    const operatorIds = Array.isArray(input.operatorIds)
      ? input.operatorIds.map(String).filter((id) => UUID_REGEX.test(id))
      : [];
    const circles = Array.isArray(input.circles)
      ? input.circles.map(String).filter((c) => CIRCLES.includes(c))
      : [];
    const amountsSpec = parseAndValidateAmountsSpec(input.amountsSpec);
    const rawType = String(input.routingType || '').trim();
    const routingType = rawType === 'one_by_one'
      ? 'one_by_one'
      : (rawType === 'fail' ? 'fail' : 'pending');

    let primarySlots = [];
    if (Array.isArray(input.primarySlots) && input.primarySlots.length > 0) {
      for (const s of input.primarySlots.slice(0, 6)) {
        if (!s || !isValidApiTarget(s.apiId)) continue;
        const apiId = String(s.apiId).trim();
        const isSpecial = apiId === SPECIAL_API_INSTANT_FAIL || apiId === SPECIAL_API_MANUAL;
        let pendingLimit = null;
        if (!isSpecial && s.pendingLimit !== undefined && s.pendingLimit !== null && String(s.pendingLimit).trim() !== '') {
          const limNum = Number(s.pendingLimit);
          if (!Number.isInteger(limNum) || limNum < 1 || limNum > 100000) {
            throw httpError('Pending Limit must be a positive whole number (1 - 100000) or left blank for unlimited.', 400);
          }
          pendingLimit = limNum;
        }
        primarySlots.push({ apiId, pendingLimit });
      }
    } else if (Array.isArray(input.primaryApiIds)) {
      primarySlots = input.primaryApiIds
        .map(String)
        .filter((id) => isValidApiTarget(id))
        .slice(0, 6)
        .map((id) => ({ apiId: id, pendingLimit: null }));
    }

    if (primarySlots.length === 0) {
      throw httpError('Primary API 1 is required.', 400);
    }

    const primaryApiIds = primarySlots.map((s) => s.apiId);
    const rehitApiTarget = input.rehitApiId && isValidApiTarget(String(input.rehitApiId))
      ? String(input.rehitApiId).trim()
      : null;
    const rehitApiId = rehitApiTarget && UUID_REGEX.test(rehitApiTarget) ? rehitApiTarget : null;
    const afterPendingApiTarget = input.afterPendingApiId && isValidApiTarget(String(input.afterPendingApiId))
      ? String(input.afterPendingApiId).trim()
      : null;

    return {
      userIds,
      operatorIds,
      circles,
      amountsSpec,
      routingType,
      primaryApiIds,
      primarySlots,
      rehitApiId,
      rehitApiTarget,
      afterPendingApiTarget,
    };
  }

  async function handleSaveGeneralRouting(request, response, input, admin, editId = null) {
    await ensureRoutingTable();
    const clean = validateRoutingInput(input);

    if (editId) {
      if (!UUID_REGEX.test(editId)) throw httpError('Invalid Routing ID.', 400);
      const upd = await db.query(
        `UPDATE admin_general_routings
         SET user_ids = $2::jsonb,
             operator_ids = $3::jsonb,
             circles = $4::jsonb,
             amounts_spec = $5,
             routing_type = $6,
             primary_api_ids = $7::jsonb,
             primary_api_configs = $8::jsonb,
             rehit_api_id = $9,
             rehit_api_target = $10,
             after_pending_api_target = $11,
             updated_at = now()
         WHERE id = $1
         RETURNING id`,
        [
          editId,
          JSON.stringify(clean.userIds),
          JSON.stringify(clean.operatorIds),
          JSON.stringify(clean.circles),
          clean.amountsSpec,
          clean.routingType,
          JSON.stringify(clean.primaryApiIds),
          JSON.stringify(clean.primarySlots),
          clean.rehitApiId,
          clean.rehitApiTarget,
          clean.afterPendingApiTarget,
        ],
      );
      if (!upd.rowCount) throw httpError('Routing rule not found.', 404);
      sendJson(response, 200, { ok: true, id: upd.rows[0].id, message: 'Routing updated successfully.' });
      return;
    }

    const ins = await db.query(
      `INSERT INTO admin_general_routings (
         user_ids, operator_ids, circles, amounts_spec, routing_type,
         primary_api_ids, primary_api_configs, rehit_api_id, rehit_api_target,
         after_pending_api_target, status, created_by
       ) VALUES ($1::jsonb, $2::jsonb, $3::jsonb, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, 'active', $11)
       RETURNING id`,
      [
        JSON.stringify(clean.userIds),
        JSON.stringify(clean.operatorIds),
        JSON.stringify(clean.circles),
        clean.amountsSpec,
        clean.routingType,
        JSON.stringify(clean.primaryApiIds),
        JSON.stringify(clean.primarySlots),
        clean.rehitApiId,
        clean.rehitApiTarget,
        clean.afterPendingApiTarget,
        admin.id,
      ],
    );
    sendJson(response, 201, { ok: true, id: ins.rows[0].id, message: 'Routing saved successfully.' });
  }

  async function handleUpdateGeneralRoutingStatus(request, response, ruleId, input) {
    await ensureRoutingTable();
    if (!UUID_REGEX.test(ruleId)) throw httpError('Invalid Routing ID.', 400);
    const status = String(input.status || '').trim().toLowerCase();
    if (!['active', 'inactive'].includes(status)) throw httpError('Invalid status value.', 400);
    const res = await db.query(
      'UPDATE admin_general_routings SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, status',
      [ruleId, status],
    );
    if (!res.rowCount) throw httpError('Routing rule not found.', 404);
    sendJson(response, 200, { ok: true, status: res.rows[0].status });
  }

  async function handleDeleteGeneralRouting(request, response, ruleId) {
    await ensureRoutingTable();
    if (!UUID_REGEX.test(ruleId)) throw httpError('Invalid Routing ID.', 400);
    const res = await db.query('DELETE FROM admin_general_routings WHERE id = $1 RETURNING id', [ruleId]);
    if (!res.rowCount) throw httpError('Routing rule not found.', 404);
    sendJson(response, 200, { ok: true, message: 'Routing deleted.' });
  }

  return {
    sendAdminGeneralRoutingsPage,
    handleSaveGeneralRouting,
    handleUpdateGeneralRoutingStatus,
    handleDeleteGeneralRouting,
  };
};

module.exports.parseAndValidateAmountsSpec = parseAndValidateAmountsSpec;
module.exports.doesAmountMatchSpec = doesAmountMatchSpec;
module.exports.buildExecutionSequenceFromRule = buildExecutionSequenceFromRule;
module.exports.buildExecutionPlanFromRule = buildExecutionPlanFromRule;
module.exports.normalizePrimarySlots = normalizePrimarySlots;
module.exports.SPECIAL_API_INSTANT_FAIL = SPECIAL_API_INSTANT_FAIL;
module.exports.SPECIAL_API_MANUAL = SPECIAL_API_MANUAL;
