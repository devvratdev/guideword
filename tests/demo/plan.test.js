import { describe, expect, it } from 'vitest';
import {
  isEmpty,
  loadProgress,
  nextLoadBatch,
  nextResetBatch,
  pickIssueType,
  planItems,
  projectStyleLabel,
  recordedItems,
  withoutItem,
} from '../../src/demo/plan.js';

const PAGES = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
const MOCS = ['MOC-1', 'MOC-2', 'MOC-3', 'MOC-4'];
const ITEMS = planItems(PAGES, MOCS);

/** Simulates the loader: marks every item of a batch as created. */
const apply = (state, batch) => {
  const next = { pages: {}, issues: {}, parentPageId: null, ...state };
  for (const item of batch) {
    if (item.kind === 'parent') next.parentPageId = '100';
    else if (item.kind === 'page') next.pages = { ...next.pages, [item.key]: `id-${item.key}` };
    else next.issues = { ...next.issues, [item.key]: `GWS-${item.key.slice(4)}` };
  }
  return next;
};

describe('demo load plan', () => {
  it('has 1 parent + 12 pages + 4 issues', () => {
    expect(ITEMS).toHaveLength(17);
    expect(ITEMS[0].kind).toBe('parent');
  });

  it('runs in 6 small batches and then reports nothing left', () => {
    let state = null;
    const sizes = [];
    for (let i = 0; i < 20; i += 1) {
      const batch = nextLoadBatch(state, ITEMS);
      if (batch.length === 0) break;
      sizes.push(batch.length);
      state = apply(state, batch);
    }
    expect(sizes).toEqual([3, 3, 3, 3, 1, 4]);
    expect(loadProgress(state, ITEMS)).toEqual({ done: 17, total: 17 });
    expect(nextLoadBatch(state, ITEMS)).toEqual([]); // idempotent: second click creates nothing
  });

  it('never mixes Confluence and Jira items in one batch', () => {
    const state = apply(null, ITEMS.slice(0, 11));
    const batch = nextLoadBatch(state, ITEMS);
    expect(batch.map((i) => i.kind)).toEqual(['page', 'page']);
  });

  it('retries only missing items after a partial failure', () => {
    let state = apply(null, ITEMS.slice(0, 4));
    state = { ...state, pages: { ...state.pages } };
    delete state.pages.p2; // p2 failed
    const batch = nextLoadBatch(state, ITEMS);
    expect(batch[0]).toEqual({ kind: 'page', key: 'p2' });
    expect(batch.map((i) => i.key)).not.toContain('p1');
  });
});

describe('demo reset plan', () => {
  const full = apply(null, ITEMS);

  it('deletes issues first, then pages, then the parent last', () => {
    let state = full;
    const order = [];
    for (let i = 0; i < 20 && !isEmpty(state); i += 1) {
      const batch = nextResetBatch(state);
      order.push(batch.map((b) => b.kind).join(','));
      for (const item of batch) state = withoutItem(state, item);
    }
    expect(order[0]).toBe('issue,issue,issue,issue');
    expect(order.at(-1)).toBe('parent');
    expect(isEmpty(state)).toBe(true);
  });

  it('only lists recorded IDs', () => {
    const ids = recordedItems(full).map((i) => i.id);
    expect(ids).toHaveLength(17);
    expect(ids).toContain('100');
    expect(ids).toContain('GWS-1');
  });

  it('does not delete the parent while a child page is still recorded', () => {
    const state = { parentPageId: '100', pages: { p5: 'id-p5' }, issues: {} };
    expect(nextResetBatch(state)).toEqual([{ kind: 'page', key: 'p5', id: 'id-p5' }]);
  });

  it('treats a missing state as empty', () => {
    expect(isEmpty(null)).toBe(true);
    expect(nextResetBatch(null)).toEqual([]);
  });
});

describe('pickIssueType', () => {
  it('prefers Task, skips subtasks and epics', () => {
    const types = [
      { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 },
      { id: '2', name: 'Subtask', subtask: true, hierarchyLevel: -1 },
      { id: '3', name: 'Bug', subtask: false, hierarchyLevel: 0 },
      { id: '4', name: 'Task', subtask: false, hierarchyLevel: 0 },
    ];
    expect(pickIssueType(types).id).toBe('4');
  });
  it('falls back to any standard type', () => {
    expect(pickIssueType([{ id: '9', name: 'Change', subtask: false, hierarchyLevel: 0 }]).id).toBe('9');
  });
  it('returns null when nothing fits', () => {
    expect(pickIssueType([{ id: '2', name: 'Subtask', subtask: true }])).toBeNull();
    expect(pickIssueType(undefined)).toBeNull();
  });
});

describe('projectStyleLabel', () => {
  it('maps Jira styles to the names admins see', () => {
    expect(projectStyleLabel('classic')).toBe('Company-managed');
    expect(projectStyleLabel('next-gen')).toBe('Team-managed');
    expect(projectStyleLabel(undefined)).toBe('Unknown');
  });
});
