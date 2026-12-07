import { describe, expect, it } from 'vitest';
import { decideScopeChange, normalizeScopeText, scopeFieldsChanged, scopeHash } from '../../src/engine/scope.js';
import { buildReview } from '../../src/actions/reviewModel.js';
import { checkSignOff, buildPanelState } from '../../src/resolvers/panelModel.js';
import { collectPssrKeys } from '../../src/actions/pssrPlan.js';

const sign = { accountId: 'acc-2', at: '2026-12-07T10:00:00Z' };

describe('scopeHash (J-03)', () => {
  it('is deterministic and versioned', () => {
    const a = scopeHash('Raise TIC-206 to 170 °C', 'From 165 °C to 170 °C.');
    expect(a).toMatch(/^v1:[0-9a-f]{32}$/);
    expect(scopeHash('Raise TIC-206 to 170 °C', 'From 165 °C to 170 °C.')).toBe(a);
  });
  it('ignores case, whitespace and Unicode form only', () => {
    const a = scopeHash('Raise TIC-206', 'From 165 °C\n\nto 170 °C.');
    expect(scopeHash('  raise   tic-206 ', 'from 165 °C to 170 °C.')).toBe(a);
    expect(scopeHash('Raise TIC-206', 'From 165 °C to 185 °C.')).not.toBe(a);
    expect(scopeHash('Raise TIC-206', 'From 165 °C to 170 °C. Bypass PAHH-211.')).not.toBe(a);
    expect(scopeHash('Raise TIC-207', 'From 165 °C to 170 °C.')).not.toBe(a);
  });
  it('summary and description cannot be swapped into the same hash', () => {
    expect(scopeHash('a b', 'c')).not.toBe(scopeHash('a', 'b c'));
  });
  it('normalizeScopeText handles null and numbers', () => {
    expect(normalizeScopeText(null)).toBe('');
    expect(normalizeScopeText(12)).toBe('12');
  });
});

describe('scopeFieldsChanged (trigger filter mirror)', () => {
  const ev = (items, subtask = false) => ({ issue: { key: 'GWP-1', fields: { issuetype: { subtask } } }, changelog: { items } });
  it('summary or description edits on a non-subtask', () => {
    expect(scopeFieldsChanged(ev([{ fieldId: 'description' }]))).toBe(true);
    expect(scopeFieldsChanged(ev([{ field: 'summary' }]))).toBe(true);
    expect(scopeFieldsChanged(ev([{ fieldId: 'labels' }, { fieldId: 'summary' }]))).toBe(true);
  });
  it('ignores other fields, subtasks and junk', () => {
    expect(scopeFieldsChanged(ev([{ fieldId: 'labels' }]))).toBe(false);
    expect(scopeFieldsChanged(ev([{ fieldId: 'description' }], true))).toBe(false);
    expect(scopeFieldsChanged({})).toBe(false);
    expect(scopeFieldsChanged(null)).toBe(false);
  });
});

describe('decideScopeChange (J-03)', () => {
  const hash = scopeHash('s', 'd');
  const base = {
    schemaVersion: 1,
    riskLevel: 'HIGH',
    requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'],
    approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign },
    pssrKeys: ['GWP-32'],
    review: { severity: 4, likelihood: 3, reviewedAt: '2026-12-07T09:00:00Z', hazards: [], scopeHash: hash },
  };
  it('same scope → nothing happens', () => {
    expect(decideScopeChange(base, hash)).toEqual({ stale: false, reason: 'scope unchanged' });
  });
  it('different scope → stale, all approvals cleared, everything else kept', () => {
    const d = decideScopeChange(base, scopeHash('s', 'd changed'), { now: new Date('2026-12-07T11:00:00Z') });
    expect(d.stale).toBe(true);
    expect(d.clearedRoles).toEqual(['PROCESS_ENGINEER', 'OPERATIONS', 'EHS']);
    expect(d.next.approvals).toEqual({});
    expect(d.next.review).toMatchObject({ stale: true, staleAt: '2026-12-07T11:00:00.000Z', scopeHash: hash });
    expect(d.next.pssrKeys).toEqual(['GWP-32']);
    expect(d.next.riskLevel).toBe('HIGH');
    expect(d.next.approvalsNote).toContain('edited after the review');
  });
  it('already stale → no second comment', () => {
    expect(decideScopeChange({ ...base, review: { ...base.review, stale: true } }, 'x').stale).toBe(false);
  });
  it('no review → nothing to invalidate', () => {
    expect(decideScopeChange({ intake: {} }, hash).stale).toBe(false);
    expect(decideScopeChange(null, hash).stale).toBe(false);
  });
  it('legacy review without a hash → treated as changed (conservative)', () => {
    const { scopeHash: _drop, ...legacy } = base.review; // eslint-disable-line no-unused-vars
    expect(decideScopeChange({ ...base, review: legacy }, hash).stale).toBe(true);
  });
});

describe('save-safety-review stores the hash; a new review clears stale', () => {
  it('buildReview writes scopeHash and stale=false', () => {
    const prev = { review: { stale: true, reviewCount: 1 }, riskLevel: 'HIGH', approvals: {}, pssrKeys: ['GWP-32'] };
    const r = buildReview({
      previous: prev, intake: {}, tags: ['C-201'], severity: 4, likelihood: 3, hazards: [], summary: 's',
      floor: { floor: 'HIGH', reasons: [] }, accountId: 'acc-1', scopeHash: 'v1:abc',
    });
    expect(r.property.review).toMatchObject({ scopeHash: 'v1:abc', stale: false, reviewCount: 2 });
    expect(r.property.pssrKeys).toEqual(['GWP-32']);
  });
});

describe('panel: stale review', () => {
  const property = {
    schemaVersion: 1,
    riskLevel: 'HIGH',
    requiredApprovals: ['EHS'],
    approvals: {},
    review: { severity: 4, likelihood: 3, score: 12, reviewedAt: '2026-12-07T09:00:00Z', hazards: [], stale: true, staleAt: '2026-12-07T10:00:00Z', ruleFloor: 'HIGH', floorReasons: ['C-201 is in the PSV-205 relief sizing basis'] },
  };
  it('signing is refused with SCOPE_CHANGED', () => {
    const r = checkSignOff({ property, role: 'EHS', accountId: 'acc-9', requesterId: 'acc-1', demoMode: true, roleMap: {}, isMoc: true });
    expect(r).toMatchObject({ ok: false, code: 'SCOPE_CHANGED' });
  });
  it('panel state exposes stale, floor reasons and the blocked gate', () => {
    const s = buildPanelState({
      issue: { key: 'GWP-1', summary: 's', descriptionText: '', labels: ['moc'], reporterId: 'acc-1' },
      property, subtasks: [], demoMode: true, roleMap: {}, accountId: 'acc-9',
    });
    expect(s.review).toMatchObject({ stale: true, staleAt: '2026-12-07T10:00:00Z', floorReasons: ['C-201 is in the PSV-205 relief sizing basis'] });
    expect(s.gate).toMatchObject({ authorizationReady: false, stale: true, pssrMissing: true });
    expect(s.signOffs[0].canSign).toBe(false);
  });
  it('panel state exposes pssrUpdatedAt and stored-key PSSR items', () => {
    const p = { ...property, review: { ...property.review, stale: false }, pssrKeys: ['GWP-2'], pssrUpdatedAt: '2026-12-07T09:01:00Z' };
    const s = buildPanelState({
      issue: { key: 'GWP-1', summary: 's', descriptionText: '', labels: ['moc'], reporterId: 'acc-1' },
      property: p, subtasks: [{ key: 'GWP-2', summary: 'PSSR', labels: ['guideword'], status: { category: { key: 'new' } } }],
      demoMode: true, roleMap: {}, accountId: 'acc-9',
    });
    expect(s.pssrUpdatedAt).toBe('2026-12-07T09:01:00Z');
    expect(s.pssr).toMatchObject({ total: 1, done: 0 });
    expect(s.pssr.items.map((i) => i.key)).toEqual(['GWP-2']);
  });
});

describe('collectPssrKeys (create-pssr-items, J-01)', () => {
  it('stored + labelled + title matches on live subtasks + created, no duplicates', () => {
    const keys = collectPssrKeys({
      stored: ['GWP-5'],
      subtasks: [
        { key: 'GWP-5', labels: [] },
        { key: 'GWP-6', labels: ['pssr'] },
        { key: 'GWP-7', labels: ['other'] },
      ],
      skipped: [{ key: 'GWP-7' }, { key: 'GWP-99' }, { key: null }],
      created: [{ key: 'GWP-8' }, { key: 'GWP-6' }],
    });
    expect(keys).toEqual(['GWP-5', 'GWP-6', 'GWP-7', 'GWP-8']);
  });
  it('junk input gives an empty list', () => {
    expect(collectPssrKeys({})).toEqual([]);
    expect(collectPssrKeys({ stored: 'x', subtasks: null, skipped: 5, created: undefined })).toEqual([]);
  });
});
