import { LEVELS, isLevel, maxLevel, rank } from './risk.js';
import { findTags, normalizeText, tagPrefix } from './tags.js';

/**
 * Deterministic rules (pure). The rule floor is the minimum risk level a change can have,
 * whatever the AI says: finalRisk = max(aiLevel, floor). Rules can only RAISE the floor, so
 * text inside a work item or a page can never lower it (prompt injection has nothing to grab).
 */

export const CHANGE_TYPES = Object.freeze([
  'SETPOINT',
  'EQUIPMENT',
  'PROCEDURE',
  'TEMPORARY',
  'CHEMICAL',
  'CONTROL_LOGIC',
]);

const RELIEF_PREFIXES = new Set(['PSV', 'PRV', 'RD', 'TSV', 'PVSV']);
const SIS_PREFIXES = new Set(['ESD', 'XV', 'SIS']);
const ALARM_PREFIXES = new Set(['LAH', 'LAL', 'PAH', 'PAL', 'TAH', 'TAL']);

const RELIEF_WORDS = /\b(RELIEF|RUPTURE[\s-]+DIS[CK]S?|BURSTING[\s-]+DIS[CK]S?|SAFETY[\s-]+VALVES?)\b/;
const SIS_WORDS = /\b(INTERLOCKS?|TRIPS?|TRIPPED|TRIPPING|ESD|EMERGENCY[\s-]+SHUT[\s-]*DOWN|SAFETY[\s-]+INSTRUMENTED)\b/;
const CHEMICAL_WORDS =
  /\b(CHEMICALS?|SOLVENTS?|CATALYSTS?|ADDITIVES?|INHIBITORS?|MATERIALS?[\s-]+OF[\s-]+CONSTRUCTION|METALLURGY|ELASTOMERS?|SUPPLIER[\s-]+GRADE|FEEDSTOCK)\b/;
const TEMPORARY_WORDS = /\b(TEMPORARY|TEMPORARILY|JUMPERS?|HOSE[\s-]+BYPASS)\b/;

export const RELIEF_BASIS_LABEL = 'relief-basis';

const listJoin = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const cleanTitle = (t) => String(t ?? 'relief sizing basis').replace(/\s+/g, ' ').trim().slice(0, 120);

/**
 * Which of `tags` does a context page mention? Uses page.tagsMentioned when the context engine
 * computed it from the full page body, otherwise scans title + excerpt.
 */
export function pageMentions(page, tags) {
  if (Array.isArray(page?.tagsMentioned)) {
    const set = new Set(page.tagsMentioned.map((t) => String(t).toUpperCase()));
    return tags.filter((t) => set.has(t));
  }
  return findTags(`${page?.title ?? ''}\n${page?.excerpt ?? ''}`, tags);
}

/**
 * ruleFloor({ changeType, tags, text, temporary, contextPages }) → { floor, reasons[] }
 * floor is always one of LOW, MEDIUM, HIGH, VERY_HIGH (LOW when no rule fires).
 */
export function ruleFloor({ changeType, tags, text, temporary, contextPages } = {}) {
  const tagList = [...new Set((Array.isArray(tags) ? tags : []).filter((t) => typeof t === 'string').map((t) => t.toUpperCase()))];
  const type = typeof changeType === 'string' ? changeType.toUpperCase() : null;
  const body = normalizeText(text);
  const pages = Array.isArray(contextPages) ? contextPages.filter((p) => p && typeof p === 'object') : [];

  let floor = 'LOW';
  const reasons = [];
  const raise = (lvl, reason) => {
    floor = maxLevel(floor, lvl);
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  // 1. Relief devices by tag or by words in the change.
  const reliefTags = tagList.filter((t) => RELIEF_PREFIXES.has(tagPrefix(t)));
  if (reliefTags.length) raise('HIGH', `${listJoin(reliefTags)} ${reliefTags.length > 1 ? 'are relief devices' : 'is a relief device'}`);
  const reliefWord = RELIEF_WORDS.exec(body);
  if (reliefWord) raise('HIGH', `The change mentions "${reliefWord[1].toLowerCase()}"`);

  // 2. A relief sizing basis page that mentions one of the change's tags.
  for (const page of pages) {
    const labels = Array.isArray(page.labels) ? page.labels.map((l) => String(l).toLowerCase()) : [];
    if (!labels.includes(RELIEF_BASIS_LABEL)) continue;
    const hit = pageMentions(page, tagList);
    if (hit.length) {
      raise('HIGH', `${listJoin(hit)} ${hit.length > 1 ? 'are' : 'is'} in the ${cleanTitle(page.title)}`);
    }
  }

  // 3. Interlocks, trips and safety instrumented systems.
  const sisTags = tagList.filter((t) => SIS_PREFIXES.has(tagPrefix(t)));
  if (sisTags.length) raise('HIGH', `${listJoin(sisTags)} ${sisTags.length > 1 ? 'are' : 'is'} part of a trip or interlock`);
  const sisWord = SIS_WORDS.exec(body);
  if (sisWord) raise('HIGH', `The change mentions "${sisWord[1].toLowerCase()}" (interlock or trip)`);

  // 4. At least MEDIUM: temporary changes, alarms, not-in-kind equipment, chemicals and materials.
  if (temporary === true || type === 'TEMPORARY' || TEMPORARY_WORDS.test(body)) {
    raise('MEDIUM', 'Temporary change');
  }
  const alarmTags = tagList.filter((t) => ALARM_PREFIXES.has(tagPrefix(t)));
  if (alarmTags.length) raise('MEDIUM', `${listJoin(alarmTags)} ${alarmTags.length > 1 ? 'are alarms' : 'is an alarm'}`);
  // J-11: equipment that is not a replacement in kind (different vendor, model, material or rating).
  if (type === 'EQUIPMENT') raise('MEDIUM', 'Equipment change that is not a replacement in kind (different model, material or rating)');
  if (type === 'CHEMICAL') raise('MEDIUM', 'Chemical or material change');
  else {
    const chem = CHEMICAL_WORDS.exec(body);
    if (chem) raise('MEDIUM', `Chemical or material change (mentions "${chem[1].toLowerCase()}")`);
  }

  return { floor, reasons };
}

/** AI can raise the risk, never lower it below the floor. Unknown AI level → floor. */
export function finalRisk(aiLevel, floor) {
  const f = isLevel(floor) ? floor : 'LOW';
  return isLevel(aiLevel) ? maxLevel(aiLevel, f) : f;
}

/** Sign-offs by risk level (Plant Alpha MOC Procedure v3, section 4). */
const APPROVERS = Object.freeze({
  LOW: ['PROCESS_ENGINEER'],
  MEDIUM: ['PROCESS_ENGINEER', 'OPERATIONS'],
  HIGH: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'],
  VERY_HIGH: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS', 'PLANT_MANAGER'],
});

export function requiredApprovers(lvl) {
  rank(lvl); // throws a clear error on unknown levels
  return [...APPROVERS[lvl]];
}

/**
 * When a new review changes the risk level: keep sign-offs if the level stayed the same or fell,
 * clear them all if it rose (signers approved a lower-risk change). Also drops approvals for roles
 * that are no longer required.
 */
export function reconcileApprovals(previousLevel, newLevel, approvals) {
  const current = approvals && typeof approvals === 'object' && !Array.isArray(approvals) ? approvals : {};
  const required = requiredApprovers(newLevel);
  if (isLevel(previousLevel) && rank(newLevel) > rank(previousLevel) && Object.keys(current).length > 0) {
    return {
      approvals: {},
      cleared: true,
      reason: `Risk rose from ${previousLevel} to ${newLevel}, so earlier sign-offs were cleared and must be given again.`,
    };
  }
  const kept = Object.fromEntries(Object.entries(current).filter(([role]) => required.includes(role)));
  return { approvals: kept, cleared: false, reason: null };
}

// ---------------------------------------------------------------------------
// PSSR template (OSHA 29 CFR 1910.119)
// ---------------------------------------------------------------------------
const REF = {
  training: '29 CFR 1910.119(l)(3)',
  psi: '29 CFR 1910.119(l)(4)',
  procedures: '29 CFR 1910.119(l)(5)',
  prestartup: '29 CFR 1910.119(i)(2)',
};

const MAX_TITLE = 120;
const short = (s) => (s.length > MAX_TITLE ? `${s.slice(0, MAX_TITLE - 1)}…` : s);
const tagText = (tags, max = 4) =>
  tags.length === 0 ? 'the changed equipment' : tags.length > max ? `${tags.slice(0, max).join(', ')} +${tags.length - max} more` : tags.join(', ');

/**
 * pssrTemplate(changeType, tags, { reliefBasis }) → [{ title, why, oshaRef }]
 * Four core items for every change plus change-type and tag specific items. Titles are unique.
 */
export function pssrTemplate(changeType, tags, { reliefBasis = false } = {}) {
  const type = typeof changeType === 'string' ? changeType.toUpperCase() : null;
  const t = [...new Set((Array.isArray(tags) ? tags : []).filter((x) => typeof x === 'string').map((x) => x.toUpperCase()))];
  const on = tagText(t);
  const items = [
    {
      title: `Pre-startup check: ${on} built and set as approved`,
      why: 'Confirm construction, equipment and settings match the approved design before the change goes into service.',
      oshaRef: REF.prestartup,
    },
    {
      title: `Update process safety information for ${on}`,
      why: 'P&IDs, data sheets, setpoint lists and design limits must show the change.',
      oshaRef: REF.psi,
    },
    {
      title: `Update operating procedures affected by the change to ${on}`,
      why: 'SOPs for startup, normal operation, shutdown and upsets must match the new condition.',
      oshaRef: REF.procedures,
    },
    {
      title: `Train affected operators and maintenance staff on the change to ${on}`,
      why: 'Employees must be informed of and trained in the change before startup.',
      oshaRef: REF.training,
    },
  ];

  const alarms = t.filter((x) => ALARM_PREFIXES.has(tagPrefix(x)));
  const relief = t.filter((x) => RELIEF_PREFIXES.has(tagPrefix(x)));
  const sis = t.filter((x) => SIS_PREFIXES.has(tagPrefix(x)));

  if (reliefBasis || relief.length) {
    items.push({
      title: `Re-evaluate the relief sizing basis${relief.length ? ` for ${relief.join(', ')}` : ''} and update it`,
      why: 'The change can raise the relief load; a qualified engineer must confirm relief capacity before startup.',
      oshaRef: REF.psi,
    });
  }
  if (alarms.length) {
    items.push({
      title: `Update the alarm and trip register for ${alarms.join(', ')}`,
      why: 'New setpoints, response times and operator actions must be in the register.',
      oshaRef: REF.psi,
    });
  }
  if (sis.length || type === 'CONTROL_LOGIC') {
    items.push({
      title: `Function-test the changed trip, interlock or control loop${sis.length ? ` (${sis.join(', ')})` : ''}`,
      why: 'Prove the logic works as designed before the unit relies on it.',
      oshaRef: REF.prestartup,
    });
  }
  if (type === 'TEMPORARY') {
    items.push(
      {
        title: 'Confirm the expiry date and removal plan for the temporary change',
        why: 'Temporary changes must be removed or made permanent through a new MOC before they expire (max 30 days).',
        oshaRef: REF.prestartup,
      },
      {
        title: 'Confirm temporary equipment is rated for full process conditions and inspected every shift',
        why: 'Temporary hoses, jumpers and bypasses fail when they are under-rated or not inspected.',
        oshaRef: REF.prestartup,
      }
    );
  }
  if (type === 'EQUIPMENT') {
    items.push({
      title: `Confirm ${on} matches the specification (model, materials, rating)`,
      why: 'Anything that is not a replacement in kind must be checked against the design specification.',
      oshaRef: REF.prestartup,
    });
  }
  if (type === 'CHEMICAL') {
    items.push({
      title: 'Update safety data sheets and the chemical inventory',
      why: 'New chemicals or grades change hazard information and compatibility.',
      oshaRef: REF.psi,
    });
  }

  const seen = new Set();
  return items
    .map((i) => ({ ...i, title: short(i.title) }))
    .filter((i) => {
      const k = i.title.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export { LEVELS };
