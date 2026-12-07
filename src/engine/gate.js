/**
 * Gate status (pure). MUST mirror the two Jira workflow validator expressions exactly, so the
 * panel, the register and the Rovo agent show the same answer Jira gives on the transition.
 * The validators read primary data (the 'guideword' issue property, labels and subtasks); so does
 * this file. The expressions below are copied VERBATIM into manifest.yml (a test enforces it).
 *
 * ┌─ gate-authorization (Jira expression; "In Progress" AND "Done") ─┬─ authorizationResult (this file) ─────────────────┐
 * │ let g = issue.properties['guideword'];                          │ g = property                                       │
 * │ let names = { PROCESS_ENGINEER: 'Process engineer', … };        │ ROLE_NAMES (same map)                              │
 * │ let missing = …filter(r => g.approvals?.[r] == null);           │ missing (same filter)                              │
 * │ g == null && !issue.labels.includes('moc') ? true               │ not an MOC (no property, no label 'moc') → true    │
 * │ : g?.review == null ? 'run the AI safety review …'              │ AUTH_NO_REVIEW (same text)                         │
 * │ : g?.review?.stale == true ? 'the change was edited …'          │ AUTH_STALE (same text; set by the scope trigger)   │
 * │ : missing.length > 0 ? `missing sign-off from …` : true         │ missingSignOffMessage / true                       │
 * ├─ gate-pssr (Jira expression; "Done") ───────────────────────────┼────────────────────────────────────────────────────┤
 * │ let keys = g?.pssrKeys ?? [];                                   │ storedPssrKeys(property)                           │
 * │ let items = issue.subtasks.filter(s =>                          │ isPssrItem(s, property): label 'pssr' OR key in    │
 * │   s.labels.includes('pssr') || keys.includes(s.key));           │   property.pssrKeys (label removal cannot hide it) │
 * │ let open = items.filter(s => s.status.category.key != 'done');  │ open (same filter)                                 │
 * │ g?.review != null && items.length == 0 ? 'PSSR checklist …'     │ PSSR_MISSING (same text)                           │
 * │ : open.length > 0 ? `${n} PSSR item(s) still open: …` : true    │ pssrOpenMessage / true                             │
 * └─────────────────────────────────────────────────────────────────┴────────────────────────────────────────────────────┘
 *
 * Why the "not an MOC" guard: the validators sit on a project workflow, which subtasks (PSSR items)
 * and ordinary work items may share. A work item with NO Guideword property AND NO label 'moc'
 * has never been an MOC, so the gate does not apply. Removing the label does not bypass the gate
 * once Guideword has written its property (intake, Make this an MOC, demo loader).
 *
 * Why gate-authorization also sits on "Done": business workflows often allow To Do → Done
 * directly; without it an MOC with no review (and so no PSSR items) could skip both gates.
 *
 * Expensive operations (limit 10): properties (1), labels (1, constant over lists),
 * subtasks (1); gate-pssr also reads properties (1). Measured on the live site with expand=meta.complexity (see PROGRESS.md).
 *
 * Subtasks use the Jira expression shape { key, labels: [], status: { category: { key } } }.
 * normalizeSubtask() converts a REST issue ({ key, fields: { labels, status: { statusCategory } } }).
 *
 * Where the JS cannot mirror Jira exactly (corrupt data that would make the Jira expression throw,
 * e.g. requiredApprovals is not a list of strings), Jira blocks the transition with an evaluation
 * error; this file also blocks, with AUTH_INVALID, so it is never MORE permissive than Jira.
 */

export const AUTH_NO_REVIEW = 'Guideword: run the AI safety review before this change can start or close.';
export const AUTH_STALE = 'Guideword: the change was edited after review. Re-run the AI safety review and sign-offs.';
export const AUTH_INVALID = 'Guideword: the safety review data on this work item is invalid. Run the AI safety review again.';
export const PSSR_MISSING = 'Guideword: PSSR checklist has not been created yet. Create PSSR items before Done.';
export const PSSR_INVALID = 'Guideword: the PSSR data on this work item is invalid. Run Create PSSR items again.';
export const PSSR_LABEL = 'pssr';
export const MOC_LABEL = 'moc';

/** Short role names used in validator messages (same map as in the expression). */
export const ROLE_NAMES = Object.freeze({
  PROCESS_ENGINEER: 'Process engineer',
  OPERATIONS: 'Operations',
  EHS: 'EHS',
  PLANT_MANAGER: 'Plant manager',
});

/** The two validator expressions, verbatim (manifest.yml carries the same text; a test enforces it). */
export const AUTHORIZATION_EXPRESSION = `let g = issue.properties['guideword'];
let names = { PROCESS_ENGINEER: 'Process engineer', OPERATIONS: 'Operations', EHS: 'EHS', PLANT_MANAGER: 'Plant manager' };
let missing = g?.review == null ? [] : (g.requiredApprovals ?? []).filter(r => g.approvals?.[r] == null);
g == null && !issue.labels.includes('moc')
  ? true
  : g?.review == null
    ? 'Guideword: run the AI safety review before this change can start or close.'
    : g?.review?.stale == true
      ? 'Guideword: the change was edited after review. Re-run the AI safety review and sign-offs.'
      : missing.length > 0
        ? \`Guideword: missing sign-off from \${missing.map(r => names[r] ?? r).join(', ')}. Sign in the Guideword safety review panel.\`
        : true`;

export const PSSR_EXPRESSION = `let g = issue.properties['guideword'];
let keys = g?.pssrKeys ?? [];
let items = issue.subtasks.filter(s => s.labels.includes('pssr') || keys.includes(s.key));
let open = items.filter(s => s.status.category.key != 'done');
g?.review != null && items.length == 0
  ? 'Guideword: PSSR checklist has not been created yet. Create PSSR items before Done.'
  : open.length > 0
    ? \`Guideword: \${open.length} PSSR item(s) still open: \${open.map(s => s.key).join(', ')}. Complete them before Done.\`
    : true`;

const roleName = (r) => (Object.prototype.hasOwnProperty.call(ROLE_NAMES, r) ? ROLE_NAMES[r] : r);

export const missingSignOffMessage = (missing) =>
  `Guideword: missing sign-off from ${missing.map(roleName).join(', ')}. Sign in the Guideword safety review panel.`;

export const pssrOpenMessage = (keys) =>
  `Guideword: ${keys.length} PSSR item(s) still open: ${keys.join(', ')}. Complete them before Done.`;

/** REST issue (search or subtasks with labels) → expression-shaped subtask. */
export function normalizeSubtask(issue) {
  if (!issue || typeof issue !== 'object') return null;
  if (issue.status?.category) return { key: issue.key, labels: issue.labels ?? [], status: issue.status };
  const f = issue.fields ?? {};
  return {
    key: issue.key,
    labels: Array.isArray(f.labels) ? f.labels : [],
    status: { category: { key: f.status?.statusCategory?.key ?? null } },
  };
}

/**
 * Result of the authorization expression: true or the message string.
 * `labels` = the work item's labels; when unknown (undefined) the item is treated as an MOC
 * (never more permissive than Jira).
 */
export function authorizationResult(property, labels) {
  const g = property ?? null;
  const labelList = Array.isArray(labels) ? labels : null;
  if (g == null && labelList && !labelList.includes(MOC_LABEL)) return { result: true, missing: [], notMoc: true };
  if (g?.review == null) return { result: AUTH_NO_REVIEW, missing: [] };
  if (g.review?.stale == true) return { result: AUTH_STALE, missing: [], stale: true }; // eslint-disable-line eqeqeq
  const required = g.requiredApprovals ?? [];
  if (!Array.isArray(required) || required.some((r) => typeof r !== 'string')) return { result: AUTH_INVALID, missing: [] };
  const approvals = g.approvals && typeof g.approvals === 'object' ? g.approvals : null;
  const missing = required.filter((r) => approvals?.[r] == null);
  return { result: missing.length > 0 ? missingSignOffMessage(missing) : true, missing };
}

/**
 * PSSR keys stored by create-pssr-items (property.pssrKeys). null = invalid (not a list of strings):
 * Jira would fail to evaluate the expression and block, so the JS blocks too.
 */
export function storedPssrKeys(property) {
  const keys = property?.pssrKeys;
  if (keys == null) return [];
  if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) return null;
  return keys;
}

/** True when a subtask is a PSSR item: labelled pssr OR listed in property.pssrKeys (label removal cannot hide it). */
export function isPssrItem(subtask, property) {
  if (!subtask || typeof subtask !== 'object') return false;
  const labels = Array.isArray(subtask.labels) ? subtask.labels : [];
  return labels.includes(PSSR_LABEL) || (storedPssrKeys(property) ?? []).includes(subtask.key);
}

/** Result of the PSSR expression: true or the message string. */
export function pssrResult(subtasks, property) {
  const g = property ?? null;
  const list = (Array.isArray(subtasks) ? subtasks : []).filter((s) => s && typeof s === 'object');
  const keys = storedPssrKeys(g);
  if (keys === null) return { result: PSSR_INVALID, open: [], items: [] };
  const items = list.filter((s) => isPssrItem(s, g));
  const open = items.filter((s) => s.status?.category?.key != 'done'); // eslint-disable-line eqeqeq
  let result = true;
  if (g?.review != null && items.length === 0) result = PSSR_MISSING;
  else if (open.length > 0) result = pssrOpenMessage(open.map((s) => s.key));
  return { result, open: open.map((s) => s.key), items: items.map((s) => s.key), missing: result === PSSR_MISSING };
}

/**
 * computeGate(property, subtasks, labels?) → { authorizationReady, missingApprovals[], pssrOpen[], blockers[],
 *   authorization: true|message, pssr: true|message, pssrKeys[], pssrMissing, stale, pssrTotal, pssrDone }
 * `labels` (optional) = the MOC's own labels, only used for the "not an MOC" guard.
 */
export function computeGate(property, subtasks, labels) {
  const auth = authorizationResult(property, labels);
  const pssr = pssrResult(subtasks, property);
  const blockers = [auth.result, pssr.result].filter((r) => r !== true);
  return {
    authorizationReady: auth.result === true,
    missingApprovals: auth.missing,
    pssrOpen: pssr.open,
    blockers,
    authorization: auth.result,
    pssr: pssr.result,
    pssrKeys: pssr.items,
    pssrMissing: pssr.missing === true,
    stale: auth.stale === true,
    pssrTotal: pssr.items.length,
    pssrDone: pssr.items.length - pssr.open.length,
  };
}
