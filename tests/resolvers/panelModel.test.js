import { describe, expect, it } from 'vitest';
import {
  SIGN_OFF_ERRORS,
  addDays,
  applyIntake,
  applySignOff,
  buildPanelState,
  checkSignOff,
  daysBetween,
  detectTags,
  initialProperty,
  intakeComplete,
  normalizeChangeType,
  safeIntakeTags,
  temporaryInfo,
  validateIntake,
  validateProperty,
} from '../../src/resolvers/panelModel.js';

const REQUESTER = 'acc-requester';
const ENGINEER = 'acc-engineer';
const OPS = 'acc-ops';
const EHS = 'acc-ehs';
const ROLE_MAP = { PROCESS_ENGINEER: ENGINEER, OPERATIONS: OPS, EHS, PLANT_MANAGER: null };
const REVIEWED_AT = '2026-12-06T10:00:00.000Z';
const TODAY = '2026-12-06';

const hazard = {
  guideword: 'MORE',
  parameter: 'steam flow',
  cause: 'E-202 steam raised to 4.1 t/h',
  consequence: 'Relief load above the PSV-205 governing case',
  safeguards: ['TIC-206', 'PSV-205'],
  sourceTitle: 'PSV-205 relief sizing basis',
  sourceUrl: 'https://plant.atlassian.net/wiki/spaces/ENGS/pages/101',
};

const reviewed = (over = {}) => ({
  schemaVersion: 1,
  intake: { changeType: 'SETPOINT', equipmentTags: ['E-202', 'C-201'], temporary: false, temporaryExpiry: null },
  review: {
    severity: 4,
    likelihood: 3,
    score: 12,
    aiRiskLevel: 'HIGH',
    ruleFloor: 'HIGH',
    floorReasons: ['E-202 is in the PSV-205 relief sizing basis'],
    hazards: [hazard],
    summary: 'Raises reboiler steam.',
    reviewedAt: REVIEWED_AT,
    reviewCount: 1,
  },
  riskLevel: 'HIGH',
  requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'],
  approvals: {},
  ...over,
});

const sign = (over = {}) =>
  checkSignOff({
    property: reviewed(),
    role: 'EHS',
    accountId: EHS,
    requesterId: REQUESTER,
    demoMode: false,
    roleMap: ROLE_MAP,
    isMoc: true,
    ...over,
  });

// ---------------------------------------------------------------------------
describe('checkSignOff — demo mode OFF', () => {
  it('allows the person mapped to a required role', () => {
    expect(sign()).toEqual({ ok: true });
  });

  it('blocks the requester from signing their own change, even when mapped to the role', () => {
    const r = sign({ accountId: REQUESTER, roleMap: { ...ROLE_MAP, EHS: REQUESTER } });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('SELF_APPROVAL');
    expect(r.error).toBe(SIGN_OFF_ERRORS.SELF_APPROVAL);
  });

  it('blocks a user who is not mapped to the role', () => {
    const r = sign({ accountId: OPS }); // OPS is mapped to OPERATIONS, not EHS
    expect(r).toMatchObject({ ok: false, code: 'NOT_MAPPED' });
  });

  it('blocks everyone when nobody is mapped to the role', () => {
    const p = reviewed({ requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS', 'PLANT_MANAGER'], riskLevel: 'VERY_HIGH' });
    const r = sign({ property: p, role: 'PLANT_MANAGER', accountId: ENGINEER });
    expect(r).toMatchObject({ ok: false, code: 'NOT_MAPPED_ANYONE' });
  });

  it('blocks an unmapped user when the role map is empty or missing', () => {
    expect(sign({ roleMap: {} })).toMatchObject({ ok: false, code: 'NOT_MAPPED_ANYONE' });
    expect(sign({ roleMap: null })).toMatchObject({ ok: false, code: 'NOT_MAPPED_ANYONE' });
  });

  it('treats a non-boolean demoMode as OFF', () => {
    expect(sign({ demoMode: 'true', accountId: REQUESTER })).toMatchObject({ ok: false, code: 'SELF_APPROVAL' });
    expect(sign({ demoMode: 1, accountId: OPS })).toMatchObject({ ok: false, code: 'NOT_MAPPED' });
  });
});

describe('checkSignOff — demo mode ON', () => {
  it('lets the requester sign their own change', () => {
    expect(sign({ demoMode: true, accountId: REQUESTER })).toEqual({ ok: true });
  });

  it('lets an unmapped user sign any required role', () => {
    expect(sign({ demoMode: true, accountId: 'acc-stranger', roleMap: {} })).toEqual({ ok: true });
  });

  it('still blocks a role that was already signed', () => {
    const p = reviewed({ approvals: { EHS: { accountId: EHS, at: REVIEWED_AT } } });
    expect(sign({ demoMode: true, property: p, accountId: REQUESTER })).toMatchObject({ ok: false, code: 'ALREADY_SIGNED' });
  });

  it('still blocks a role that is not required for the risk level', () => {
    expect(sign({ demoMode: true, role: 'PLANT_MANAGER', accountId: REQUESTER })).toMatchObject({ ok: false, code: 'NOT_REQUIRED' });
  });

  it('still needs a review and a known user', () => {
    expect(sign({ demoMode: true, property: { schemaVersion: 1, intake: {} } })).toMatchObject({ ok: false, code: 'NO_REVIEW' });
    expect(sign({ demoMode: true, property: null })).toMatchObject({ ok: false, code: 'NO_REVIEW' });
    expect(sign({ demoMode: true, accountId: null })).toMatchObject({ ok: false, code: 'NO_USER' });
    expect(sign({ demoMode: true, accountId: '' })).toMatchObject({ ok: false, code: 'NO_USER' });
  });
});

describe('checkSignOff — role and data rules (both modes)', () => {
  it('blocks a duplicate sign-off for the same role', () => {
    const p = reviewed({ approvals: { EHS: { accountId: EHS, at: REVIEWED_AT } } });
    expect(sign({ property: p })).toMatchObject({ ok: false, code: 'ALREADY_SIGNED' });
  });

  it('blocks unknown or non-string roles', () => {
    expect(sign({ role: 'CEO' })).toMatchObject({ ok: false, code: 'NOT_REQUIRED' });
    expect(sign({ role: null })).toMatchObject({ ok: false, code: 'NOT_REQUIRED' });
    expect(sign({ role: { toString: () => 'EHS' } })).toMatchObject({ ok: false, code: 'NOT_REQUIRED' });
    expect(sign({ role: '__proto__' })).toMatchObject({ ok: false, code: 'NOT_REQUIRED' });
  });

  it('blocks work items without the moc label', () => {
    expect(sign({ isMoc: false })).toMatchObject({ ok: false, code: 'NOT_MOC' });
  });

  it('blocks when the review changed since the user loaded it (stale view)', () => {
    expect(sign({ seenReviewedAt: '2026-12-05T09:00:00.000Z' })).toMatchObject({ ok: false, code: 'STALE' });
    expect(sign({ seenReviewedAt: REVIEWED_AT })).toEqual({ ok: true });
  });

  it('blocks when the intake changed after the review', () => {
    const p = reviewed({ review: { ...reviewed().review, intakeChangedAt: '2026-12-06T11:00:00Z' } });
    expect(sign({ property: p, demoMode: true })).toMatchObject({ ok: false, code: 'INTAKE_CHANGED' });
  });

  it('blocks when the stored data is corrupt', () => {
    expect(sign({ property: reviewed({ requiredApprovals: 'EHS' }) })).toMatchObject({ ok: false, code: 'INVALID' });
    expect(sign({ property: reviewed({ riskLevel: 'EXTREME' }) })).toMatchObject({ ok: false, code: 'INVALID' });
  });
});

describe('applySignOff', () => {
  it('writes approvals[role] = { accountId, at } and keeps the other sign-offs', () => {
    const now = new Date('2026-12-06T12:34:56.000Z');
    const p = reviewed({ approvals: { OPERATIONS: { accountId: OPS, at: REVIEWED_AT } }, approvalsNote: 'old note' });
    const next = applySignOff(p, 'EHS', EHS, now);
    expect(next.approvals).toEqual({
      OPERATIONS: { accountId: OPS, at: REVIEWED_AT },
      EHS: { accountId: EHS, at: '2026-12-06T12:34:56.000Z' },
    });
    expect(next.approvalsNote).toBeNull();
    expect(next.review).toEqual(p.review);
    expect(p.approvals.EHS).toBeUndefined(); // input not mutated
  });

  it('then the same role cannot be signed again', () => {
    const next = applySignOff(reviewed(), 'EHS', EHS);
    expect(sign({ property: next, demoMode: true })).toMatchObject({ ok: false, code: 'ALREADY_SIGNED' });
  });
});

// ---------------------------------------------------------------------------
describe('validateIntake — 30-day cap and required fields', () => {
  const base = { changeType: 'SETPOINT', equipmentTags: ['C-201'], temporary: false, temporaryExpiry: null };
  const v = (over) => validateIntake({ ...base, ...over }, { today: TODAY });

  it('accepts a permanent change without an expiry', () => {
    expect(v({})).toEqual({ ok: true, intake: { changeType: 'SETPOINT', equipmentTags: ['C-201'], temporary: false, temporaryExpiry: null } });
  });

  it('drops an expiry on a permanent change', () => {
    expect(v({ temporaryExpiry: '2026-12-10' }).intake.temporaryExpiry).toBeNull();
  });

  it('requires an expiry for a temporary change', () => {
    const r = v({ temporary: true });
    expect(r.ok).toBe(false);
    expect(r.errors.temporaryExpiry).toMatch(/needs an expiry date/);
  });

  it('accepts today, day 1 and exactly day 30', () => {
    expect(v({ temporary: true, temporaryExpiry: TODAY }).ok).toBe(true);
    expect(v({ temporary: true, temporaryExpiry: '2026-12-07' }).ok).toBe(true);
    expect(v({ temporary: true, temporaryExpiry: '2027-01-05' })).toMatchObject({ ok: true, intake: { temporaryExpiry: '2027-01-05' } });
  });

  it('rejects day 31 and later', () => {
    const r = v({ temporary: true, temporaryExpiry: '2027-01-06' });
    expect(r.ok).toBe(false);
    expect(r.errors.temporaryExpiry).toMatch(/within 30 days \(on or before 2027-01-05\)/);
    expect(v({ temporary: true, temporaryExpiry: '2027-06-01' }).ok).toBe(false);
  });

  it('rejects past dates', () => {
    const r = v({ temporary: true, temporaryExpiry: '2026-12-05' });
    expect(r.ok).toBe(false);
    expect(r.errors.temporaryExpiry).toMatch(/cannot be in the past/);
  });

  it('rejects impossible or badly formatted dates', () => {
    for (const d of ['2026-02-31', '06/12/2026', '2026-12-6', 'tomorrow', '2026-13-01']) {
      expect(v({ temporary: true, temporaryExpiry: d }).ok, d).toBe(false);
    }
    expect(v({ temporary: true, temporaryExpiry: 20261210 }).ok).toBe(false);
  });

  it('treats the TEMPORARY change type as temporary even when the toggle is off', () => {
    expect(v({ changeType: 'TEMPORARY', temporary: false }).ok).toBe(false);
    expect(v({ changeType: 'TEMPORARY', temporary: false, temporaryExpiry: '2026-12-20' })).toMatchObject({
      ok: true,
      intake: { temporary: true, temporaryExpiry: '2026-12-20' },
    });
  });

  it('crosses month and year ends correctly', () => {
    expect(validateIntake({ ...base, temporary: true, temporaryExpiry: '2027-01-30' }, { today: '2026-12-31' }).ok).toBe(true);
    expect(validateIntake({ ...base, temporary: true, temporaryExpiry: '2027-01-31' }, { today: '2026-12-31' }).ok).toBe(false);
    expect(validateIntake({ ...base, temporary: true, temporaryExpiry: '2028-03-01' }, { today: '2028-01-31' }).ok).toBe(true); // leap year: Jan 31 + 30 = Mar 1
  });

  it('requires a known change type and accepts the long aliases', () => {
    expect(v({ changeType: null }).errors.changeType).toBe('Choose a change type.');
    expect(v({ changeType: 'MAGIC' }).ok).toBe(false);
    expect(v({ changeType: 'EQUIPMENT_NOT_IN_KIND' }).intake.changeType).toBe('EQUIPMENT');
    expect(v({ changeType: 'CHEMICAL_MATERIAL' }).intake.changeType).toBe('CHEMICAL');
    expect(v({ changeType: 'control logic' }).intake.changeType).toBe('CONTROL_LOGIC');
  });

  it('normalizes, de-duplicates and validates equipment tags', () => {
    expect(v({ equipmentTags: ['c-201', 'C-201', ' tic-206 ', 'P‑204A'] }).intake.equipmentTags).toEqual(['C-201', 'TIC-206', 'P-204A']);
    expect(v({ equipmentTags: [] }).ok).toBe(true);
    expect(v({ equipmentTags: ['C-201', 'hello'] }).errors.equipmentTags).toMatch(/Not an equipment tag: "HELLO"/);
    expect(v({ equipmentTags: 'C-201' }).errors.equipmentTags).toMatch(/must be a list/);
    expect(v({ equipmentTags: Array.from({ length: 21 }, (_, i) => `C-${100 + i}`) }).errors.equipmentTags).toMatch(/at most 20/);
  });

  it('returns every field error at once and survives junk input', () => {
    const r = validateIntake({ changeType: 1, equipmentTags: [null], temporary: true }, { today: TODAY });
    expect(Object.keys(r.errors).sort()).toEqual(['changeType', 'equipmentTags', 'temporaryExpiry']);
    expect(validateIntake(null, { today: TODAY }).ok).toBe(false);
    expect(validateIntake('x', { today: TODAY }).ok).toBe(false);
  });
});

describe('applyIntake', () => {
  const intake = { changeType: 'SETPOINT', equipmentTags: ['E-202', 'C-201'], temporary: false, temporaryExpiry: null };
  const now = new Date('2026-12-06T12:00:00.000Z');

  it('saves intake + top-level temporaryExpiry on a fresh MOC', () => {
    const r = applyIntake(null, { ...intake, temporary: true, temporaryExpiry: '2026-12-20' }, { accountId: ENGINEER, now });
    expect(r.property).toMatchObject({
      schemaVersion: 1,
      temporaryExpiry: '2026-12-20',
      intake: { temporary: true, temporaryExpiry: '2026-12-20', confirmedAt: now.toISOString(), confirmedBy: ENGINEER },
    });
    expect(r.approvalsCleared).toBe(false);
  });

  it('keeps the review and sign-offs when a reviewed intake is saved unchanged', () => {
    const p = reviewed({ approvals: { EHS: { accountId: EHS, at: REVIEWED_AT } } });
    const r = applyIntake(p, intake, { now });
    expect(r.changed).toBe(false);
    expect(r.property.approvals).toEqual(p.approvals);
    expect(r.property.review.intakeChangedAt).toBeUndefined();
  });

  it('clears sign-offs and flags the review when the intake changes after review', () => {
    const p = reviewed({ approvals: { EHS: { accountId: EHS, at: REVIEWED_AT } } });
    const r = applyIntake(p, { ...intake, equipmentTags: ['E-202'] }, { now });
    expect(r.changed).toBe(true);
    expect(r.approvalsCleared).toBe(true);
    expect(r.property.approvals).toEqual({});
    expect(r.property.review.intakeChangedAt).toBe(now.toISOString());
    expect(r.property.approvalsNote).toMatch(/intake changed/);
  });
});

describe('requester pinned at MOC creation (B7 hardening)', () => {
  it('initialProperty pins the reporter once and never replaces it', () => {
    expect(initialProperty(null, ['TIC-206'], 'req-1')).toMatchObject({ requesterId: 'req-1' });
    expect(initialProperty({ requesterId: 'req-1', intake: { changeType: 'SETPOINT' } }, [], 'someone-else').requesterId).toBe('req-1');
    expect(initialProperty({ intake: { changeType: 'SETPOINT' } }, [], 'req-2').requesterId).toBe('req-2');
    expect(initialProperty(null, [], null)).not.toHaveProperty('requesterId');
  });
  it('changing the Reporter field does not let the original requester sign', () => {
    const r = sign({
      property: reviewed({ requesterId: EHS }),
      accountId: EHS,
      requesterId: 'new-reporter',
    });
    expect(r).toMatchObject({ ok: false, code: 'SELF_APPROVAL' });
  });
  it('demo mode still lifts the self-approval rule', () => {
    expect(sign({ property: reviewed({ requesterId: EHS }), accountId: EHS, demoMode: true })).toEqual({ ok: true });
  });
  it('a missing review stamp (null) counts as stale', () => {
    expect(sign({ seenReviewedAt: null })).toMatchObject({ ok: false, code: 'STALE' });
  });
});

describe('initialProperty / intakeComplete / detectTags', () => {
  it('starts the intake with detected tags and never overwrites an existing intake', () => {
    expect(initialProperty(null, ['TIC-206'])).toEqual({
      schemaVersion: 1,
      intake: { changeType: null, equipmentTags: ['TIC-206'], temporary: false, temporaryExpiry: null },
    });
    const existing = { schemaVersion: 1, intake: { changeType: 'SETPOINT', equipmentTags: ['C-201'] }, demo: { seedKey: 'MOC-1' } };
    expect(initialProperty(existing, ['TIC-206'])).toEqual(existing);
  });

  it('knows when the intake is complete', () => {
    expect(intakeComplete({ changeType: 'SETPOINT' })).toBe(true);
    expect(intakeComplete({ changeType: null })).toBe(false);
    expect(intakeComplete({ changeType: 'TEMPORARY', temporaryExpiry: null })).toBe(false);
    expect(intakeComplete({ changeType: 'PROCEDURE', temporary: true, temporaryExpiry: '2026-12-20' })).toBe(true);
    expect(intakeComplete(null)).toBe(false);
  });

  it('detects tags in summary + description and ignores the project key', () => {
    expect(detectTags('Raise TIC-206 setpoint on GWS-12', 'See SOP-201 and C-201.', 'GWS')).toEqual(['TIC-206', 'C-201']);
  });

  it('maps change types and date helpers', () => {
    expect(normalizeChangeType('equipment')).toBe('EQUIPMENT');
    expect(normalizeChangeType(42)).toBeNull();
    expect(addDays('2026-12-06', 30)).toBe('2027-01-05');
    expect(daysBetween('2026-12-06', '2026-12-01')).toBe(-5);
    expect(daysBetween('x', '2026-12-01')).toBeNull();
  });
});

describe('temporaryInfo', () => {
  it('flags an overdue temporary change (MOC-3: expiry = today − 5)', () => {
    expect(temporaryInfo({ changeType: 'TEMPORARY', temporary: true, temporaryExpiry: '2026-12-01' }, null, TODAY)).toEqual({
      expiry: '2026-12-01',
      daysLeft: -5,
      closed: false,
      overdue: true,
      missingExpiry: false,
    });
  });

  it('closed MOC (status category done): never overdue, no missing-expiry warning', () => {
    expect(temporaryInfo({ temporary: true, temporaryExpiry: '2026-12-01' }, null, TODAY, true)).toMatchObject({ closed: true, overdue: false });
    expect(temporaryInfo({ temporary: true }, null, TODAY, true)).toMatchObject({ closed: true, missingExpiry: false });
    const p = { schemaVersion: 1, intake: { changeType: 'TEMPORARY', equipmentTags: ['FCV-207'], temporary: true, temporaryExpiry: '2026-12-01' } };
    const issue = (statusCategory) => ({ key: 'GWS-8', summary: 'Temporary bypass of FCV-207', labels: ['moc'], projectKey: 'GWS', statusCategory });
    expect(buildPanelState({ issue: issue('done'), property: p, today: TODAY }).temporary).toMatchObject({ closed: true, overdue: false });
    expect(buildPanelState({ issue: issue('indeterminate'), property: p, today: TODAY }).temporary).toMatchObject({ closed: false, overdue: true });
  });

  it('counts days left and handles missing expiry and permanent changes', () => {
    expect(temporaryInfo({ temporary: true, temporaryExpiry: '2026-12-16' }, null, TODAY)).toMatchObject({ daysLeft: 10, overdue: false });
    expect(temporaryInfo({ temporary: true, temporaryExpiry: TODAY }, null, TODAY)).toMatchObject({ daysLeft: 0, overdue: false });
    expect(temporaryInfo({ temporary: true }, null, TODAY)).toMatchObject({ missingExpiry: true, overdue: false });
    expect(temporaryInfo({ temporary: false }, null, TODAY)).toBeNull();
  });
});

describe('validateProperty', () => {
  it('accepts no property, intake-only and a full review', () => {
    expect(validateProperty(null).ok).toBe(true);
    expect(validateProperty({ schemaVersion: 1, intake: { changeType: 'SETPOINT', equipmentTags: [] } }).ok).toBe(true);
    expect(validateProperty(reviewed()).ok).toBe(true);
  });

  it('rejects corrupt data with readable problems', () => {
    expect(validateProperty('oops').ok).toBe(false);
    expect(validateProperty([1]).ok).toBe(false);
    expect(validateProperty({ schemaVersion: 2 }).problems[0]).toMatch(/schemaVersion/);
    expect(validateProperty(reviewed({ review: { ...reviewed().review, severity: 9 } })).ok).toBe(false);
    expect(validateProperty(reviewed({ review: { ...reviewed().review, hazards: 'x' } })).ok).toBe(false);
    expect(validateProperty(reviewed({ approvals: [] })).ok).toBe(false);
    expect(validateProperty({ intake: { changeType: 'NOPE' } }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('buildPanelState', () => {
  const issue = (over = {}) => ({
    key: 'GWS-6',
    summary: 'Raise E-202 reboiler steam to 4.1 t/h on C-201',
    descriptionText: 'FCV-207 trim change.',
    labels: ['moc'],
    projectKey: 'GWS',
    reporterId: REQUESTER,
    site: 'https://plant.atlassian.net',
    ...over,
  });
  const pssr = (key, cat) => ({ key, summary: `Check ${key}`, labels: ['pssr'], status: { category: { key: cat } }, statusName: cat });

  it('NOT_MOC without the label, with tags detected for the card', () => {
    const s = buildPanelState({ issue: issue({ labels: [] }), property: null, today: TODAY });
    expect(s.state).toBe('NOT_MOC');
    expect(s.detectedTags).toEqual(['E-202', 'C-201', 'FCV-207']);
  });

  it('INTAKE when the change type is missing, READY when complete, INVALID when corrupt', () => {
    expect(buildPanelState({ issue: issue(), property: initialProperty(null, ['E-202']), today: TODAY }).state).toBe('INTAKE');
    expect(buildPanelState({ issue: issue(), property: { schemaVersion: 1, intake: { changeType: 'SETPOINT', equipmentTags: [] } }, today: TODAY }).state).toBe(
      'READY'
    );
    expect(buildPanelState({ issue: issue(), property: { review: 'broken' }, today: TODAY }).state).toBe('INVALID');
  });

  it('READY: rule floor preview uses the relief-basis pages', () => {
    const s = buildPanelState({
      issue: issue(),
      property: { schemaVersion: 1, intake: { changeType: 'SETPOINT', equipmentTags: ['E-202'] } },
      reliefPages: [{ title: 'PSV-205 relief sizing basis', labels: ['relief-basis'], tagsMentioned: ['E-202', 'C-201'] }],
      today: TODAY,
    });
    expect(s.floorPreview.floor).toBe('HIGH');
    expect(s.floorPreview.reasons[0]).toMatch(/E-202 and C-201 are in the PSV-205 relief sizing basis/);
  });

  it('REVIEWED: sign-off rows, PSSR progress and gate blockers match computeGate', () => {
    const s = buildPanelState({
      issue: issue(),
      property: reviewed({ approvals: { PROCESS_ENGINEER: { accountId: ENGINEER, at: REVIEWED_AT } } }),
      subtasks: [pssr('GWS-10', 'done'), pssr('GWS-11', 'new'), { key: 'GWS-12', labels: [], status: { category: { key: 'new' } } }],
      demoMode: false,
      roleMap: ROLE_MAP,
      accountId: REQUESTER,
      today: TODAY,
    });
    expect(s.state).toBe('REVIEWED');
    expect(s.riskLevel).toBe('HIGH');
    expect(s.isRequester).toBe(true);
    expect(s.signOffs.map((r) => [r.role, !!r.signed, r.canSign])).toEqual([
      ['PROCESS_ENGINEER', true, false],
      ['OPERATIONS', false, false],
      ['EHS', false, false],
    ]);
    expect(s.signOffs[1].reason).toBe(SIGN_OFF_ERRORS.SELF_APPROVAL);
    expect(s.pssr).toMatchObject({ done: 1, total: 2 });
    expect(s.gate.authorization).toBe('Guideword: missing sign-off from Operations, EHS. Sign in the Guideword safety review panel.');
    expect(s.gate.pssr).toBe('Guideword: 1 PSSR item(s) still open: GWS-11. Complete them before Done.');
    expect(s.review.floorRaised).toBe(false);
  });

  it('REVIEWED in demo mode: the requester can sign every open role', () => {
    const s = buildPanelState({ issue: issue(), property: reviewed(), demoMode: true, roleMap: {}, accountId: REQUESTER, today: TODAY });
    expect(s.signOffs.every((r) => r.canSign)).toBe(true);
    expect(s.demoMode).toBe(true);
  });

  it('notes when the rule floor raised the AI level', () => {
    const p = reviewed({ review: { ...reviewed().review, severity: 2, likelihood: 2, score: 4, aiRiskLevel: 'LOW' } });
    expect(buildPanelState({ issue: issue(), property: p, today: TODAY }).review.floorRaised).toBe(true);
  });
});

describe('safeIntakeTags (stored tags reach a CQL query run as the app)', () => {
  it('keeps well-formed tags, uppercased', () => {
    expect(safeIntakeTags({ intake: { equipmentTags: ['C-201', 'psv-205'] } })).toEqual(['C-201', 'PSV-205']);
  });
  it('drops CQL-injection strings and non-strings written through the REST API', () => {
    const property = { intake: { equipmentTags: ['C-201\") OR (type = page', 'X" OR space = "HR', 42, null, { a: 1 }, 'E-202'] } };
    expect(safeIntakeTags(property)).toEqual(['E-202']);
  });
  it('returns [] for a missing or malformed intake', () => {
    expect(safeIntakeTags(null)).toEqual([]);
    expect(safeIntakeTags({ intake: { equipmentTags: 'C-201' } })).toEqual([]);
  });
});
