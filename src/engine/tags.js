/**
 * Equipment tag extraction (pure, no Forge imports).
 *
 * extractTags(text, { ignorePrefixes }) → ['C-201', 'P-204A', 'P-204B', ...]
 *  - Tag shape: 1–4 letters, a hyphen, 2–5 digits, an optional single letter suffix (P-204A).
 *  - Slash variants expand: P-204A/B → P-204A, P-204B; PSV-205/206 → PSV-205, PSV-206.
 *  - Case-insensitive input, uppercase output, first-seen order, no duplicates.
 *  - Unicode dashes (‐ ‑ ‒ – — − － ﹣) and full-width characters are normalized first.
 *  - Ignored: dates (2026-12-06, DEC-2026), version numbers (v3.1, V-10.2), document and
 *    record IDs (SOP-201, INC-2023-014, NM-2025-003, API-520, ISO-9001) and any prefix the
 *    caller passes in `ignorePrefixes` (for example the Jira project key, so GWS-6 is skipped).
 *  - Detection (J-10) only accepts ISA-5.1-style plant prefixes: equipment letters (C, E, P, V …),
 *    instrument codes built from a measured-variable letter + function letters (TIC, FCV, LAH,
 *    PAHH, AT …) and safety devices (PSV, XV, ESD, GD …). Vendor model numbers such as TX-450 or
 *    SX-100, and any token right after "vendor", "model", "type", "part no." or "serial no."
 *    (optionally with one short word between, as in "Vendor C TX-450"), are not equipment.
 *  - isTag() (validating a tag a person typed) keeps the broad shape, so a plant can still add a
 *    tag with an unusual prefix by hand.
 */

export const MAX_INPUT_CHARS = 200_000;
export const MAX_TAGS = 40;

/** Prefixes that look like tags but are documents, standards, records or calendar words. */
export const DEFAULT_IGNORED_PREFIXES = Object.freeze([
  // documents / records used by plants
  'SOP', 'INC', 'NM', 'MOC', 'PSSR', 'HAZ', 'REV', 'VER', 'DOC', 'DWG', 'WO', 'PO', 'RFC', 'ID', 'REF', 'CVE',
  // standards bodies
  'API', 'ISO', 'IEC', 'ASME', 'ANSI', 'NFPA', 'OSHA', 'EN', 'DIN', 'BS', 'ASTM', 'CFR', 'IEEE',
  // calendar words
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'SEPT', 'OCT', 'NOV', 'DEC', 'FY', 'Q',
]);

/** Single- and two-letter equipment prefixes (ISA-5.1 / common P&ID practice). */
export const EQUIPMENT_PREFIXES = Object.freeze([
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'K', 'M', 'P', 'R', 'S', 'T', 'V',
  'AG', 'BL', 'CT', 'HX', 'TK', 'PK', 'ME',
]);

/** Safety devices, valves and systems that do not follow the variable + function pattern. */
export const SPECIAL_PREFIXES = Object.freeze([
  'PSV', 'PRV', 'TSV', 'PVSV', 'RD', 'BD', 'XV', 'XY', 'HV', 'MOV', 'SDV', 'BDV', 'ESD', 'ESDV', 'SIS', 'GD', 'FD', 'SD', 'CV',
]);

// ISA-5.1: first letter = measured variable, then function letters (indicator, controller, transmitter …).
const ISA_VARIABLES = 'AFLPTSHZWKEJDMQVY';
const ISA_FUNCTION = /^(?:[IR]?[CT]?V?|[IR]?C|I|R|T|E|G|Y|Q|S[HL]{0,2}|A[HL]{1,2}|[IR]?A?[HL]{0,2}|IC|IT|RC|CV|CR|IS|IA|ICV)$/;
const ISA_FUNCTION_CHARS = /^[ICRTVEGYQSAHL]{1,4}$/;

/** True when `prefix` (uppercase) looks like ISA-5.1 equipment, instrument or safety device. */
export function isPlantPrefix(prefix) {
  if (typeof prefix !== 'string' || !prefix) return false;
  if (EQUIPMENT_PREFIXES.includes(prefix) || SPECIAL_PREFIXES.includes(prefix)) return true;
  if (prefix.length < 2 || !ISA_VARIABLES.includes(prefix[0])) return false;
  const fn = prefix.slice(1);
  return ISA_FUNCTION_CHARS.test(fn) && ISA_FUNCTION.test(fn);
}

// A vendor model / part number context right before a token: "model SX-100", "Vendor C TX-450",
// "type: AB-12", "P/N 77-1", "part no. X-1". At most one short word (1–3 chars) in between.
const VENDOR_CONTEXT = /\b(?:VENDOR|MODEL|TYPE|MAKE|BRAND|PART(?:\s+(?:NO|NUMBER)\.?)?|P\/N|SERIAL(?:\s+(?:NO|NUMBER)\.?)?|SKU|CATALOG(?:UE)?(?:\s+NO\.?)?)\s*[:#.]?\s*(?:[A-Z0-9]{1,3}\s+)?$/;

const DASHES = /[‐-―−﹘﹣－]/g;

// Prefix, number, optional suffix, then any number of /B or /206 variants.
// Lookbehind: not glued to a previous word, number, hyphen, dot or underscore.
// Lookahead: not followed by more word characters, "-<digit>" (record IDs) or ".<digit>" (versions).
const TAG_RE =
  /(?<![A-Z0-9_\-.])([A-Z]{1,4})-(\d{2,5})([A-Z]?)((?:\/(?:[A-Z](?![A-Z0-9-])|\d{2,5}[A-Z]?(?![A-Z0-9-])))*)(?![A-Z0-9_]|-\d|\.\d)/g;

/** Uppercase, NFKC (full-width → ASCII), unify dashes. */
export function normalizeText(text) {
  if (text == null) return '';
  let s = typeof text === 'string' ? text : String(text);
  if (s.length > MAX_INPUT_CHARS) s = s.slice(0, MAX_INPUT_CHARS);
  return s.normalize('NFKC').replace(DASHES, '-').toUpperCase();
}

/** True when a string is exactly one valid tag (used to validate tags typed by humans). */
export function isTag(value) {
  if (typeof value !== 'string') return false;
  const tags = extractTags(value, { anyPrefix: true });
  return tags.length === 1 && tags[0] === normalizeText(value).trim();
}

export function extractTags(text, { ignorePrefixes = [], anyPrefix = false } = {}) {
  const s = normalizeText(text);
  if (!s) return [];
  const ignored = new Set([
    ...DEFAULT_IGNORED_PREFIXES,
    ...(Array.isArray(ignorePrefixes) ? ignorePrefixes : [])
      .filter((p) => typeof p === 'string')
      .map((p) => p.toUpperCase()),
  ]);

  const out = [];
  const seen = new Set();
  const add = (tag) => {
    if (!seen.has(tag) && out.length < MAX_TAGS) {
      seen.add(tag);
      out.push(tag);
    }
  };

  for (const m of s.matchAll(TAG_RE)) {
    const [, prefix, number, suffix, variants] = m;
    if (ignored.has(prefix)) continue;
    if (!anyPrefix) {
      if (!isPlantPrefix(prefix)) continue;
      if (VENDOR_CONTEXT.test(s.slice(Math.max(0, m.index - 40), m.index))) continue;
    }
    add(`${prefix}-${number}${suffix}`);
    if (!variants) continue;
    for (const v of variants.split('/').filter(Boolean)) {
      if (/^[A-Z]$/.test(v)) {
        // Letter variant only makes sense when the base tag had a letter suffix (P-204A/B).
        if (suffix) add(`${prefix}-${number}${v}`);
      } else {
        add(`${prefix}-${v}`);
      }
    }
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Leading letters of a tag: 'PSV-205' → 'PSV'. */
export const tagPrefix = (tag) => String(tag).split('-')[0].toUpperCase();

/**
 * Which of `tags` appear in `text` as whole tags (not as part of a longer tag)?
 * Unlike extractTags this has no cap, so it works on long pages. Order follows `tags`.
 */
export function findTags(text, tags) {
  const s = normalizeText(text);
  if (!s || !Array.isArray(tags)) return [];
  return [...new Set(tags.filter((t) => typeof t === 'string').map((t) => t.toUpperCase()))].filter((t) => {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Z0-9_\\-.])${esc}(?![A-Z0-9_]|-\\d)`).test(s);
  });
}
