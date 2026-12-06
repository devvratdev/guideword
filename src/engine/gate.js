/**
 * Gate status (pure). MUST mirror the two Jira workflow validator expressions exactly, so the
 * panel, the register and the Rovo agent show the same answer Jira gives on the transition.
 * The validators read primary data (the 'guideword' issue property, labels and subtasks); so does
 * this file. The expressions below are copied VERBATIM into manifest.yml (a test enforces it).
 *
 * ┌─ gate-authorization (Jira expression; "In Progress" AND "Done") ─┬─ authorizationResult (this file) ─────────────────┐
 * │ let g = issue.properties['guideword'];                          │ g = property                                       │
 * │ let names = { PROCESS_ENGINEER: 'Process engineer', … };        │ ROLE_NAMES (same map)                              │
 * │ let missing = g?.review == null ? [] :                          │ missing = g?.review == null ? [] :                 │
 * │   (g.requiredApprovals ?? [])                                   │   (g.requiredApprovals ?? [])                      │
 * │     .filter(r => g.approvals?.[r] == null);                     │     .filter(r => g.approvals?.[r] == null)         │
 * │ g == null && !issue.labels.includes('moc')                      │ not an MOC (no property, no label 'moc')           │
 * │   ? true                                                        │   → true                                           │
 * │   : g?.review == null                                           │ g?.review == null                                  │
 * │     ? 'Guideword: run the AI safety review before …'            │   → AUTH_NO_REVIEW (same text)                     │
 * │     : missing.length > 0                                        │ missing.length > 0                                 │
 * │       ? `Guideword: missing sign-off from ${names…}. Sign …`    │   → same text (missingSignOffMessage)              │
 * │       : true                                                    │ else → true                                        │
 * ├─ gate-pssr (Jira expression; "Done") ───────────────────────────┼────────────────────────────────────────────────────┤
 * │ let open = issue.subtasks.filter(s =>                           │ open = subtasks.filter(s =>                        │
 * │   s.labels.includes('pssr') &&                                  │   labels(s).includes('pssr') &&                    │
 * │   s.status.category.key != 'done');                             │   s.status?.category?.key != 'done')               │
 * │ open.length > 0 ? `Guideword: ${n} PSSR item(s) still open: …`  │ same text (pssrOpenMessage)                        │
 * │   : true                                                        │ else → true                                        │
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
 * subtasks (1). Measured on the live site with expand=meta.complexity (see PROGRESS.md).
 *
 * Subtasks use the Jira expression shape { key, labels: [], status: { category: { key } } }.
 * normalizeSubtask() converts a REST issue ({ key, fields: { labels, status: { statusCategory } } }).
 *
 * Where the JS cannot mirror Jira exactly (corrupt data that would make the Jira expression throw,
 * e.g. requiredApprovals is not a list of strings), Jira blocks the transition with an evaluation
 * error; this file also blocks, with AUTH_INVALID, so it is never MORE permissive than Jira.
 */

export const AUTH_NO_REVIEW = 'Guideword: run the AI safety review before implementation.';
export const AUTH_INVALID = 'Guideword: the safety review data on this work item is invalid. Run the AI safety review again.';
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
    ? 'Guideword: run the AI safety review before implementation.'
    : missing.length > 0
      ? \`Guideword: missing sign-off from \${missing.map(r => names[r] ?? r).join(', ')}. Sign in the Guideword safety review panel.\`
      : true`;

export const PSSR_EXPRESSION = `let open = issue.subtasks.filter(s => s.labels.includes('pssr') && s.status.category.key != 'done');
open.length > 0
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
  const required = g.requiredApprovals ?? [];
  if (!Array.isArray(required) || required.some((r) => typeof r !== 'string')) return { result: AUTH_INVALID, missing: [] };
  const approvals = g.approvals && typeof g.approvals === 'object' ? g.approvals : null;
  const missing = required.filter((r) => approvals?.[r] == null);
  return { result: missing.length > 0 ? missingSignOffMessage(missing) : true, missing };
}

/** Result of the PSSR expression: true or the message string. */
export function pssrResult(subtasks) {
  const list = (Array.isArray(subtasks) ? subtasks : []).filter((s) => s && typeof s === 'object');
  const open = list.filter((s) => {
    const labels = Array.isArray(s.labels) ? s.labels : [];
    return labels.includes(PSSR_LABEL) && s.status?.category?.key != 'done'; // eslint-disable-line eqeqeq
  });
  return {
    result: open.length > 0 ? pssrOpenMessage(open.map((s) => s.key)) : true,
    open: open.map((s) => s.key),
  };
}

/**
 * computeGate(property, subtasks, labels?) → { authorizationReady, missingApprovals[], pssrOpen[], blockers[],
 *   authorization: true|message, pssr: true|message, pssrTotal, pssrDone }
 * `labels` (optional) = the MOC's own labels, only used for the "not an MOC" guard.
 */
export function computeGate(property, subtasks, labels) {
  const auth = authorizationResult(property, labels);
  const pssr = pssrResult(subtasks);
  const pssrItems = (Array.isArray(subtasks) ? subtasks : []).filter(
    (s) => s && Array.isArray(s.labels) && s.labels.includes(PSSR_LABEL)
  );
  const blockers = [auth.result, pssr.result].filter((r) => r !== true);
  return {
    authorizationReady: auth.result === true,
    missingApprovals: auth.missing,
    pssrOpen: pssr.open,
    blockers,
    authorization: auth.result,
    pssr: pssr.result,
    pssrTotal: pssrItems.length,
    pssrDone: pssrItems.length - pssr.open.length,
  };
}
