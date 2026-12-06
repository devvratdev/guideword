import { describe, expect, it } from 'vitest';
import {
  AUTH_INVALID,
  AUTH_NO_REVIEW,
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
};

describe('computeGate parity with both validator expressions (all states)', () => {
  for (const [pName, property] of Object.entries(properties)) {
    for (const [sName, subtasks] of Object.entries(subtaskSets)) {
      it(`${pName} × ${sName}`, () => {
        const issue = { properties: { guideword: property }, subtasks };
        const gate = computeGate(property, subtasks);
        expect(gate.authorization).toEqual(authExpr(issue));
        expect(gate.pssr).toEqual(pssrExpr(issue));
        expect(gate.authorizationReady).toBe(authExpr(issue) === true);
        expect(gate.blockers).toEqual([authExpr(issue), pssrExpr(issue)].filter((r) => r !== true));
      });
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
    expect(g.authorization).toBe('Guideword: missing sign-off from OPERATIONS, EHS');
  });
  it('risk rose after sign-off → blocked on PLANT_MANAGER', () => {
    const g = computeGate(properties['risk rose after sign-off (VERY_HIGH needs PLANT_MANAGER)'], []);
    expect(g.missingApprovals).toEqual(['PLANT_MANAGER']);
  });
  it('PSSR counts and exact message', () => {
    const g = computeGate(properties['review, all approvals'], subtaskSets['pssr two open']);
    expect(g).toMatchObject({ authorizationReady: true, pssrOpen: ['MOC-2', 'MOC-3'], pssrTotal: 2, pssrDone: 0 });
    expect(g.pssr).toBe('Guideword: 2 PSSR item(s) still open: MOC-2, MOC-3');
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
