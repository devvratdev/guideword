import { extractTags, isTag } from '../engine/tags.js';

/**
 * Query building for find-lessons-learned (pure). Free text from the agent is reduced to safe
 * search terms (letters, digits, hyphens) so it can never break out of the CQL / JQL string.
 */

const STOP = new Set(
  'the and for with from that this into over under after before about what when where which while have has had was were are any all our your their there than then them they its not but can could would should will may might more less same past similar change changes changed incident incidents near miss misses lessons learned plant alpha unit'.split(
    ' '
  )
);

export const MAX_TERMS = 6;

/** Search terms: tags first (kept whole, e.g. PSV-205), then distinct words ≥ 3 letters. */
export function searchTerms(query, equipmentTag) {
  const text = String(query ?? '').slice(0, 500);
  const tags = [];
  const tag = typeof equipmentTag === 'string' ? equipmentTag.trim().toUpperCase() : '';
  if (tag && isTag(tag)) tags.push(tag);
  for (const t of extractTags(text)) if (!tags.includes(t)) tags.push(t);
  const words = [];
  for (const w of text
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .split(/\s+/)) {
    const lw = w.replace(/^-+|-+$/g, '').toLowerCase();
    if (lw.length < 3 || STOP.has(lw) || /^\d+$/.test(lw)) continue;
    if (tags.some((t) => t.toLowerCase() === lw)) continue;
    if (!words.includes(lw)) words.push(lw);
  }
  return { tags: tags.slice(0, MAX_TERMS), words: words.slice(0, Math.max(0, MAX_TERMS - Math.min(tags.length, MAX_TERMS))) };
}

const SPACE_KEY = /^[A-Za-z0-9~_-]{1,255}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;

/** Terms → `text ~ "\"PSV-205\"" OR text ~ "reboiler"` (shared by CQL and JQL). */
function textClause({ tags, words }) {
  return [...tags.map((t) => `text ~ "\\"${t}\\""`), ...words.map((w) => `text ~ "${w}"`)].join(' OR ');
}

/** CQL for one lessons-learned label (incident | near-miss) in the knowledge space. */
export function buildLessonsCql(terms, label, spaceKey) {
  const clause = textClause(terms);
  if (!clause) return null;
  const space = spaceKey && SPACE_KEY.test(spaceKey) ? ` AND space = "${spaceKey}"` : '';
  return `type = page${space} AND label = "${label}" AND (${clause})`;
}

/** JQL for past MOCs and incident work items. */
export function buildLessonsJql(terms, projectKey) {
  const clause = textClause(terms);
  if (!clause) return null;
  const project = projectKey && PROJECT_KEY.test(projectKey) ? `project = "${projectKey}" AND ` : '';
  return `${project}labels in ("moc", "incident", "near-miss") AND (${clause}) ORDER BY created DESC`;
}

/** Search excerpt → plain text (drops highlight markers and tags). */
export function cleanExcerpt(s, max = 400) {
  const plain = String(s ?? '')
    .replace(/@@@(end)?hl@@@/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}
