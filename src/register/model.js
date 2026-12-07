import { authorizationResult, isPssrItem, storedPssrKeys } from '../engine/gate';
import { isClosedCategory, isoDay, temporaryStatus } from '../engine/watchdog';

/**
 * MOC Register model (pure). Turns JQL rows + cached PSSR summaries into table rows and KPIs.
 *
 * PSSR status = the cached SET of pssr-labelled subtask keys (labels are not in the parent's
 * `subtasks` field) × the LIVE status of each subtask from the parent's `subtasks` field.
 * So the register never shows a stale done-count even if a trigger was missed; the cache is
 * refreshed when its key set no longer matches the live subtask list (created / deleted items).
 */

export const CHANGE_TYPE_LABELS = Object.freeze({
  SETPOINT: 'Setpoint',
  EQUIPMENT: 'Equipment',
  EQUIPMENT_NOT_IN_KIND: 'Equipment',
  PROCEDURE: 'Procedure',
  TEMPORARY: 'Temporary',
  CHEMICAL: 'Chemical',
  CHEMICAL_MATERIAL: 'Chemical',
  CONTROL_LOGIC: 'Control logic',
});

export const RISK_ORDER = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH'];

/** Gate status buckets used for the filter and the table. */
export const GATE_STATUS = Object.freeze({
  NO_REVIEW: 'NO_REVIEW',
  AWAITING_SIGNOFF: 'AWAITING_SIGNOFF',
  PSSR_OPEN: 'PSSR_OPEN',
  READY: 'READY',
});

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** PSSR summary stored in KVS as gate:<KEY> (refreshed by the trigger and the register). */
export function summarizePssr(subtasks, now = new Date(), property = null) {
  const list = (Array.isArray(subtasks) ? subtasks : []).filter((s) => s && typeof s.key === 'string');
  const pssr = list.filter((s) => isPssrItem(s, property));
  const open = pssr.filter((s) => s.status?.category?.key !== 'done').map((s) => s.key);
  return {
    v: 1,
    subtaskKeys: list.map((s) => s.key),
    pssrKeys: pssr.map((s) => s.key),
    total: pssr.length,
    done: pssr.length - open.length,
    open,
    refreshedAt: now.toISOString(),
  };
}

const sameSet = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

/** True when the cached key set no longer matches the live subtask list. */
export function cacheIsStale(cache, liveSubtaskKeys) {
  const live = Array.isArray(liveSubtaskKeys) ? liveSubtaskKeys : [];
  const c = obj(cache);
  if (!c || !Array.isArray(c.subtaskKeys) || !Array.isArray(c.pssrKeys)) return live.length > 0;
  return !sameSet(c.subtaskKeys, live);
}

/**
 * One table row.
 * issue: { key, summary, labels[], statusName, statusCategory, subtasks: [{ key, category }], property }
 * A closed MOC (status category 'done') is never shown as an overdue temporary change.
 */
export function buildRow(issue, cache, { today = isoDay(), siteUrl = '' } = {}) {
  const p = obj(issue.property);
  const review = obj(p?.review);
  const intake = obj(p?.intake);
  const labels = Array.isArray(issue.labels) ? issue.labels : [];

  // Authorization gate: exactly the validator logic (gate.js).
  const auth = authorizationResult(p, labels);
  const required = review && Array.isArray(p.requiredApprovals) ? p.requiredApprovals.filter((r) => typeof r === 'string') : [];
  const approvals = obj(p?.approvals) ?? {};
  const signed = required.filter((r) => approvals[r] != null).length;

  // PSSR gate: cached pssr key set × live subtask status.
  const live = Array.isArray(issue.subtasks) ? issue.subtasks : [];
  // PSSR items = cached pssr-labelled keys ∪ keys stored by create-pssr-items (label removal cannot hide them).
  const pssrKeys = [...new Set([...(Array.isArray(cache?.pssrKeys) ? cache.pssrKeys : []), ...(storedPssrKeys(p) ?? [])])];
  const pssrLive = live.filter((s) => pssrKeys.includes(s.key));
  const pssrOpen = pssrLive.filter((s) => s.category !== 'done').map((s) => s.key);
  // Same rule as the PSSR validator: once reviewed, Done needs at least one PSSR item.
  const pssrMissing = !!review && pssrLive.length === 0;

  let gateStatus;
  if (!review) gateStatus = GATE_STATUS.NO_REVIEW;
  else if (auth.result !== true) gateStatus = GATE_STATUS.AWAITING_SIGNOFF;
  else if (pssrOpen.length > 0 || pssrMissing) gateStatus = GATE_STATUS.PSSR_OPEN;
  else gateStatus = GATE_STATUS.READY;

  const closed = isClosedCategory(issue.statusCategory);
  const temp = temporaryStatus(p, today, { closed });
  const riskLevel = review && RISK_ORDER.includes(p.riskLevel) ? p.riskLevel : null;

  return {
    key: issue.key,
    url: siteUrl ? `${siteUrl}/browse/${issue.key}` : `/browse/${issue.key}`,
    summary: typeof issue.summary === 'string' ? issue.summary.slice(0, 200) : '',
    status: issue.statusName ?? null,
    statusCategory: issue.statusCategory ?? null,
    changeType: intake?.changeType ? CHANGE_TYPE_LABELS[intake.changeType] ?? 'Other' : null,
    riskLevel,
    gateStatus,
    auth: { passes: auth.result === true, message: auth.result === true ? null : auth.result, stale: auth.stale === true },
    pssr: {
      total: pssrLive.length,
      done: pssrLive.length - pssrOpen.length,
      open: pssrOpen,
      missing: pssrMissing,
      passes: pssrOpen.length === 0 && !pssrMissing,
    },
    signOffs: { signed, required: required.length },
    temporary: temp.temporary
      ? {
          expiry: temp.expiry,
          closed,
          overdue: temp.overdue || (!closed && p?.overdue === true && temp.expiry == null),
          daysOverdue: temp.daysOverdue,
        }
      : null,
  };
}

/** KPIs over all rows (before filters). */
export function kpis(rows) {
  return {
    total: rows.length,
    highOrAbove: rows.filter((r) => r.riskLevel === 'HIGH' || r.riskLevel === 'VERY_HIGH').length,
    pendingSignOffs: rows.filter((r) => r.gateStatus === GATE_STATUS.AWAITING_SIGNOFF).length,
    overdueTemporary: rows.filter((r) => r.temporary?.overdue).length,
  };
}

/** Filters used by the UI (pure, so they are unit-tested). risk: 'ALL' | 'NONE' | level; gate: 'ALL' | GATE_STATUS. */
export function filterRows(rows, { risk = 'ALL', gate = 'ALL' } = {}) {
  return rows.filter(
    (r) =>
      (risk === 'ALL' || (risk === 'NONE' ? r.riskLevel == null : r.riskLevel === risk)) &&
      (gate === 'ALL' || r.gateStatus === gate)
  );
}

/** Admin page link from the Forge localId (ari:cloud:ecosystem::extension/{appId}/{envId}/static/{key}). */
export function setupUrlFrom(localId, siteUrl = '') {
  const m = typeof localId === 'string' ? localId.match(/extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//i) : null;
  // Fallback: Manage apps (lists every app's admin pages).
  return m ? `${siteUrl}/jira/settings/apps/${m[1]}/${m[2]}` : `${siteUrl}/plugins/servlet/upm`;
}
