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

/**
 * planPssr(template, extras, existing) → { toCreate: [item], skipped: [{ title, key, reason }] }
 *  existing: [{ key, summary, labels? }] — the MOC's current subtasks (any label).
 */
export function planPssr(template, extras, existing) {
  const byTitle = new Map();
  for (const e of Array.isArray(existing) ? existing : []) {
    const k = normalizeTitle(e?.summary);
    if (k && !byTitle.has(k)) byTitle.set(k, e);
  }
  const seen = new Set();
  const toCreate = [];
  const skipped = [];
  const all = [
    ...(Array.isArray(template) ? template : []).map((i) => ({ ...i, source: 'template' })),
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
    } else {
      toCreate.push(item);
    }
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
