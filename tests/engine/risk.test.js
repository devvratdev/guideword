import { describe, expect, it } from 'vitest';
import { level, maxLevel, rank, score } from '../../src/engine/risk.js';

describe('score', () => {
  it('multiplies severity and likelihood', () => {
    expect(score(1, 1)).toBe(1);
    expect(score(4, 3)).toBe(12);
    expect(score(5, 5)).toBe(25);
  });
  it.each([
    [0, 3],
    [6, 1],
    [2.5, 2],
    ['3', 3],
    [null, 2],
    [3, undefined],
    [NaN, 1],
    [Infinity, 1],
  ])('rejects severity=%s likelihood=%s with a clear error', (s, l) => {
    expect(() => score(s, l)).toThrow(/must be a whole number from 1 to 5/);
  });
});

describe('level', () => {
  it.each([
    [1, 'LOW'],
    [4, 'LOW'],
    [5, 'MEDIUM'],
    [9, 'MEDIUM'],
    [10, 'HIGH'],
    [16, 'HIGH'],
    [17, 'VERY_HIGH'],
    [25, 'VERY_HIGH'],
  ])('score %i → %s', (s, expected) => {
    expect(level(s)).toBe(expected);
  });
  it.each([0, 26, 3.5, '10', null])('rejects %s', (v) => {
    expect(() => level(v)).toThrow(/whole number from 1 to 25/);
  });
  it('every cell of the 5x5 matrix has a level', () => {
    for (let s = 1; s <= 5; s += 1) for (let l = 1; l <= 5; l += 1) expect(rank(level(score(s, l)))).toBeGreaterThanOrEqual(0);
  });
});

describe('rank / maxLevel', () => {
  it('orders levels', () => {
    expect(maxLevel('LOW', 'HIGH')).toBe('HIGH');
    expect(maxLevel('VERY_HIGH', 'MEDIUM')).toBe('VERY_HIGH');
    expect(() => rank('CRITICAL')).toThrow(/Unknown risk level/);
  });
});
