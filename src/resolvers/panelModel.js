import { computeGate, isPssrItem } from '../engine/gate.js';
import { LEVELS, isLevel, rank } from '../engine/risk.js';
import { CHANGE_TYPES, ruleFloor } from '../engine/rules.js';
import { extractTags, isTag, normalizeText } from '../engine/tags.js';

/**
 * Issue panel model (pure: no Forge imports, unit-tested).
 *
 *  - validateIntake()   : server-side intake validation (change type, tags, temporary + expiry ≤ 30 days)
 *  - applyIntake()      : merges a valid intake into the 'guideword' property
 *  - checkSignOff()     : who may sign which role (requester rule, role map, demo mode, each role once)
 *  - applySignOff()     : writes approvals[role] = { accountId, at }
 *  - validateProperty() : detects a corrupt 'guideword' property (panel error state)
 *  - buildPanelState()  : everything the panel renders, from one round-trip of data
 *
 * Identity (accountId) always comes from the Forge invocation context, never from the browser.
 */

export const MOC_LABEL = 'moc';
export const MAX_INTAKE_TAGS = 20;
export const TEMPORARY_MAX_DAYS = 30;

/** Long names some users and older docs use → engine value. */
const CHANGE_TYPE_ALIASES = Object.freeze({
  EQUIPMENT_NOT_IN_KIND: 'EQUIPMENT',
  CHEMICAL_MATERIAL: 'CHEMICAL',
});

export const ROLE_LABELS = Object.freeze({
  PROCESS_ENGINEER: 'Process engineer',
  OPERATIONS: 'Operations',
  EHS: 'EHS',
  PLANT_MANAGER: 'Plant manager',
});

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** 'YYYY-MM-DD' in UTC (server and panel both use UTC so the 30-day cap agrees). */
export const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** Whole days from `from` to `to` (both 'YYYY-MM-DD'); null when either is not a real date. */
export function daysBetween(from, to) {
  const a = parseDay(from);
  const b = parseDay(to);
  return a == null || b == null ? null : Math.round((b - a) / DAY_MS);
}

function parseDay(s) {
  const m = typeof s === 'string' ? DATE.exec(s) : null;
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isoDay(new Date(t)) === s ? t : null; // rejects 2026-02-31
}

export function addDays(day, n) {
  const t = parseDay(day);
  return t == null ? null : isoDay(new Date(t + n * DAY_MS));
}

export function normalizeChangeType(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const mapped = CHANGE_TYPE_ALIASES[v] ?? v;
  return CHANGE_TYPES.includes(mapped) ? mapped : null;
}

/** Tags detected in the work item text (the project key, e.g. GWS-6, is ignored). */
export function detectTags(summary, description, projectKey) {
  return extractTags(`${summary ?? ''}\n${description ?? ''}`, {
    ignorePrefixes: typeof projectKey === 'string' && projectKey ? [projectKey] : [],
  }).slice(0, MAX_INTAKE_TAGS);
}

/**
 * Intake tags from the stored property, keeping only well-formed tags (uppercased). The property
 * can be written by anyone with Edit permission through the REST API, so a stored tag must never
 * reach a CQL/JQL query unchecked.
 */
export function safeIntakeTags(property) {
  const list = property?.intake?.equipmentTags;
  return Array.isArray(list) ? list.filter((t) => isTag(t)).map((t) => t.toUpperCase()).slice(0, MAX_INTAKE_TAGS) : [];
}

// ---------------------------------------------------------------------------
// Intake
// ---------------------------------------------------------------------------

/**
 * validateIntake(input, { today }) → { ok: true, intake } | { ok: false, errors: { field: message } }
 * TEMPORARY change type always counts as temporary. Expiry is required when temporary,
 * must be today or later and at most 30 days from today (UTC).
 */
export function validateIntake(input, { today = isoDay() } = {}) {
  const errors = {};
  const i = obj(input) ?? {};

  const changeType = normalizeChangeType(i.changeType);
  if (!changeType) errors.changeType = 'Choose a change type.';

  let tags = [];
  if (i.equipmentTags != null && !Array.isArray(i.equipmentTags)) {
    errors.equipmentTags = 'Equipment tags must be a list.';
  } else {
    const raw = (i.equipmentTags ?? []).map((t) => (typeof t === 'string' ? normalizeText(t).trim() : ''));
    const bad = raw.filter((t) => !isTag(t));
    if (bad.length) {
      errors.equipmentTags = `Not an equipment tag: ${bad
        .slice(0, 3)
        .map((t) => `"${t.slice(0, 20)}"`)
        .join(', ')}. Use a tag such as C-201 or P-204A.`;
    }
    tags = [...new Set(raw.filter((t) => isTag(t)))];
    if (tags.length > MAX_INTAKE_TAGS) errors.equipmentTags = `Use at most ${MAX_INTAKE_TAGS} equipment tags.`;
  }

  const temporary = i.temporary === true || changeType === 'TEMPORARY';
  let temporaryExpiry = null;
  if (temporary) {
    const max = addDays(today, TEMPORARY_MAX_DAYS);
    const exp = typeof i.temporaryExpiry === 'string' ? i.temporaryExpiry.trim() : '';
    if (!exp) errors.temporaryExpiry = 'A temporary change needs an expiry date.';
    else if (parseDay(exp) == null) errors.temporaryExpiry = 'Enter the expiry date as YYYY-MM-DD.';
    else if (exp < today) errors.temporaryExpiry = 'The expiry date cannot be in the past. An expired change needs a new MOC.';
    else if (exp > max) errors.temporaryExpiry = `The expiry date must be within ${TEMPORARY_MAX_DAYS} days (on or before ${max}).`;
    else temporaryExpiry = exp;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, intake: { changeType, equipmentTags: tags, temporary, temporaryExpiry } };
}

const sameIntake = (a, b) =>
  !!a &&
  !!b &&
  a.changeType === b.changeType &&
  a.temporary === b.temporary &&
  (a.temporaryExpiry ?? null) === (b.temporaryExpiry ?? null) &&
  JSON.stringify(a.equipmentTags ?? []) === JSON.stringify(b.equipmentTags ?? []);

/**
 * New property after saving the intake. When a review already exists and the intake changed,
 * every sign-off is cleared (signers approved a different change) and the review is marked
 * with intakeChangedAt so the panel asks for a new review.
 */
export function applyIntake(previous, intake, { accountId = null, now = new Date() } = {}) {
  const prev = obj(previous) ?? {};
  const prevIntake = obj(prev.intake);
  const changed = !sameIntake(prevIntake, intake);
  const next = {
    ...prev,
    schemaVersion: 1,
    intake: { ...intake, confirmedAt: now.toISOString(), confirmedBy: accountId },
    temporaryExpiry: intake.temporaryExpiry ?? null,
  };
  let approvalsCleared = false;
  if (obj(prev.review) && changed) {
    next.review = { ...prev.review, intakeChangedAt: now.toISOString() };
    approvalsCleared = Object.keys(obj(prev.approvals) ?? {}).length > 0;
    next.approvals = {};
    next.approvalsNote = 'The intake changed after the review, so sign-offs were cleared. Run the AI safety review again.';
  }
  return { property: next, changed, approvalsCleared };
}

/**
 * Property for a work item that has just become an MOC (keeps anything already there).
 * requesterId (the reporter at that moment) is pinned once, so changing the Reporter field later
 * cannot turn the requester into an allowed signer.
 */
export function initialProperty(previous, detectedTags, requesterId = null) {
  const prev = obj(previous) ?? {};
  const pinned = typeof prev.requesterId === 'string' && prev.requesterId ? {} : typeof requesterId === 'string' && requesterId ? { requesterId } : {};
  if (obj(prev.intake)) return { ...prev, ...pinned, schemaVersion: 1 };
  return {
    ...prev,
    ...pinned,
    schemaVersion: 1,
    intake: { changeType: null, equipmentTags: (detectedTags ?? []).slice(0, MAX_INTAKE_TAGS), temporary: false, temporaryExpiry: null },
  };
}

/** Intake is complete when the change type is set and a temporary change has an expiry. */
export function intakeComplete(intake) {
  const i = obj(intake);
  if (!i || !CHANGE_TYPES.includes(i.changeType)) return false;
  const temporary = i.temporary === true || i.changeType === 'TEMPORARY';
  return !temporary || parseDay(i.temporaryExpiry) != null;
}

// ---------------------------------------------------------------------------
// Sign-off
// ---------------------------------------------------------------------------

export const SIGN_OFF_ERRORS = Object.freeze({
  NO_USER: 'Guideword could not tell who you are. Reload the page and try again.',
  NOT_MOC: 'This work item is not an MOC (label moc is missing).',
  NO_REVIEW: 'Run the AI safety review before anyone signs.',
  INVALID: 'The Guideword data on this work item is invalid. Run the AI safety review again.',
  NOT_REQUIRED: 'This role is not required for the current risk level.',
  ALREADY_SIGNED: 'This role has already signed.',
  SELF_APPROVAL: 'You raised this change, so you cannot sign it. Ask the person mapped to this role.',
  NOT_MAPPED: 'You are not mapped to this role. A Jira admin maps people to roles in Guideword setup.',
  NOT_MAPPED_ANYONE: 'Nobody is mapped to this role yet. A Jira admin maps people to roles in Guideword setup.',
  STALE: 'The review changed since you opened it. Refresh, read the new review, then sign.',
  INTAKE_CHANGED: 'The intake changed after the review. Run the AI safety review again before signing.',
  SCOPE_CHANGED: 'The change was edited after the review. Run the AI safety review again before signing.',
});

/**
 * checkSignOff({ property, role, accountId, requesterId, demoMode, roleMap, isMoc, seenReviewedAt })
 * → { ok: true } | { ok: false, code, error }
 * Demo mode lifts ONLY the requester rule and the role-map rule; everything else still applies.
 */
export function checkSignOff({ property, role, accountId, requesterId, demoMode, roleMap, isMoc = true, seenReviewedAt }) {
  const no = (code) => ({ ok: false, code, error: SIGN_OFF_ERRORS[code] });
  if (typeof accountId !== 'string' || !accountId) return no('NO_USER');
  if (!isMoc) return no('NOT_MOC');
  const p = obj(property);
  if (!p || !obj(p.review)) return no('NO_REVIEW');
  if (!validateProperty(p).ok) return no('INVALID');
  if (p.review.intakeChangedAt) return no('INTAKE_CHANGED');
  if (p.review.stale === true) return no('SCOPE_CHANGED');
  if (typeof role !== 'string' || !p.requiredApprovals.includes(role)) return no('NOT_REQUIRED');
  if (obj(p.approvals)?.[role] != null) return no('ALREADY_SIGNED');
  if (seenReviewedAt !== undefined && seenReviewedAt !== p.review.reviewedAt) return no('STALE');
  if (demoMode !== true) {
    // Requester = the current reporter AND the reporter pinned when the MOC was created.
    if ((requesterId && accountId === requesterId) || (typeof p.requesterId === 'string' && accountId === p.requesterId)) return no('SELF_APPROVAL');
    const mapped = obj(roleMap)?.[role] ?? null;
    if (!mapped) return no('NOT_MAPPED_ANYONE');
    if (mapped !== accountId) return no('NOT_MAPPED');
  }
  return { ok: true };
}

export function applySignOff(property, role, accountId, now = new Date()) {
  const p = obj(property) ?? {};
  return {
    ...p,
    approvals: { ...(obj(p.approvals) ?? {}), [role]: { accountId, at: now.toISOString() } },
    approvalsNote: null,
  };
}

// ---------------------------------------------------------------------------
// Property validation
// ---------------------------------------------------------------------------

const factor = (v) => Number.isInteger(v) && v >= 1 && v <= 5;

/** { ok, problems[] } — null/undefined (no property yet) is valid. */
export function validateProperty(value) {
  if (value == null) return { ok: true, problems: [] };
  const problems = [];
  const p = obj(value);
  if (!p) return { ok: false, problems: ['The Guideword data is not an object.'] };
  if (p.schemaVersion != null && p.schemaVersion !== 1) problems.push(`Unknown schemaVersion ${JSON.stringify(p.schemaVersion)}.`);
  if (p.intake != null) {
    const i = obj(p.intake);
    if (!i) problems.push('intake is not an object.');
    else {
      if (i.equipmentTags != null && !Array.isArray(i.equipmentTags)) problems.push('intake.equipmentTags is not a list.');
      if (i.changeType != null && !CHANGE_TYPES.includes(i.changeType)) problems.push(`Unknown change type ${JSON.stringify(i.changeType)}.`);
    }
  }
  if (p.review != null) {
    const r = obj(p.review);
    if (!r) problems.push('review is not an object.');
    else {
      if (!factor(r.severity) || !factor(r.likelihood)) problems.push('review severity/likelihood are not whole numbers 1–5.');
      if (!Array.isArray(r.hazards)) problems.push('review.hazards is not a list.');
      if (typeof r.reviewedAt !== 'string') problems.push('review.reviewedAt is missing.');
    }
    if (!isLevel(p.riskLevel)) problems.push('riskLevel is missing or unknown.');
    if (!Array.isArray(p.requiredApprovals) || p.requiredApprovals.some((x) => typeof x !== 'string')) {
      problems.push('requiredApprovals is not a list of roles.');
    }
  }
  if (p.approvals != null && !obj(p.approvals)) problems.push('approvals is not an object.');
  if (p.pssrKeys != null && (!Array.isArray(p.pssrKeys) || p.pssrKeys.some((k) => typeof k !== 'string'))) {
    problems.push('pssrKeys is not a list of work item keys.');
  }
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// Panel state
// ---------------------------------------------------------------------------

/** Status category → lozenge appearance in the panel. */
const categoryOf = (s) => s?.status?.category?.key ?? null;

/** Temporary-change banner data. closed: MOC in status category 'done' → never overdue. */
export function temporaryInfo(intake, property, today = isoDay(), closed = false) {
  const i = obj(intake) ?? {};
  const temporary = i.temporary === true || i.changeType === 'TEMPORARY';
  const expiry = typeof i.temporaryExpiry === 'string' ? i.temporaryExpiry : obj(property)?.temporaryExpiry ?? null;
  if (!temporary) return null;
  const daysLeft = expiry ? daysBetween(today, expiry) : null;
  const isClosed = closed === true;
  return { expiry, daysLeft, closed: isClosed, overdue: !isClosed && daysLeft != null && daysLeft < 0, missingExpiry: !expiry && !isClosed };
}

/**
 * buildPanelState(input) → the panel view model. input:
 *  issue: { key, summary, descriptionText, labels, projectKey, reporterId, site, statusCategory }
 *  property, subtasks (expression shape + summary/statusName), demoMode, roleMap, accountId,
 *  reliefPages: [{ title, labels, tagsMentioned }] | null, confluence: { ok, error } | null, today
 */
export function buildPanelState({
  issue,
  property,
  subtasks = [],
  demoMode = false,
  roleMap = {},
  accountId = null,
  reliefPages = null,
  confluence = null,
  today = isoDay(),
}) {
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  const isMoc = labels.includes(MOC_LABEL);
  const detectedTags = detectTags(issue?.summary, issue?.descriptionText, issue?.projectKey);
  const validity = validateProperty(property);
  const p = validity.ok ? obj(property) : null;
  const intake = obj(p?.intake);
  const review = obj(p?.review);
  const requesterId = issue?.reporterId ?? null;
  const isRequester = !!accountId && (accountId === requesterId || (typeof obj(property)?.requesterId === 'string' && accountId === obj(property).requesterId));

  let state;
  if (!isMoc) state = 'NOT_MOC';
  else if (!validity.ok) state = 'INVALID';
  else if (review) state = 'REVIEWED';
  else if (intakeComplete(intake)) state = 'READY';
  else state = 'INTAKE';

  // Tags for the intake form: confirmed intake tags, or what the text shows.
  const intakeTags = Array.isArray(intake?.equipmentTags) ? intake.equipmentTags.filter((t) => isTag(t)) : [];
  const formTags = intakeTags.length ? intakeTags : detectedTags;

  // Rule floor preview (before review) with the same inputs the server uses.
  const floorTags = [...new Set([...intakeTags, ...detectedTags])];
  const floorPreview =
    isMoc && validity.ok
      ? ruleFloor({
          changeType: intake?.changeType ?? null,
          tags: floorTags,
          text: `${issue?.summary ?? ''}\n${issue?.descriptionText ?? ''}`,
          temporary: intake?.temporary === true,
          contextPages: Array.isArray(reliefPages) ? reliefPages : [],
        })
      : null;

  const list = Array.isArray(subtasks) ? subtasks.filter((s) => s && typeof s === 'object') : [];
  const gate = computeGate(p, list, labels);
  const pssrItems = list
    .filter((s) => isPssrItem(s, p))
    .map((s) => ({ key: s.key, summary: s.summary ?? '', statusName: s.statusName ?? null, category: categoryOf(s) }));

  const required = review && Array.isArray(p.requiredApprovals) ? p.requiredApprovals : [];
  const approvals = obj(p?.approvals) ?? {};
  const signOffs = required.map((role) => {
    const signed = obj(approvals[role]);
    const check = signed
      ? { ok: false, code: 'ALREADY_SIGNED' }
      : checkSignOff({ property: p, role, accountId, requesterId, demoMode, roleMap, isMoc });
    return {
      role,
      label: ROLE_LABELS[role] ?? role,
      signed: signed ? { accountId: signed.accountId ?? null, at: signed.at ?? null } : null,
      canSign: check.ok === true,
      reason: check.ok ? null : SIGN_OFF_ERRORS[check.code] ?? null,
    };
  });

  const aiLevel = review?.aiRiskLevel;
  const finalLevel = p?.riskLevel ?? null;
  const floorRaised = !!review && isLevel(aiLevel) && isLevel(finalLevel) && rank(finalLevel) > rank(aiLevel);

  return {
    issueKey: issue?.key ?? null,
    summary: issue?.summary ?? '',
    site: issue?.site ?? null,
    state,
    isMoc,
    demoMode: demoMode === true,
    accountId,
    isRequester,
    detectedTags,
    intake: intake
      ? {
          changeType: intake.changeType ?? null,
          equipmentTags: formTags,
          temporary: intake.temporary === true || intake.changeType === 'TEMPORARY',
          temporaryExpiry: intake.temporaryExpiry ?? null,
          confirmed: typeof intake.confirmedAt === 'string',
        }
      : { changeType: null, equipmentTags: formTags, temporary: false, temporaryExpiry: null, confirmed: false },
    closed: issue?.statusCategory === 'done',
    temporary: isMoc ? temporaryInfo(intake, p, today, issue?.statusCategory === 'done') : null,
    floorPreview,
    review: review
      ? {
          severity: review.severity,
          likelihood: review.likelihood,
          score: review.score ?? review.severity * review.likelihood,
          aiRiskLevel: isLevel(aiLevel) ? aiLevel : null,
          ruleFloor: isLevel(review.ruleFloor) ? review.ruleFloor : 'LOW',
          floorReasons: Array.isArray(review.floorReasons) ? review.floorReasons : [],
          floorRaised,
          hazards: review.hazards,
          summary: typeof review.summary === 'string' ? review.summary : '',
          reviewedAt: review.reviewedAt,
          reviewCount: review.reviewCount ?? 1,
          intakeChangedAt: review.intakeChangedAt ?? null,
          stale: review.stale === true,
          staleAt: typeof review.staleAt === 'string' ? review.staleAt : null,
        }
      : null,
    reviewedAt: review?.reviewedAt ?? null,
    pssrUpdatedAt: typeof p?.pssrUpdatedAt === 'string' ? p.pssrUpdatedAt : null,
    riskLevel: review ? finalLevel : null,
    approvalsNote: typeof p?.approvalsNote === 'string' ? p.approvalsNote : null,
    signOffs,
    pssr: { items: pssrItems, done: gate.pssrDone, total: gate.pssrTotal },
    gate: {
      authorization: gate.authorization,
      pssr: gate.pssr,
      authorizationReady: gate.authorizationReady,
      pssrReady: gate.pssr === true,
      pssrMissing: gate.pssrMissing,
      stale: gate.stale,
    },
    health: {
      property: validity,
      confluence: confluence ?? { ok: true, checked: false },
    },
    levels: LEVELS,
  };
}
