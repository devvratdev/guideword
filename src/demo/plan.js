/**
 * Pure planning helpers for the demo loader and reset (no Forge imports → unit-testable).
 *
 * The loader runs in small batches that the setup page calls one after another, so each
 * resolver call stays far inside the Forge function time limit and rate limits. KVS holds
 * the list of everything we created (`demo:state`), which makes every batch idempotent:
 * an item that is already recorded is never created again, and reset only deletes what is
 * recorded.
 */

/** Max items per resolver call. A page = create + labels (2 requests); an issue = create + property (2). */
export const LOAD_BATCH = Object.freeze({ confluence: 3, jira: 4 });
export const RESET_BATCH = 4;

/**
 * Ordered list of everything the demo plant consists of.
 * @param {string[]} pageKeys  keys of the 12 Confluence pages
 * @param {string[]} mocKeys   keys of the 4 MOC work items (MOC-1 … MOC-4)
 */
export function planItems(pageKeys, mocKeys) {
  return [
    { kind: 'parent', key: 'parent' },
    ...pageKeys.map((key) => ({ kind: 'page', key })),
    ...mocKeys.map((key) => ({ kind: 'issue', key })),
  ];
}

/** True when the item is already recorded as created in `state`. */
export function isDone(state, item) {
  if (!state) return false;
  if (item.kind === 'parent') return Boolean(state.parentPageId);
  if (item.kind === 'page') return Boolean(state.pages?.[item.key]);
  return Boolean(state.issues?.[item.key]);
}

const group = (item) => (item.kind === 'issue' ? 'jira' : 'confluence');

/**
 * The next batch to create: the first missing items of the same product, up to the batch size.
 * Returns [] when everything is created.
 */
export function nextLoadBatch(state, items) {
  const missing = items.filter((item) => !isDone(state, item));
  if (missing.length === 0) return [];
  const g = group(missing[0]);
  const batch = [];
  for (const item of missing) {
    if (group(item) !== g || batch.length >= LOAD_BATCH[g]) break;
    batch.push(item);
  }
  return batch;
}

/** { done, total } for the progress bar. */
export function loadProgress(state, items) {
  const done = items.filter((item) => isDone(state, item)).length;
  return { done, total: items.length };
}

/**
 * Everything recorded in `state`, in safe deletion order:
 * work items first, then child pages, then the parent page last.
 */
export function recordedItems(state) {
  if (!state) return [];
  const issues = Object.entries(state.issues ?? {})
    .filter(([, issueKey]) => issueKey)
    .map(([key, issueKey]) => ({ kind: 'issue', key, id: issueKey }));
  const pages = Object.entries(state.pages ?? {})
    .filter(([, id]) => id)
    .map(([key, id]) => ({ kind: 'page', key, id }));
  const parent = state.parentPageId ? [{ kind: 'parent', key: 'parent', id: state.parentPageId }] : [];
  return [...issues, ...pages, ...parent];
}

/**
 * The next batch to delete. The parent page is only deleted alone and only once all its
 * recorded children are gone, so a partial failure never orphans our pages.
 */
export function nextResetBatch(state) {
  const items = recordedItems(state);
  const children = items.filter((i) => i.kind !== 'parent');
  if (children.length > 0) {
    const g = group(children[0]);
    return children.filter((i) => group(i) === g).slice(0, RESET_BATCH);
  }
  return items.slice(0, 1);
}

/** Removes one created item from the state (immutable). */
export function withoutItem(state, item) {
  const next = { ...state, pages: { ...(state.pages ?? {}) }, issues: { ...(state.issues ?? {}) } };
  if (item.kind === 'parent') next.parentPageId = null;
  else if (item.kind === 'page') delete next.pages[item.key];
  else delete next.issues[item.key];
  return next;
}

/** True when nothing recorded is left. */
export function isEmpty(state) {
  return recordedItems(state).length === 0;
}

/** Jira issue type for the MOCs: prefer Task, then any standard (non-subtask, level 0) type. */
export function pickIssueType(issueTypes) {
  const standard = (issueTypes ?? []).filter(
    (t) => t && !t.subtask && (t.hierarchyLevel === undefined || t.hierarchyLevel === 0)
  );
  return (
    standard.find((t) => /^task$/i.test(t.name)) ??
    standard.find((t) => /^story$/i.test(t.name)) ??
    standard[0] ??
    null
  );
}

/** Human label for Jira's project `style`. */
export function projectStyleLabel(style) {
  if (style === 'classic') return 'Company-managed';
  if (style === 'next-gen') return 'Team-managed';
  return 'Unknown';
}
