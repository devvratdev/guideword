import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import {
  AUTH_INVALID,
  AUTH_NO_REVIEW,
  AUTH_STALE,
  PSSR_INVALID,
  PSSR_MISSING,
  isPssrItem,
  AUTHORIZATION_EXPRESSION,
  PSSR_EXPRESSION,
  computeGate,
  normalizeSubtask,
} from '../../src/engine/gate.js';

/**
 * Parity harness: the validator expressions are run VERBATIM as JavaScript (Jira expression syntax
 * used here — let, ?., ??, ?.[], template literals, filter/map/join/includes — is valid JS once
 * `let` statements are kept and the final expression is returned). computeGate must agree.
 */
function compile(expression) {
  const parts = expression.split(/;\s*\n/);
  const last = parts.pop();
  // eslint-disable-next-line no-new-func
  return new Function('issue', `${parts.map((p) => `${p};`).join('\n')}\nreturn (${last});`);
}
const authExpr = compile(AUTHORIZATION_EXPRESSION);
const pssrExpr = compile(PSSR_EXPRESSION);

const sub = (key, labels, cat) => ({ key, labels, status: { category: { key: cat } } });
const sign = { accountId: 'acc-1', at: '2026-12-06T10:00:00Z' };
const review = { severity: 4, likelihood: 3, aiRiskLevel: 'HIGH', hazards: [] };

const properties = {
  'no property': null,
  'empty property': {},
  'intake only': { schemaVersion: 1, intake: { equipmentTags: ['C-201'] } },
  'review null': { review: null, requiredApprovals: ['EHS'] },
  'review, no approvals': { review, requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'] },
  'review, approvals null': { review, requiredApprovals: ['PROCESS_ENGINEER'], approvals: null },
  'review, partial approvals': { review, requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'], approvals: { PROCESS_ENGINEER: sign } },
  'review, all approvals': {
    review,
    requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'],
    approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign },
  },
  'review, requiredApprovals missing': { review },
  'review, empty requiredApprovals': { review, requiredApprovals: [] },
  'risk rose after sign-off (VERY_HIGH needs PLANT_MANAGER)': {
    review,
    riskLevel: 'VERY_HIGH',
    requiredApprovals: ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS', 'PLANT_MANAGER'],
    approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign },
  },
  'approval set to null explicitly': { review, requiredApprovals: ['EHS'], approvals: { EHS: null } },
  'extra unknown approvals': { review, requiredApprovals: ['EHS'], approvals: { EHS: sign, HACKER: sign } },
  // J-01: keys stored by create-pssr-items, so stripping the label cannot hide an item.
  'all approvals + pssrKeys stored': {
    review,
    requiredApprovals: ['EHS'],
    approvals: { EHS: sign },
    pssrKeys: ['MOC-2', 'MOC-3'],
  },
  'pssrKeys stored, no review': { pssrKeys: ['MOC-2'] },
  'pssrKeys empty list': { review, requiredApprovals: [], approvals: {}, pssrKeys: [] },
  // J-03: the scope trigger marked the review stale and cleared approvals.
  'stale review (edited after approval)': { review: { ...review, stale: true }, requiredApprovals: ['EHS'], approvals: {} },
  'stale review with approvals left behind': { review: { ...review, stale: true }, requiredApprovals: ['EHS'], approvals: { EHS: sign } },
  'stale false': { review: { ...review, stale: false }, requiredApprovals: ['EHS'], approvals: { EHS: sign } },
};

const subtaskSets = {
  'no subtasks': [],
  'pssr all done': [sub('MOC-2', ['pssr'], 'done'), sub('MOC-3', ['pssr', 'x'], 'done')],
  'pssr one open': [sub('MOC-2', ['pssr'], 'done'), sub('MOC-3', ['pssr'], 'indeterminate')],
  'pssr two open': [sub('MOC-2', ['pssr'], 'new'), sub('MOC-3', ['pssr'], 'indeterminate')],
  'non-pssr open only': [sub('MOC-5', ['other'], 'new'), sub('MOC-6', [], 'indeterminate')],
  'label case matters (PSSR ≠ pssr)': [sub('MOC-7', ['PSSR'], 'new')],
  '15 subtasks, 3 pssr open': Array.from({ length: 15 }, (_, i) =>
    sub(`MOC-${10 + i}`, i % 5 === 0 ? ['pssr'] : ['task'], i % 5 === 0 ? 'new' : 'done')
  ),
  // A deleted subtask is simply no longer in issue.subtasks.
  'deleted pssr subtask (gone from list)': [sub('MOC-2', ['pssr'], 'done')],
  // J-01: label 'pssr' removed from open items (they keep 'guideword').
  'pssr label stripped, one open': [sub('MOC-2', ['guideword'], 'new'), sub('MOC-3', ['guideword'], 'done')],
  'pssr label stripped, all done': [sub('MOC-2', ['guideword'], 'done'), sub('MOC-3', [], 'done')],
};

const labelSets = { 'label moc': ['moc', 'guideword-demo'], 'no moc label': ['other'] };

describe('computeGate parity with both validator expressions (all states)', () => {
  for (const [pName, property] of Object.entries(properties)) {
    for (const [sName, subtasks] of Object.entries(subtaskSets)) {
      for (const [lName, labels] of Object.entries(labelSets)) {
      it(`${pName} × ${sName} × ${lName}`, () => {
        const issue = { properties: { guideword: property }, subtasks, labels };
        const gate = computeGate(property, subtasks, labels);
        expect(gate.authorization).toEqual(authExpr(issue));
        expect(gate.pssr).toEqual(pssrExpr(issue));
        expect(gate.authorizationReady).toBe(authExpr(issue) === true);
        expect(gate.blockers).toEqual([authExpr(issue), pssrExpr(issue)].filter((r) => r !== true));
      });
      }
    }
  }
});

describe('computeGate details', () => {
  it('no review → exact message, no missing list', () => {
    expect(computeGate(null, [])).toMatchObject({ authorizationReady: false, missingApprovals: [], authorization: AUTH_NO_REVIEW });
  });
  it('missing sign-offs listed in order', () => {
    const g = computeGate(properties['review, partial approvals'], []);
    expect(g.missingApprovals).toEqual(['OPERATIONS', 'EHS']);
    expect(g.authorization).toBe('Guideword: missing sign-off from Operations, EHS. Sign in the Guideword safety review panel.');
  });
  it('risk rose after sign-off → blocked on PLANT_MANAGER', () => {
    const g = computeGate(properties['risk rose after sign-off (VERY_HIGH needs PLANT_MANAGER)'], []);
    expect(g.missingApprovals).toEqual(['PLANT_MANAGER']);
  });
  it('PSSR counts and exact message', () => {
    const g = computeGate(properties['review, all approvals'], subtaskSets['pssr two open']);
    expect(g).toMatchObject({ authorizationReady: true, pssrOpen: ['MOC-2', 'MOC-3'], pssrTotal: 2, pssrDone: 0 });
    expect(g.pssr).toBe('Guideword: 2 PSSR item(s) still open: MOC-2, MOC-3. Complete them before Done.');
  });
  it('everything done → no blockers', () => {
    expect(computeGate(properties['review, all approvals'], subtaskSets['pssr all done']).blockers).toEqual([]);
  });
  it('corrupt requiredApprovals blocks (never more permissive than Jira)', () => {
    const g = computeGate({ review, requiredApprovals: 'EHS' }, []);
    expect(g).toMatchObject({ authorizationReady: false, authorization: AUTH_INVALID });
  });
  it('junk subtasks do not throw; missing status counts as open', () => {
    const g = computeGate(null, [null, 5, { key: 'MOC-9', labels: ['pssr'] }, { key: 'MOC-8' }]);
    expect(g.pssrOpen).toEqual(['MOC-9']);
    expect(computeGate(null, 'nope').pssr).toBe(true);
  });
  it('normalizeSubtask maps REST issues to the expression shape', () => {
    expect(
      normalizeSubtask({ key: 'MOC-2', fields: { labels: ['pssr'], status: { name: 'Done', statusCategory: { key: 'done' } } } })
    ).toEqual(sub('MOC-2', ['pssr'], 'done'));
    expect(normalizeSubtask({ key: 'MOC-3', fields: {} })).toEqual({ key: 'MOC-3', labels: [], status: { category: { key: null } } });
    expect(normalizeSubtask(null)).toBe(null);
  });
});

// ---------------------------------------------------------------------------
// The 8 named gate states (validator lab, D5): exact expected text for BOTH expressions,
// checked against the expressions run verbatim AND against computeGate.
// ---------------------------------------------------------------------------
const NEED3 = ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'];
const pssr = (n, done) => Array.from({ length: n }, (_, i) => sub(`GWS-${10 + i}`, ['pssr', 'guideword'], i < done ? 'done' : 'new'));
const EIGHT_STATES = [
  {
    name: '1 plain work item (no property, no moc label)',
    labels: ['other'], property: null, subtasks: [],
    auth: true, pssr: true,
  },
  {
    name: '2 MOC, no property yet',
    labels: ['moc'], property: null, subtasks: [],
    auth: AUTH_NO_REVIEW, pssr: true,
  },
  {
    name: '3 MOC, intake only (no review) — label removed does not bypass',
    labels: [], property: { schemaVersion: 1, intake: { changeType: 'SETPOINT' } }, subtasks: [],
    auth: AUTH_NO_REVIEW, pssr: true,
  },
  {
    name: '4 review, no sign-offs, PSSR open',
    labels: ['moc'], property: { review, requiredApprovals: NEED3, approvals: {} }, subtasks: pssr(8, 0),
    auth: 'Guideword: missing sign-off from Process engineer, Operations, EHS. Sign in the Guideword safety review panel.',
    pssr: 'Guideword: 8 PSSR item(s) still open: GWS-10, GWS-11, GWS-12, GWS-13, GWS-14, GWS-15, GWS-16, GWS-17. Complete them before Done.',
  },
  {
    name: '5 review, 1 of 3 signed (EHS), PSSR open',
    labels: ['moc'], property: { review, requiredApprovals: NEED3, approvals: { EHS: sign } }, subtasks: pssr(3, 1),
    auth: 'Guideword: missing sign-off from Process engineer, Operations. Sign in the Guideword safety review panel.',
    pssr: 'Guideword: 2 PSSR item(s) still open: GWS-11, GWS-12. Complete them before Done.',
  },
  {
    name: '6 all signed, PSSR open',
    labels: ['moc'], property: { review, requiredApprovals: NEED3, approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign } },
    subtasks: pssr(5, 4),
    auth: true, pssr: 'Guideword: 1 PSSR item(s) still open: GWS-14. Complete them before Done.',
  },
  {
    name: '7 all signed, all PSSR done',
    labels: ['moc'], property: { review, requiredApprovals: NEED3, approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign } },
    subtasks: pssr(5, 5),
    auth: true, pssr: true,
  },
  {
    name: '8 risk rose to VERY_HIGH after sign-off (PLANT_MANAGER added), PSSR done',
    labels: ['moc'],
    property: { review, riskLevel: 'VERY_HIGH', requiredApprovals: [...NEED3, 'PLANT_MANAGER'], approvals: { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign } },
    subtasks: pssr(2, 2),
    auth: 'Guideword: missing sign-off from Plant manager. Sign in the Guideword safety review panel.', pssr: true,
  },
];

describe('8 gate states: Jira expressions ≡ computeGate ≡ expected text', () => {
  for (const st of EIGHT_STATES) {
    it(st.name, () => {
      const issue = { properties: { guideword: st.property }, subtasks: st.subtasks, labels: st.labels };
      expect(authExpr(issue)).toEqual(st.auth);
      expect(pssrExpr(issue)).toEqual(st.pssr);
      const g = computeGate(st.property, st.subtasks, st.labels);
      expect(g.authorization).toEqual(st.auth);
      expect(g.pssr).toEqual(st.pssr);
    });
  }
  it('labels unknown → treated as an MOC (never more permissive than Jira)', () => {
    expect(computeGate(null, []).authorization).toBe(AUTH_NO_REVIEW);
  });
  it('non-string role in requiredApprovals blocks', () => {
    expect(computeGate({ review, requiredApprovals: [5] }, [], ['moc']).authorization).toBe(AUTH_INVALID);
  });
});

describe('J-01 / J-02 / J-03 / J-15: gate holes closed', () => {
  const NEED = ['PROCESS_ENGINEER', 'OPERATIONS', 'EHS'];
  const signedAll = { PROCESS_ENGINEER: sign, OPERATIONS: sign, EHS: sign };
  const run = (property, subtasks, labels = ['moc']) => {
    const issue = { properties: { guideword: property }, subtasks, labels };
    const g = computeGate(property, subtasks, labels);
    expect(g.authorization).toEqual(authExpr(issue));
    expect(g.pssr).toEqual(pssrExpr(issue));
    return g;
  };
  it('J-01: stripping the pssr label from open items does NOT open Done', () => {
    const p = { review, requiredApprovals: NEED, approvals: signedAll, pssrKeys: ['GWP-32', 'GWP-33', 'GWP-34'] };
    const subs = [sub('GWP-32', ['guideword'], 'new'), sub('GWP-33', [], 'new'), sub('GWP-34', ['guideword'], 'done')];
    const g = run(p, subs);
    expect(g.pssr).toBe('Guideword: 2 PSSR item(s) still open: GWP-32, GWP-33. Complete them before Done.');
    expect(g).toMatchObject({ pssrTotal: 3, pssrDone: 1, pssrKeys: ['GWP-32', 'GWP-33', 'GWP-34'] });
  });
  it('J-01: label stripped AND key not stored (legacy) → no items → J-02 blocks anyway', () => {
    const g = run({ review, requiredApprovals: NEED, approvals: signedAll }, [sub('GWP-32', ['guideword'], 'new')]);
    expect(g.pssr).toBe(PSSR_MISSING);
    expect(g.pssrMissing).toBe(true);
  });
  it('J-02: review saved, no PSSR checklist → Done blocked with the exact message', () => {
    const g = run({ review, requiredApprovals: NEED, approvals: signedAll }, []);
    expect(g.pssr).toBe('Guideword: PSSR checklist has not been created yet. Create PSSR items before Done.');
    expect(g.blockers).toEqual([PSSR_MISSING]);
  });
  it('J-02: no review yet → PSSR gate does not add a second message', () => {
    expect(run({ intake: {} }, []).pssr).toBe(true);
    expect(run(null, [], ['other']).pssr).toBe(true);
  });
  it('J-02: a PSSR subtask itself (no property, no moc label) passes both gates', () => {
    const g = run(null, [], ['pssr', 'guideword']);
    expect(g.blockers).toEqual([]);
  });
  it('J-03: stale review blocks authorization even with every sign-off present', () => {
    const g = run({ review: { ...review, stale: true }, requiredApprovals: NEED, approvals: signedAll }, []);
    expect(g.authorization).toBe('Guideword: the change was edited after review. Re-run the AI safety review and sign-offs.');
    expect(g.authorization).toBe(AUTH_STALE);
    expect(g.stale).toBe(true);
  });
  it('J-15: no-review message is neutral for In Progress and Done', () => {
    expect(AUTH_NO_REVIEW).toBe('Guideword: run the AI safety review before this change can start or close.');
    expect(run({ intake: {} }, []).authorization).toBe(AUTH_NO_REVIEW);
  });
  it('corrupt pssrKeys blocks in JS (Jira would fail to evaluate and block)', () => {
    expect(computeGate({ review, requiredApprovals: [], pssrKeys: 'GWP-32' }, []).pssr).toBe(PSSR_INVALID);
    expect(computeGate({ review, requiredApprovals: [], pssrKeys: [5] }, []).pssr).toBe(PSSR_INVALID);
  });
  it('isPssrItem: label OR stored key', () => {
    expect(isPssrItem(sub('A-1', ['pssr'], 'new'), null)).toBe(true);
    expect(isPssrItem(sub('A-1', [], 'new'), { pssrKeys: ['A-1'] })).toBe(true);
    expect(isPssrItem(sub('A-2', [], 'new'), { pssrKeys: ['A-1'] })).toBe(false);
    expect(isPssrItem(null, null)).toBe(false);
  });
});

describe('manifest.yml carries the validator expressions verbatim', () => {
  const manifest = parse(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8'));
  const validators = manifest.modules['jira:workflowValidator'];
  const byKey = Object.fromEntries(validators.map((v) => [v.key, v]));
  it('gate-authorization', () => {
    expect(byKey['gate-authorization'].expression).toBe(AUTHORIZATION_EXPRESSION);
    expect(byKey['gate-authorization'].name).toBe('Guideword: authorization gate');
  });
  it('gate-pssr', () => {
    expect(byKey['gate-pssr'].expression).toBe(PSSR_EXPRESSION);
    expect(byKey['gate-pssr'].name).toBe('Guideword: PSSR gate');
  });
  it('the scope trigger is wired with ignoreSelf and a summary/description filter', () => {
    const t = manifest.modules.trigger.find((x) => x.key === 'moc-scope-changed');
    expect(t.events).toEqual(['avi:jira:updated:issue']);
    expect(t.filter.ignoreSelf).toBe(true);
    expect(t.filter.expression).toContain("i.fieldId == 'description'");
    expect(manifest.modules.function.find((f) => f.key === t.function).handler).toBe('index.mocScopeChanged');
  });
  it('expressions stay well under the 10,000 character limit', () => {
    expect(AUTHORIZATION_EXPRESSION.length).toBeLessThan(1000);
    expect(PSSR_EXPRESSION.length).toBeLessThan(1000);
  });
});
