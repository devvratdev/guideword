import { createHash } from 'node:crypto';

/**
 * Change scope fingerprint (pure; node:crypto only, no Forge imports).
 *
 * save-safety-review stores scopeHash(summary, description) on the review. When the MOC's summary
 * or description is edited later, the scope trigger recomputes it; a different hash means the
 * people signed a different change, so the review is marked stale and the sign-offs are cleared
 * (MOC practice: a scope change after approval needs a new review).
 *
 * Normalization ignores what does not change the meaning: Unicode form, letter case and
 * whitespace. Any other edit (a number, a tag, a word) changes the hash.
 */

export const SCOPE_HASH_VERSION = 'v1';

export function normalizeScopeText(text) {
  if (text == null) return '';
  return String(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** 'v1:' + first 32 hex characters of SHA-256(normalized summary + '\n' + normalized description). */
export function scopeHash(summary, descriptionText) {
  const digest = createHash('sha256')
    .update(`${normalizeScopeText(summary)}\n${normalizeScopeText(descriptionText)}`, 'utf8')
    .digest('hex');
  return `${SCOPE_HASH_VERSION}:${digest.slice(0, 32)}`;
}

/** Jira changelog fields that define the change scope. */
export const SCOPE_FIELDS = Object.freeze(['summary', 'description']);

/** Pure: does this avi:jira:updated:issue event edit the summary or description of a non-subtask? */
export function scopeFieldsChanged(event) {
  const fields = event?.issue?.fields ?? {};
  if (fields.issuetype?.subtask === true) return false;
  const items = Array.isArray(event?.changelog?.items) ? event.changelog.items : [];
  return items.some((i) => SCOPE_FIELDS.includes(i?.fieldId ?? i?.field));
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/**
 * decideScopeChange(property, currentHash) → { stale: false, reason } | { stale: true, next, clearedRoles }
 * Marks the review stale and clears every sign-off when the scope hash no longer matches.
 * Reviews saved before scopeHash existed (no hash) are treated as changed: the changelog already
 * says the summary or description was edited, and being conservative is the safe default.
 */
export function decideScopeChange(property, currentHash, { now = new Date() } = {}) {
  const p = obj(property);
  const review = obj(p?.review);
  if (!review) return { stale: false, reason: 'no review' };
  if (review.stale === true) return { stale: false, reason: 'already stale' };
  if (typeof review.scopeHash === 'string' && review.scopeHash === currentHash) return { stale: false, reason: 'scope unchanged' };
  const clearedRoles = Object.keys(obj(p.approvals) ?? {}).filter((r) => p.approvals[r] != null);
  return {
    stale: true,
    clearedRoles,
    next: {
      ...p,
      review: { ...review, stale: true, staleAt: now.toISOString(), staleScopeHash: currentHash },
      approvals: {},
      approvalsNote: 'The change was edited after the review, so sign-offs were cleared. Run the AI safety review again.',
    },
  };
}
