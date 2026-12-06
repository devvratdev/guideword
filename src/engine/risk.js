/**
 * 5x5 risk matrix (pure). Matches Plant Alpha MOC Procedure v3, section 3:
 * score = severity x likelihood; LOW 1–4, MEDIUM 5–9, HIGH 10–16, VERY_HIGH 17–25.
 */

export const LEVELS = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH']);

export const LEVEL_LABELS = Object.freeze({
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  VERY_HIGH: 'Very high',
});

function assertFactor(name, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new RangeError(`${name} must be a whole number from 1 to 5 (got ${JSON.stringify(value)}).`);
  }
}

/** severity x likelihood, both integers 1–5. */
export function score(severity, likelihood) {
  assertFactor('severity', severity);
  assertFactor('likelihood', likelihood);
  return severity * likelihood;
}

/** Risk level for a score from 1 to 25. */
export function level(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 25) {
    throw new RangeError(`score must be a whole number from 1 to 25 (got ${JSON.stringify(value)}).`);
  }
  if (value <= 4) return 'LOW';
  if (value <= 9) return 'MEDIUM';
  if (value <= 16) return 'HIGH';
  return 'VERY_HIGH';
}

export const isLevel = (v) => typeof v === 'string' && LEVELS.includes(v);

/** Numeric rank of a level (LOW 0 … VERY_HIGH 3). Throws on unknown levels. */
export function rank(lvl) {
  const i = LEVELS.indexOf(lvl);
  if (i < 0) throw new RangeError(`Unknown risk level ${JSON.stringify(lvl)}. Use one of ${LEVELS.join(', ')}.`);
  return i;
}

/** The higher of two levels. */
export const maxLevel = (a, b) => (rank(a) >= rank(b) ? a : b);
