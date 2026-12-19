/**
 * Validation of what the Rovo agent sends (pure).
 *
 * parseHazards(hazardsJson, { contextSources }) → { ok: true, hazards, warnings } | { ok: false, errors }
 *  - hazardsJson: a JSON string (```json fences allowed) holding an array of hazards
 *    (or { hazards: [...] }).
 *  - 1 to 8 hazards. guideword ∈ NO, MORE, LESS, AS WELL AS, PART OF, REVERSE, OTHER THAN.
 *  - Required: parameter, cause, consequence, safeguards[], sourceTitle, sourceUrl.
 *  - A sourceUrl that is not one of the context sources becomes 'engineering judgment' (the agent
 *    cannot invent citations). A matching URL is replaced by the canonical context URL and title.
 *  - Text is trimmed, control characters removed and lengths capped, so the issue property stays
 *    far below Jira's 32 KB property limit.
 */

export const GUIDEWORDS = Object.freeze(['NO', 'MORE', 'LESS', 'AS WELL AS', 'PART OF', 'REVERSE', 'OTHER THAN']);
export const ENGINEERING_JUDGMENT = 'engineering judgment';
export const MAX_HAZARDS = 8;
export const MAX_INPUT_CHARS = 60_000;
export const MAX_HAZARDS_BYTES = 20_000;
export const PROPERTY_LIMIT_BYTES = 32_768;
export const PROPERTY_BUDGET_BYTES = 24_000;

export const LIMITS = Object.freeze({
  parameter: 60,
  cause: 300,
  consequence: 300,
  safeguard: 100,
  safeguards: 6,
  sourceTitle: 150,
  sourceUrl: 500,
  summary: 1000,
});

const REQUIRED = ['guideword', 'parameter', 'cause', 'consequence', 'safeguards', 'sourceTitle', 'sourceUrl'];

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

export const byteLength = (value) =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value) ?? '').length;

/** Trim, drop control / bidi characters, collapse whitespace, cap length. */
export function cleanText(value, max) {
  const s = String(value).replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return { text: s, truncated: false };
  return { text: `${s.slice(0, max - 1).trimEnd()}…`, truncated: true };
}

export function normalizeGuideword(value) {
  if (typeof value !== 'string') return null;
  const g = value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return GUIDEWORDS.includes(g) ? g : null;
}

/** Normalized key used to compare URLs: lowercase host, no hash, no query, no trailing slash. */
export function urlKey(url) {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Confluence page id inside a URL (…/pages/12345/Title or ?pageId=12345). */
function pageIdOf(url) {
  try {
    const u = new URL(String(url).trim());
    const m = /\/pages\/(\d+)/.exec(u.pathname);
    return m ? `${u.host.toLowerCase()}#${m[1]}` : u.searchParams.get('pageId') ? `${u.host.toLowerCase()}#${u.searchParams.get('pageId')}` : null;
  } catch {
    return null;
  }
}

/** contextSources: array of URL strings or { url, title } objects → lookup maps. */
function buildSourceIndex(contextSources) {
  const byKey = new Map();
  const byPage = new Map();
  for (const src of Array.isArray(contextSources) ? contextSources : []) {
    const url = typeof src === 'string' ? src : src?.url;
    const title = typeof src === 'object' && src ? src.title : null;
    const key = url && urlKey(url);
    if (!key) continue;
    const entry = { url: String(url).trim(), title: typeof title === 'string' ? title : null };
    byKey.set(key, entry);
    const pid = pageIdOf(url);
    if (pid) byPage.set(pid, entry);
  }
  return { byKey, byPage };
}

/** Accepts a JSON string (optionally in ``` fences), an array, or { hazards: [...] }. */
function parseInput(input, errors) {
  let data = input;
  if (typeof input === 'string') {
    if (input.length > MAX_INPUT_CHARS) {
      errors.push(`hazardsJson is too long (${input.length} characters, max ${MAX_INPUT_CHARS}). Send at most ${MAX_HAZARDS} short hazards.`);
      return null;
    }
    const s = input.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    if (!s) {
      errors.push('hazardsJson is empty. Send a JSON array of hazards.');
      return null;
    }
    try {
      data = JSON.parse(s);
    } catch (e) {
      errors.push(`hazardsJson is not valid JSON (${e.message}). Send a JSON array of hazard objects.`);
      return null;
    }
  }
  if (data && !Array.isArray(data) && typeof data === 'object' && Array.isArray(data.hazards)) data = data.hazards;
  if (!Array.isArray(data)) {
    errors.push('hazardsJson must be a JSON array of hazard objects.');
    return null;
  }
  return data;
}

export function parseHazards(hazardsJson, { contextSources = [] } = {}) {
  const errors = [];
  const warnings = [];
  const list = parseInput(hazardsJson, errors);
  if (!list) return { ok: false, errors };

  if (list.length === 0) return { ok: false, errors: ['Send at least one hazard.'] };
  if (list.length > MAX_HAZARDS) {
    return { ok: false, errors: [`Too many hazards: ${list.length}. Send at most ${MAX_HAZARDS}; merge or drop the least important.`] };
  }

  const index = buildSourceIndex(contextSources);
  const hazards = [];

  list.forEach((raw, i) => {
    const n = `Hazard ${i + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${n}: must be an object with ${REQUIRED.join(', ')}.`);
      return;
    }
    const missing = REQUIRED.filter((k) => raw[k] == null || (typeof raw[k] === 'string' && raw[k].trim() === ''));
    if (missing.length) {
      errors.push(`${n}: missing ${missing.join(', ')}.`);
      return;
    }

    const guideword = normalizeGuideword(raw.guideword);
    if (!guideword) {
      errors.push(`${n}: guideword ${JSON.stringify(String(raw.guideword).slice(0, 40))} is not allowed. Use one of: ${GUIDEWORDS.join(', ')}.`);
      return;
    }

    const out = { guideword };
    for (const field of ['parameter', 'cause', 'consequence']) {
      if (typeof raw[field] !== 'string' && typeof raw[field] !== 'number') {
        errors.push(`${n}: ${field} must be text.`);
        return;
      }
      const c = cleanText(raw[field], LIMITS[field]);
      if (!c.text) {
        errors.push(`${n}: ${field} is empty.`);
        return;
      }
      if (c.truncated) warnings.push(`${n}: ${field} shortened to ${LIMITS[field]} characters.`);
      out[field] = c.text;
    }

    if (!Array.isArray(raw.safeguards)) {
      errors.push(`${n}: safeguards must be a list of short texts (use [] if there are none).`);
      return;
    }
    const safeguards = raw.safeguards
      .filter((s) => typeof s === 'string' || typeof s === 'number')
      .map((s) => cleanText(s, LIMITS.safeguard).text)
      .filter(Boolean);
    if (safeguards.length > LIMITS.safeguards) warnings.push(`${n}: only the first ${LIMITS.safeguards} safeguards kept.`);
    out.safeguards = [...new Set(safeguards)].slice(0, LIMITS.safeguards);

    // Citation: only URLs that were in the fetched context are allowed.
    const rawUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : '';
    const rawTitle = typeof raw.sourceTitle === 'string' ? raw.sourceTitle : String(raw.sourceTitle);
    const key = urlKey(rawUrl);
    const match = (key && index.byKey.get(key)) || (pageIdOf(rawUrl) && index.byPage.get(pageIdOf(rawUrl))) || null;
    if (match) {
      out.sourceUrl = match.url;
      out.sourceTitle = cleanText(match.title ?? rawTitle, LIMITS.sourceTitle).text;
    } else {
      if (rawUrl.toLowerCase() !== ENGINEERING_JUDGMENT) {
        warnings.push(`${n}: source ${JSON.stringify(rawUrl.slice(0, 80))} is not one of the fetched pages, so it is cited as engineering judgment.`);
      }
      out.sourceUrl = ENGINEERING_JUDGMENT;
      out.sourceTitle = 'Engineering judgment';
    }
    hazards.push(out);
  });

  if (errors.length) return { ok: false, errors };
  const bytes = byteLength(hazards);
  if (bytes > MAX_HAZARDS_BYTES) {
    return { ok: false, errors: [`Hazards are too large (${bytes} bytes, max ${MAX_HAZARDS_BYTES}). Shorten the texts.`] };
  }
  return { ok: true, hazards, warnings };
}

/** Summary text from the agent: required, cleaned, capped. */
export function cleanSummary(summary) {
  if (typeof summary !== 'string' || !summary.trim()) return { ok: false, error: 'summary is required (one short paragraph).' };
  const c = cleanText(summary, LIMITS.summary);
  return { ok: true, summary: c.text, truncated: c.truncated };
}

/** Final guard before writing the issue property. */
export function checkPropertySize(property) {
  const bytes = byteLength(property);
  return bytes <= PROPERTY_BUDGET_BYTES
    ? { ok: true, bytes }
    : { ok: false, bytes, error: `The review is too large to save (${bytes} bytes, budget ${PROPERTY_BUDGET_BYTES}). Shorten the hazards or summary.` };
}
