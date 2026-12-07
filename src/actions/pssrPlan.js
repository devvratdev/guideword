import { cleanText } from '../engine/validate.js';

/**
 * PSSR planning (pure): template items + optional extra items from the agent, deduplicated by
 * normalized title against each other and against the MOC's existing subtasks.
 */

export const PSSR_LABEL = 'pssr';
export const MAX_EXTRA_ITEMS = 8;
export const MAX_TITLE = 120;
export const MAX_WHY = 300;

/** Lowercase, Unicode-normalized, punctuation and ellipses removed, single spaces. */
export function normalizeTitle(title) {
  return String(title ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/…/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * extraItemsJson (optional) → { ok, items: [{ title, why }], warnings } | { ok: false, error }
 * Accepts a JSON array of strings or of { title, why } objects (```json fences allowed).
 */
export function parseExtraItems(extraItemsJson) {
  if (extraItemsJson == null || (typeof extraItemsJson === 'string' && !extraItemsJson.trim())) {
    return { ok: true, items: [], warnings: [] };
  }
  let data = extraItemsJson;
  if (typeof data === 'string') {
    if (data.length > 20_000) return { ok: false, error: 'extraItemsJson is too long. Send at most 8 short items.' };
    const s = data.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      data = JSON.parse(s);
    } catch (e) {
      return { ok: false, error: `extraItemsJson is not valid JSON (${e.message}). Send a JSON array such as ["Check X", "Verify Y"].` };
    }
  }
  if (!Array.isArray(data)) return { ok: false, error: 'extraItemsJson must be a JSON array of strings or {"title","why"} objects.' };
  const warnings = [];
  if (data.length > MAX_EXTRA_ITEMS) warnings.push(`Only the first ${MAX_EXTRA_ITEMS} extra items were used.`);
  const items = [];
  for (const raw of data.slice(0, MAX_EXTRA_ITEMS)) {
    const title = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.title : null;
    if (typeof title !== 'string' || !title.trim()) {
      warnings.push('An extra item without a title was skipped.');
      continue;
    }
    const c = cleanText(title, MAX_TITLE);
    if (!c.text) continue;
    const why = raw && typeof raw === 'object' && typeof raw.why === 'string' ? cleanText(raw.why, MAX_WHY).text : '';
    items.push({ title: c.text, why: why || 'Added by the Guideword safety review for this change.', oshaRef: null });
  }
  return { ok: true, items, warnings };
}

/** AI-proposed extra items allowed per MOC in total (template items are not counted). */
export const MAX_EXTRAS_PER_MOC = 4;

// Words that change between rewordings of the same check ("Verify X" vs "Confirm X").
const FILLER = new Set(
  'a an the and or of for to in on at is are be with by from into as its it this that all any new confirm confirmed verify verified check checked ensure validate review reviewed perform complete completed carry out make sure'.split(
    ' '
  )
);

/** Content tokens of a title; equipment tags (FCV-207) stay one token. */
export function titleTokens(title) {
  return new Set(
    String(title ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/…/g, ' ')
      .replace(/[^\p{L}\p{N}-]+/gu, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^-+|-+$/g, ''))
      .filter((w) => w && !FILLER.has(w))
  );
}

/** Same check in other words: ≥ 75 % of the shorter title's content tokens appear in the other. */
export function isNearDuplicate(a, b) {
  const A = titleTokens(a);
  const B = titleTokens(b);
  const min = Math.min(A.size, B.size);
  if (min < 2) return false;
  let shared = 0;
  for (const t of A) if (B.has(t)) shared += 1;
  return shared / min >= 0.75;
}

/**
 * planPssr(template, extras, existing, { maxExtras }) → { toCreate: [item], skipped: [{ title, key, reason }] }
 *  existing: [{ key, summary, labels? }] — the MOC's current subtasks (any label).
 * Template items: exact (normalized) title match against existing subtasks.
 * Extra items: also skipped when they reword an existing/template/accepted item, and capped at
 * maxExtras per MOC in total, so repeated reviews cannot keep adding variations.
 */
export function planPssr(template, extras, existing, { maxExtras = MAX_EXTRAS_PER_MOC } = {}) {
  const existingList = (Array.isArray(existing) ? existing : []).filter((e) => e && typeof e === 'object');
  const templateList = Array.isArray(template) ? template : [];
  const byTitle = new Map();
  for (const e of existingList) {
    const k = normalizeTitle(e.summary);
    if (k && !byTitle.has(k)) byTitle.set(k, e);
  }
  const templateKeys = new Set(templateList.map((t) => normalizeTitle(t.title)));
  const existingExtras = existingList.filter(
    (e) => Array.isArray(e.labels) && e.labels.includes(PSSR_LABEL) && !templateKeys.has(normalizeTitle(e.summary))
  ).length;
  let room = Math.max(0, maxExtras - existingExtras);

  const seen = new Set();
  const accepted = [];
  const toCreate = [];
  const skipped = [];
  const all = [
    ...templateList.map((i) => ({ ...i, source: 'template' })),
    ...(Array.isArray(extras) ? extras : []).map((i) => ({ ...i, source: 'extra' })),
  ];
  for (const item of all) {
    const k = normalizeTitle(item.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const found = byTitle.get(k);
    if (found) {
      const labelled = Array.isArray(found.labels) ? found.labels.includes(PSSR_LABEL) : null;
      skipped.push({
        title: item.title,
        key: found.key,
        reason: labelled === false ? 'a subtask with this title exists but is not labelled pssr' : 'already exists',
      });
      continue;
    }
    if (item.source === 'extra') {
      const twin =
        existingList.find((e) => isNearDuplicate(item.title, e.summary)) ??
        [...templateList, ...accepted].find((t) => isNearDuplicate(item.title, t.title));
      if (twin) {
        skipped.push({ title: item.title, key: twin.key ?? null, reason: `same check as "${twin.summary ?? twin.title}"` });
        continue;
      }
      if (room <= 0) {
        skipped.push({ title: item.title, key: null, reason: `limit of ${maxExtras} extra PSSR items per MOC reached` });
        continue;
      }
      room -= 1;
    }
    accepted.push(item);
    toCreate.push(item);
  }
  return { toCreate, skipped };
}

/** The project's subtask issue type (from createmeta issuetypes). Prefers "Subtask"/"Sub-task". */
export function pickSubtaskType(issueTypes) {
  const subs = (Array.isArray(issueTypes) ? issueTypes : []).filter(
    (t) => t && (t.subtask === true || t.hierarchyLevel === -1)
  );
  return subs.find((t) => /^sub-?task$/i.test(String(t.name ?? '').trim())) ?? subs[0] ?? null;
}

/** ADF description for a PSSR subtask. */
export function pssrDescription(item, parentKey) {
  const content = [{ type: 'paragraph', content: [{ type: 'text', text: item.why }] }];
  if (item.oshaRef) {
    content.push({ type: 'paragraph', content: [{ type: 'text', text: `Reference: OSHA ${item.oshaRef}.` }] });
  }
  content.push({
    type: 'paragraph',
    content: [
      {
        type: 'text',
        text: `Pre-startup safety review item for ${parentKey}, created by Guideword. Close it only when the check is done and recorded.`,
        marks: [{ type: 'em' }],
      },
    ],
  });
  return { type: 'doc', version: 1, content };
}

/** Keys of the MOC's PSSR items after this run (stored + labelled + matched by title + created). */
export function collectPssrKeys({ stored, subtasks, skipped, created }) {
  const live = new Set((Array.isArray(subtasks) ? subtasks : []).map((s) => s?.key).filter(Boolean));
  const keys = [
    ...(Array.isArray(stored) ? stored.filter((k) => typeof k === 'string') : []),
    ...(Array.isArray(subtasks) ? subtasks : []).filter((s) => Array.isArray(s?.labels) && s.labels.includes(PSSR_LABEL)).map((s) => s.key),
    ...(Array.isArray(skipped) ? skipped : []).map((s) => s?.key).filter((k) => typeof k === 'string' && live.has(k)),
    ...(Array.isArray(created) ? created : []).map((c) => c?.key).filter(Boolean),
  ];
  return [...new Set(keys)].slice(0, 100);
}
