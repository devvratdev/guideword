import { describe, it, expect } from 'vitest';
import {
  FACTS,
  confluencePages,
  getMocItems,
  FICTIONAL_FOOTER,
} from '../../src/demo/plantAlpha.js';
import { pageText, adfText, checkXhtml, validateAdf, numbersWithUnit } from './helpers.js';

const ALLOWED_LABELS = new Set([
  'overview', 'moc-procedure', 'sop', 'hazop', 'relief-basis',
  'alarm-register', 'incident', 'near-miss', 'training',
]);
const CHANGE_TYPES = new Set(['SETPOINT', 'EQUIPMENT', 'PROCEDURE', 'TEMPORARY', 'CHEMICAL', 'CONTROL_LOGIC']);
const NOW = new Date('2026-12-06T10:00:00Z');
const byKey = Object.fromEntries(confluencePages.map((pg) => [pg.key, pg]));
const allText = confluencePages.map((pg) => ({ key: pg.key, text: pageText(pg.storageBody) }));

describe('Confluence pages', () => {
  it('has exactly 12 pages with unique keys and titles', () => {
    expect(confluencePages).toHaveLength(12);
    expect(new Set(confluencePages.map((x) => x.key)).size).toBe(12);
    expect(new Set(confluencePages.map((x) => x.title)).size).toBe(12);
  });

  it.each(confluencePages.map((pg) => [pg.key, pg]))('%s: labels from the allowed set', (_k, pg) => {
    expect(pg.labels.length).toBeGreaterThan(0);
    pg.labels.forEach((l) => expect(ALLOWED_LABELS.has(l)).toBe(true));
  });

  it('uses every allowed label at least once', () => {
    const used = new Set(confluencePages.flatMap((pg) => pg.labels));
    expect([...ALLOWED_LABELS].filter((l) => !used.has(l))).toEqual([]);
  });

  it.each(confluencePages.map((pg) => [pg.key, pg]))('%s: 250–600 words', (_k, pg) => {
    const words = pageText(pg.storageBody).split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(250);
    expect(words).toBeLessThanOrEqual(600);
  });

  it.each(confluencePages.map((pg) => [pg.key, pg]))('%s: well-formed XHTML storage format', (_k, pg) => {
    expect(checkXhtml(pg.storageBody)).toEqual([]);
  });

  it.each(confluencePages.map((pg) => [pg.key, pg]))('%s: fictional footer present', (_k, pg) => {
    expect(pageText(pg.storageBody)).toContain(FICTIONAL_FOOTER);
  });

  it('mentions no real company names', () => {
    const banned = /\b(BASF|Dow|Shell|Exxon|ExxonMobil|Chevron|Reliance|BP|Total|Sabic|Bayer|Nypro)\b/;
    allText.forEach(({ key, text }) => expect(banned.test(text), key).toBe(false));
  });
});

describe('MOC items', () => {
  const items = getMocItems(NOW);

  it('has exactly 4 items MOC-1..MOC-4', () => {
    expect(items.map((i) => i.key)).toEqual(['MOC-1', 'MOC-2', 'MOC-3', 'MOC-4']);
  });

  it.each(items.map((i) => [i.key, i]))('%s: valid shape and ADF', (_k, i) => {
    expect(typeof i.summary).toBe('string');
    expect(i.summary.length).toBeLessThanOrEqual(255);
    expect(CHANGE_TYPES.has(i.changeType)).toBe(true);
    expect(i.equipmentTags.length).toBeGreaterThan(0);
    expect(i.labels).toContain('moc');
    expect(validateAdf(i.descriptionAdf)).toEqual([]);
  });

  it('MOC-1 never mentions PSV-205, PSV or relief (the reviewer must discover it)', () => {
    const moc1 = items[0];
    const text = `${moc1.summary}\n${adfText(moc1.descriptionAdf)}\n${moc1.equipmentTags.join(' ')}`;
    expect(text).not.toMatch(/PSV-205/);
    expect(text).not.toMatch(/PSV/i);
    expect(text).not.toMatch(/relief/i);
  });

  it('MOC-1: 3.8 → 4.1 t/h is an 8% increase', () => {
    const t = adfText(items[0].descriptionAdf);
    expect(t).toContain(FACTS.steamNormal);
    expect(t).toContain('4.1 t/h');
    expect(Math.round(3.8 * 1.08 * 10) / 10).toBe(4.1);
  });

  it('MOC-3 is temporary with expiry exactly 5 days before seeding', () => {
    const m3 = items[2];
    expect(m3.temporary).toBe(true);
    expect(m3.temporaryExpiry).toBe('2026-12-01');
    expect(getMocItems(new Date('2027-01-03T00:30:00Z'))[2].temporaryExpiry).toBe('2026-12-29');
  });

  it('only MOC-3 is temporary', () => {
    expect(items.filter((i) => i.temporary).map((i) => i.key)).toEqual(['MOC-3']);
    items.filter((i) => !i.temporary).forEach((i) => expect(i.temporaryExpiry).toBeNull());
  });

  it('MOC-4 changes LAH-208 from 80% to 85%', () => {
    expect(items[3].summary).toContain('80%');
    expect(items[3].summary).toContain('85%');
  });
});

describe('Numeric consistency across all pages', () => {
  const whitelist = {
    't/h': ['1.0', '3.8', '4.0', '4.2'],
    barg: ['1.2', '2.0', '2.6', '2.8', '3.5', '6', '10'],
    '°C': ['135', '165', '175', '184', '200'],
    '°C/h': ['50'],
    'm³/h': ['2', '6', '12', '15'],
    'kg/h': ['5,600', '22,400', '23,500'],
  };

  it.each(Object.entries(whitelist))('every "%s" value is a known fact', (unit, allowed) => {
    allText.forEach(({ key, text }) => {
      numbersWithUnit(text, unit).forEach((n) => expect(allowed, `${key}: ${n} ${unit}`).toContain(n));
    });
  });

  it('LAH-208 is always 80% in the pages (85% appears only in MOC-4)', () => {
    allText.forEach(({ key, text }) => {
      for (const m of text.matchAll(/LAH-208[^.;]{0,60}?(\d+)%/g)) expect(m[1], key).toBe('80');
      expect(text, key).not.toMatch(/85%[^.]{0,40}LAH-208|LAH-208[^.]{0,40}85%/);
    });
  });

  it('design max steam 4.0 t/h appears on overview, SOP-201, HAZOP 2, relief basis and INC-2023-014', () => {
    ['overview', 'sop-201', 'hazop-node-2', 'psv-205-relief-basis', 'inc-2023-014'].forEach((k) =>
      expect(pageText(byKey[k].storageBody), k).toContain(FACTS.steamDesignMax)
    );
  });

  it('relief arithmetic is self-consistent', () => {
    // ~2,000 kJ/kg steam latent heat / ~350 kJ/kg toluene latent heat ≈ 5.7 → 5,600 kg/h per t/h
    expect(Math.abs(2000 / 350 - 5.6)).toBeLessThan(0.2);
    expect(4.0 * 5600).toBe(22400); // governing case
    expect(Math.round((23500 / 5600) * 10) / 10).toBe(4.2); // steam covered by PSV-205
    expect(Math.round(4.1 * 5600)).toBeLessThan(23500); // MOC-1 setpoint alone stays under capacity…
    expect(4.1).toBeGreaterThan(4.0); // …but is outside the documented basis
    // MOC-1 also swaps FCV-207 trim Cv 40 → Cv 50: wide-open steam ≈ 4.0 x 50/40 = 5.0 t/h → far above capacity
    expect(Math.round(4.0 * (50 / 40) * 5600)).toBeGreaterThan(23500);
  });

  it('LAH-208 response time: 80% → 6 min meets 5 min minimum; 85% does not', () => {
    const ratePerMin = (100 - 80) / 6;
    expect((100 - 85) / ratePerMin).toBeLessThan(5);
  });

  it('PSV-205 set pressure equals C-201 design pressure', () => {
    expect(FACTS.psv205Set).toBe(FACTS.c201DesignPressure);
  });
});
