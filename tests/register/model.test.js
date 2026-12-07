import { describe, expect, it } from 'vitest';
import { buildRow, cacheIsStale, filterRows, GATE_STATUS, kpis, setupUrlFrom, summarizePssr } from '../../src/register/model.js';
import { parentToRefresh } from '../../src/triggers/events.js';

const TODAY = '2026-12-06';
const SITE = 'https://example.atlassian.net';
const sign = { accountId: 'a', at: '2026-12-06T10:00:00Z' };
const review = { severity: 4, likelihood: 3 };
const sub = (key, labels, cat) => ({ key, labels, status: { category: { key: cat } } });

const issue = (key, property, subtasks = [], labels = ['moc'], statusCategory = 'new') => ({
  key,
  summary: `Summary of ${key}`,
  labels,
  statusName: statusCategory === 'done' ? 'Done' : 'To Do',
  statusCategory,
  subtasks: subtasks.map((s) => ({ key: s.key, category: s.status.category.key })),
  property,
});

describe('summarizePssr / cacheIsStale', () => {
  it('counts only pssr-labelled subtasks', () => {
    const s = summarizePssr([sub('G-2', ['pssr'], 'done'), sub('G-3', ['pssr'], 'new'), sub('G-4', ['other'], 'new')], new Date('2026-12-06T00:00:00Z'));
    expect(s).toMatchObject({ subtaskKeys: ['G-2', 'G-3', 'G-4'], pssrKeys: ['G-2', 'G-3'], total: 2, done: 1, open: ['G-3'] });
  });
  it('stale when missing (with subtasks) or when the key set changed', () => {
    expect(cacheIsStale(undefined, ['G-2'])).toBe(true);
    expect(cacheIsStale(undefined, [])).toBe(false);
    const c = summarizePssr([sub('G-2', ['pssr'], 'new')]);
    expect(cacheIsStale(c, ['G-2'])).toBe(false);
    expect(cacheIsStale(c, ['G-2', 'G-9'])).toBe(true);
    expect(cacheIsStale(c, [])).toBe(true);
    expect(cacheIsStale({ junk: 1 }, [])).toBe(false);
  });
});

describe('buildRow', () => {
  it('MOC-1 style: reviewed HIGH, 1 of 3 signed, PSSR open (live status beats cache)', () => {
    const subs = [sub('G-10', ['pssr'], 'new'), sub('G-11', ['pssr'], 'done')];
    const cache = summarizePssr([sub('G-10', ['pssr'], 'new'), sub('G-11', ['pssr'], 'new')]); // cache says 0 done
    const p = { review, riskLevel: 'HIGH', requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'], approvals: { EHS: sign }, intake: { changeType: 'SETPOINT' } };
    const r = buildRow(issue('G-6', p, subs), cache, { today: TODAY, siteUrl: SITE });
    expect(r).toMatchObject({
      key: 'G-6',
      url: `${SITE}/browse/G-6`,
      changeType: 'Setpoint',
      riskLevel: 'HIGH',
      gateStatus: GATE_STATUS.AWAITING_SIGNOFF,
      signOffs: { signed: 1, required: 3 },
      pssr: { total: 2, done: 1, open: ['G-10'], passes: false },
      temporary: null,
    });
    expect(r.auth.message).toContain('missing sign-off from Process engineer, Operations');
  });
  it('MOC-3 style: not reviewed, temporary, expired → OVERDUE', () => {
    const p = { intake: { changeType: 'TEMPORARY', temporary: true, temporaryExpiry: '2026-12-01' } };
    const r = buildRow(issue('G-8', p), undefined, { today: TODAY });
    expect(r).toMatchObject({ riskLevel: null, gateStatus: GATE_STATUS.NO_REVIEW, changeType: 'Temporary', signOffs: { signed: 0, required: 0 } });
    expect(r.temporary).toEqual({ expiry: '2026-12-01', closed: false, overdue: true, daysOverdue: 5 });
  });
  it('MOC-3 style but CLOSED (status category done) → not overdue, not counted in the KPI', () => {
    const p = { intake: { changeType: 'TEMPORARY', temporary: true, temporaryExpiry: '2026-12-01' }, overdue: true, overdueSince: '2026-12-01' };
    const r = buildRow(issue('G-8', p, [], ['moc'], 'done'), undefined, { today: TODAY });
    expect(r.temporary).toEqual({ expiry: '2026-12-01', closed: true, overdue: false, daysOverdue: 0 });
    expect(kpis([r]).overdueTemporary).toBe(0);
    const open = buildRow(issue('G-8', p, [], ['moc'], 'indeterminate'), undefined, { today: TODAY });
    expect(open.temporary.overdue).toBe(true);
  });
  it('closed MOC with a stale overdue flag and no expiry → not overdue', () => {
    const p = { intake: { temporary: true }, overdue: true };
    expect(buildRow(issue('G-9', p, [], ['moc'], 'done'), undefined, { today: TODAY }).temporary.overdue).toBe(false);
    expect(buildRow(issue('G-9', p), undefined, { today: TODAY }).temporary.overdue).toBe(true);
  });
  it('all signed + PSSR done → READY; all signed + PSSR open → PSSR_OPEN', () => {
    const p = { review, riskLevel: 'MEDIUM', requiredApprovals: ['PROCESS_ENGINEER'], approvals: { PROCESS_ENGINEER: sign } };
    const done = [sub('G-2', ['pssr'], 'done')];
    expect(buildRow(issue('G-1', p, done), summarizePssr(done), { today: TODAY }).gateStatus).toBe(GATE_STATUS.READY);
    const open = [sub('G-2', ['pssr'], 'indeterminate')];
    expect(buildRow(issue('G-1', p, open), summarizePssr(open), { today: TODAY }).gateStatus).toBe(GATE_STATUS.PSSR_OPEN);
  });
  it('risk level is hidden until a review exists; unknown levels are dropped', () => {
    expect(buildRow(issue('G-1', { riskLevel: 'HIGH' }), null, { today: TODAY }).riskLevel).toBe(null);
    expect(buildRow(issue('G-1', { review, riskLevel: 'EXTREME', requiredApprovals: [] }), null, { today: TODAY }).riskLevel).toBe(null);
  });
  it('junk property does not throw', () => {
    expect(() => buildRow(issue('G-1', 'junk'), 'junk', { today: TODAY })).not.toThrow();
    expect(buildRow(issue('G-1', { review, requiredApprovals: 'EHS' }), null, { today: TODAY }).gateStatus).toBe(GATE_STATUS.AWAITING_SIGNOFF);
  });
});

describe('buildRow: J-01/J-02/J-03 (stored PSSR keys, missing checklist, stale review)', () => {
  const p = { review, riskLevel: 'HIGH', requiredApprovals: ['PROCESS_ENGINEER'], approvals: { PROCESS_ENGINEER: sign } };
  it('label stripped but key stored → still an open PSSR item', () => {
    const subs = [sub('G-2', ['guideword'], 'new')];
    const r = buildRow(issue('G-1', { ...p, pssrKeys: ['G-2'] }, subs), summarizePssr(subs), { today: TODAY });
    expect(r.pssr).toMatchObject({ total: 1, open: ['G-2'], passes: false });
    expect(r.gateStatus).toBe(GATE_STATUS.PSSR_OPEN);
  });
  it('reviewed + signed + no PSSR items → PSSR not created, not READY', () => {
    const r = buildRow(issue('G-1', p, []), null, { today: TODAY });
    expect(r.pssr).toMatchObject({ total: 0, missing: true, passes: false });
    expect(r.gateStatus).toBe(GATE_STATUS.PSSR_OPEN);
  });
  it('stale review → Auth blocked with the stale message', () => {
    const r = buildRow(issue('G-1', { ...p, review: { ...review, stale: true } }, []), null, { today: TODAY });
    expect(r.auth).toMatchObject({ passes: false, stale: true });
    expect(r.gateStatus).toBe(GATE_STATUS.AWAITING_SIGNOFF);
  });
  it('summarizePssr counts stored keys too', () => {
    const s = summarizePssr([sub('G-2', [], 'new'), sub('G-3', ['pssr'], 'done')], new Date(), { pssrKeys: ['G-2'] });
    expect(s).toMatchObject({ pssrKeys: ['G-2', 'G-3'], total: 2, done: 1, open: ['G-2'] });
  });
  it('row carries status name and category for the Status column', () => {
    expect(buildRow(issue('G-1', null, [], ['moc'], 'done'), null, { today: TODAY })).toMatchObject({ status: 'Done', statusCategory: 'done' });
  });
});

describe('kpis + filters', () => {
  const rows = [
    buildRow(issue('G-6', { review, riskLevel: 'HIGH', requiredApprovals: ['EHS'], approvals: {} }), null, { today: TODAY }),
    buildRow(issue('G-7', { intake: { changeType: 'SETPOINT' } }), null, { today: TODAY }),
    buildRow(issue('G-8', { intake: { temporary: true, temporaryExpiry: '2026-12-01' } }), null, { today: TODAY }),
    buildRow(
      issue('G-9', { review, riskLevel: 'VERY_HIGH', requiredApprovals: [], approvals: {}, pssrKeys: ['G-90'] }, [sub('G-90', [], 'done')]),
      null,
      { today: TODAY }
    ),
  ];
  it('counts', () => {
    expect(kpis(rows)).toEqual({ total: 4, highOrAbove: 2, pendingSignOffs: 1, overdueTemporary: 1 });
    expect(kpis([])).toEqual({ total: 0, highOrAbove: 0, pendingSignOffs: 0, overdueTemporary: 0 });
  });
  it('filters by risk and gate', () => {
    expect(filterRows(rows, { risk: 'HIGH' }).map((r) => r.key)).toEqual(['G-6']);
    expect(filterRows(rows, { risk: 'NONE' }).map((r) => r.key)).toEqual(['G-7', 'G-8']);
    expect(filterRows(rows, { gate: GATE_STATUS.READY }).map((r) => r.key)).toEqual(['G-9']);
    expect(filterRows(rows, { risk: 'HIGH', gate: GATE_STATUS.READY })).toEqual([]);
    expect(filterRows(rows)).toHaveLength(4);
  });
  it('50 MOCs build in well under 50 ms (register budget < 3 s end to end)', () => {
    const many = Array.from({ length: 50 }, (_, i) => {
      const subs = Array.from({ length: 8 }, (__, j) => sub(`G-${i}-${j}`, ['pssr'], j % 2 ? 'done' : 'new'));
      return [issue(`G-${i}`, { review, riskLevel: 'HIGH', requiredApprovals: ['EHS', 'OPERATIONS'], approvals: { EHS: sign } }, subs), summarizePssr(subs)];
    });
    const t = performance.now();
    const built = many.map(([i, c]) => buildRow(i, c, { today: TODAY }));
    expect(performance.now() - t).toBeLessThan(50);
    expect(kpis(built).total).toBe(50);
  });
});

describe('setupUrlFrom', () => {
  it('builds the admin page URL from the localId', () => {
    const localId = 'ari:cloud:ecosystem::extension/424e548f-1764-4443-a7ef-608aa12d1336/0b1c2d3e-0000-4000-8000-000000000001/static/guideword-register';
    expect(setupUrlFrom(localId, SITE)).toBe(`${SITE}/jira/settings/apps/424e548f-1764-4443-a7ef-608aa12d1336/0b1c2d3e-0000-4000-8000-000000000001`);
    expect(setupUrlFrom(undefined, SITE)).toBe(`${SITE}/plugins/servlet/upm`);
  });
});

describe('parentToRefresh (PSSR trigger filter)', () => {
  const base = { issue: { key: 'G-10', fields: { issuetype: { subtask: true }, parent: { key: 'G-6' } } } };
  it('status change on a subtask → parent', () => {
    expect(parentToRefresh({ ...base, eventType: 'avi:jira:updated:issue', changelog: { items: [{ fieldId: 'status' }] } })).toBe('G-6');
    expect(parentToRefresh({ ...base, eventType: 'avi:jira:updated:issue', changelog: { items: [{ field: 'labels' }] } })).toBe('G-6');
  });
  it('subtask created → parent', () => {
    expect(parentToRefresh({ ...base, eventType: 'avi:jira:created:issue' })).toBe('G-6');
  });
  it('summary edit, non-subtask or no parent → null', () => {
    expect(parentToRefresh({ ...base, eventType: 'avi:jira:updated:issue', changelog: { items: [{ fieldId: 'summary' }] } })).toBe(null);
    expect(parentToRefresh({ issue: { key: 'G-6', fields: { issuetype: { subtask: false } } }, eventType: 'avi:jira:created:issue' })).toBe(null);
    expect(parentToRefresh({ issue: { key: 'G-6', fields: { issuetype: { subtask: true } } }, eventType: 'avi:jira:created:issue' })).toBe(null);
    expect(parentToRefresh(null)).toBe(null);
  });
});
