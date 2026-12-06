/**
 * Gate status (pure). MUST mirror the two Jira workflow validator expressions exactly, so the
 * panel shows the same answer Jira will give on the transition. The validators read primary data
 * (the 'guideword' issue property and the subtasks); so does this function.
 *
 * ┌─ gate-authorization (Jira expression, "In Progress") ─────────┬─ computeGate (this file) ─────────────────────────────┐
 * │ let g = issue.properties['guideword'];                        │ const g = property                                    │
 * │ let missing = g?.review == null ? [] :                        │ missing = g?.review == null ? [] :                    │
 * │   (g.requiredApprovals ?? [])                                 │   (g.requiredApprovals ?? [])                         │
 * │     .filter(r => g.approvals?.[r] == null);                   │     .filter(r => g.approvals?.[r] == null)            │
 * │ g?.review == null                                             │ g?.review == null                                     │
 * │   ? 'Guideword: run the AI safety review before               │   → AUTH_NO_REVIEW (same text)                        │
 * │      implementation.'                                         │                                                       │
 * │   : missing.length > 0                                        │ missing.length > 0                                    │
 * │     ? `Guideword: missing sign-off from ${missing.join(', ')}`│   → `Guideword: missing sign-off from ${…}` (same)    │
 * │     : true                                                    │ else → true                                           │
 * ├─ gate-pssr (Jira expression, "Done") ─────────────────────────┼───────────────────────────────────────────────────────┤
 * │ let open = issue.subtasks.filter(s =>                         │ open = subtasks.filter(s =>                           │
 * │   s.labels.includes('pssr') &&                                │   labels(s).includes('pssr') &&                       │
 * │   s.status.category.key != 'done');                           │   s.status?.category?.key != 'done')                  │
 * │ open.length > 0                                               │ open.length > 0                                       │
 * │   ? `Guideword: ${open.length} PSSR item(s) still open:       │   → same text                                         │
 * │      ${open.map(s => s.key).join(', ')}`                      │                                                       │
 * │   : true                                                      │ else → true                                           │
 * └───────────────────────────────────────────────────────────────┴───────────────────────────────────────────────────────┘
 *
 * Subtasks use the Jira expression shape { key, labels: [], status: { category: { key } } }.
 * normalizeSubtask() converts a REST issue ({ key, fields: { labels, status: { statusCategory } } }).
 *
 * Where the JS cannot mirror Jira exactly (corrupt data that would make the Jira expression throw,
 * e.g. requiredApprovals is not a list), Jira blocks the transition with an evaluation error; this
 * function also blocks, with AUTH_INVALID, so it is never MORE permissive than Jira.
 */

export const AUTH_NO_REVIEW = 'Guideword: run the AI safety review before implementation.';
export const AUTH_INVALID = 'Guideword: the safety review data on this work item is invalid. Run the AI safety review again.';
export const PSSR_LABEL = 'pssr';

/** The two validator expressions, verbatim (also used by B6 for the manifest and parity tests). */
export const AUTHORIZATION_EXPRESSION = `let g = issue.properties['guideword'];
let missing = g?.review == null ? [] : (g.requiredApprovals ?? []).filter(r => g.approvals?.[r] == null);
g?.review == null
  ? 'Guideword: run the AI safety review before implementation.'
  : missing.length > 0
    ? \`Guideword: missing sign-off from \${missing.join(', ')}\`
    : true`;

export const PSSR_EXPRESSION = `let open = issue.subtasks.filter(s => s.labels.includes('pssr') && s.status.category.key != 'done');
open.length > 0
  ? \`Guideword: \${open.length} PSSR item(s) still open: \${open.map(s => s.key).join(', ')}\`
  : true`;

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

/** Result of the authorization expression: true or the message string. */
export function authorizationResult(property) {
  const g = property ?? null;
  if (g?.review == null) return { result: AUTH_NO_REVIEW, missing: [] };
  const required = g.requiredApprovals ?? [];
  if (!Array.isArray(required)) return { result: AUTH_INVALID, missing: [] };
  const approvals = g.approvals && typeof g.approvals === 'object' ? g.approvals : null;
  const missing = required.filter((r) => approvals?.[r] == null);
  return { result: missing.length > 0 ? `Guideword: missing sign-off from ${missing.join(', ')}` : true, missing };
}

/** Result of the PSSR expression: true or the message string. */
export function pssrResult(subtasks) {
  const list = (Array.isArray(subtasks) ? subtasks : []).filter((s) => s && typeof s === 'object');
  const open = list.filter((s) => {
    const labels = Array.isArray(s.labels) ? s.labels : [];
    return labels.includes(PSSR_LABEL) && s.status?.category?.key != 'done'; // eslint-disable-line eqeqeq
  });
  return {
    result: open.length > 0 ? `Guideword: ${open.length} PSSR item(s) still open: ${open.map((s) => s.key).join(', ')}` : true,
    open: open.map((s) => s.key),
  };
}

/**
 * computeGate(property, subtasks) → { authorizationReady, missingApprovals[], pssrOpen[], blockers[],
 *   authorization: true|message, pssr: true|message, pssrTotal, pssrDone }
 */
export function computeGate(property, subtasks) {
  const auth = authorizationResult(property);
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
