import { describe, expect, it } from 'vitest';
import { callerAccountId, citableSources, parseFactor, resolveIssueKey } from '../../src/actions/shared.js';
import { buildReview, buildReviewComment, nextSteps } from '../../src/actions/reviewModel.js';
import { isNearDuplicate, normalizeTitle, parseExtraItems, pickSubtaskType, planPssr, pssrDescription } from '../../src/actions/pssrPlan.js';
import { buildLessonsCql, buildLessonsJql, cleanExcerpt, searchTerms } from '../../src/actions/lessonsQuery.js';
import { pssrTemplate } from '../../src/engine/rules.js';
import { checkPropertySize, parseHazards } from '../../src/engine/validate.js';
import { computeGate } from '../../src/engine/gate.js';

const SITE = 'https://plant-alpha.atlassian.net';
const RELIEF = { url: `${SITE}/wiki/spaces/ENGS/pages/101/PSV-205+relief+sizing+basis`, title: 'PSV-205 relief sizing basis' };
const HAZOP = { url: `${SITE}/wiki/spaces/ENGS/pages/102/HAZOP+Node+2`, title: 'HAZOP Node 2: C-201 + E-202' };

const hazard = (over = {}) => ({
  guideword: 'MORE',
  parameter: 'steam flow',
  cause: 'E-202 steam raised to 4.1 t/h',
  consequence: 'Relief load above the PSV-205 governing case',
  safeguards: ['TIC-206', 'PSV-205'],
  sourceTitle: RELIEF.title,
  sourceUrl: RELIEF.url,
  ...over,
});

const floorHigh = { floor: 'HIGH', reasons: ['E-202 is in the PSV-205 relief sizing basis'] };
const intake = { changeType: 'SETPOINT', equipmentTags: ['E-202', 'C-201'], temporary: false, temporaryExpiry: null };

function review(over = {}) {
  const parsed = parseHazards(JSON.stringify([hazard(), hazard({ guideword: 'LESS', parameter: 'reflux', sourceUrl: HAZOP.url, sourceTitle: 'x' })]), {
    contextSources: [RELIEF, HAZOP],
  });
  return buildReview({
    previous: null,
    intake,
    tags: ['E-202', 'C-201'],
    severity: 3,
    likelihood: 2,
    hazards: parsed.hazards,
    summary: 'Raises reboiler steam. Relief case exceeded.',
    floor: floorHigh,
    accountId: 'acc-1',
    now: new Date('2026-12-06T10:00:00Z'),
    ...over,
  });
}

describe('shared: issue key, identity, factors', () => {
  it('resolves keys from plain keys, phrases and URLs', () => {
    expect(resolveIssueKey({ issueKey: 'GWS-6' })).toBe('GWS-6');
    expect(resolveIssueKey({ issueKey: 'review moc gws-6 please' })).toBe('GWS-6');
    expect(resolveIssueKey({ issueKey: 'https://x-1.atlassian.net/browse/GWS-7' })).toBe('GWS-7');
  });
  it('falls back to the issue in context, ignores bad context', () => {
    expect(resolveIssueKey({ context: { jira: { issueKey: 'GWS-9' } } })).toBe('GWS-9');
    expect(resolveIssueKey({ issueKey: '', context: { jira: { issueKey: 1 } } })).toBeNull();
    expect(resolveIssueKey({})).toBeNull();
    expect(resolveIssueKey(null)).toBeNull();
  });
  it('takes identity only from the invocation context', () => {
    expect(callerAccountId({ principal: { accountId: '5b10a2844c20165700ede21g' } })).toBe('5b10a2844c20165700ede21g');
    expect(callerAccountId({ accountId: 'abc:123' })).toBe('abc:123');
    expect(callerAccountId({})).toBeNull();
    expect(callerAccountId({ principal: { accountId: '<script>' } })).toBeNull();
  });
  it('parses severity and likelihood strictly', () => {
    expect(parseFactor('severity', 4)).toEqual({ ok: true, value: 4 });
    expect(parseFactor('severity', '5')).toEqual({ ok: true, value: 5 });
    for (const bad of [0, 6, 2.5, '3.0', 'high', null, undefined, NaN]) expect(parseFactor('severity', bad).ok).toBe(false);
  });
  it('adds related MOCs to citable sources', () => {
    const s = citableSources({ contextSources: [RELIEF], relatedMocs: [{ key: 'GWS-8', summary: 'Temp hose', url: `${SITE}/browse/GWS-8` }] });
    expect(s).toHaveLength(2);
    expect(s[1].title).toBe('GWS-8: Temp hose');
  });
});

describe('reviewModel.buildReview', () => {
  it('final risk is max(AI, floor) and the floor is reported as raising it', () => {
    const r = review(); // 3 x 2 = 6 MEDIUM, floor HIGH
    expect(r.aiLevel).toBe('MEDIUM');
    expect(r.finalRisk).toBe('HIGH');
    expect(r.floorRaised).toBe(true);
    expect(r.property.riskLevel).toBe('HIGH');
    expect(r.property.requiredApprovals).toEqual(['PROCESS_ENGINEER', 'OPERATIONS', 'EHS']);
    expect(r.property.review.reviewedBy).toBe('acc-1');
    expect(r.property.schemaVersion).toBe(1);
  });
  it('AI can raise above the floor', () => {
    const r = review({ severity: 5, likelihood: 4 });
    expect(r.finalRisk).toBe('VERY_HIGH');
    expect(r.floorRaised).toBe(false);
    expect(r.required).toContain('PLANT_MANAGER');
  });
  it('a "LOW" attempt (1x1) can never go below the floor', () => {
    const r = review({ severity: 1, likelihood: 1 });
    expect(r.aiLevel).toBe('LOW');
    expect(r.finalRisk).toBe('HIGH');
  });
  it('keeps sign-offs when the level stays the same', () => {
    const previous = { ...review().property, approvals: { PROCESS_ENGINEER: { accountId: 'a', at: 't' } } };
    const r = review({ previous });
    expect(r.approvalsCleared).toBe(false);
    expect(r.property.approvals.PROCESS_ENGINEER).toBeTruthy();
    expect(r.missingApprovals).toEqual(['OPERATIONS', 'EHS']);
    expect(r.property.review.reviewCount).toBe(2);
  });
  it('clears all sign-offs and says why when the level rises', () => {
    const previous = { ...review().property, approvals: { PROCESS_ENGINEER: { accountId: 'a', at: 't' }, EHS: { accountId: 'b', at: 't' } } };
    const r = review({ previous, severity: 5, likelihood: 5 });
    expect(r.approvalsCleared).toBe(true);
    expect(r.property.approvals).toEqual({});
    expect(r.clearedReason).toMatch(/HIGH to VERY_HIGH/);
    expect(r.property.approvalsNote).toMatch(/cleared/);
    expect(nextSteps(r, { issueKey: 'GWS-6' })[0]).toMatch(/cleared/);
  });
  it('never overwrites human intake, keeps unknown keys and the comment id', () => {
    const previous = { schemaVersion: 1, intake: { changeType: 'EQUIPMENT', equipmentTags: ['P-204A'] }, demo: { seedKey: 'MOC-1' }, review: { commentId: '10042', reviewCount: 3 } };
    const r = review({ previous });
    expect(r.property.intake.changeType).toBe('EQUIPMENT');
    expect(r.property.intake.equipmentTags).toEqual(['P-204A']);
    expect(r.property.demo).toEqual({ seedKey: 'MOC-1' });
    expect(r.property.review.commentId).toBe('10042');
    expect(r.property.review.reviewCount).toBe(4);
  });
  it('fills intake from context when the property has none', () => {
    expect(review().property.intake).toEqual(intake);
  });
  it('the saved property opens the authorization gate only after all sign-offs', () => {
    const p = review().property;
    expect(computeGate(p, []).authorizationReady).toBe(false);
    const signed = { ...p, approvals: Object.fromEntries(p.requiredApprovals.map((r) => [r, { accountId: 'x', at: 't' }])) };
    expect(computeGate(signed, []).authorizationReady).toBe(true);
  });
  it('stays well inside the property budget with 8 maximum-size hazards', () => {
    const big = Array.from({ length: 8 }, (_, i) =>
      hazard({ parameter: 'p'.repeat(80) + i, cause: 'c'.repeat(400), consequence: 'q'.repeat(400), safeguards: Array(10).fill('s'.repeat(150)) })
    );
    const parsed = parseHazards(JSON.stringify(big), { contextSources: [RELIEF] });
    expect(parsed.ok).toBe(true);
    const r = review({ hazards: parsed.hazards, summary: 'x'.repeat(1000) });
    expect(checkPropertySize(r.property).ok).toBe(true);
  });
});

describe('reviewModel.buildReviewComment (ADF)', () => {
  const walk = (n, fn) => {
    fn(n);
    for (const c of n.content ?? []) walk(c, fn);
  };
  it('is valid-looking ADF with risk, floor reason, linked sources and sign-offs', () => {
    const r = review();
    const doc = buildReviewComment({ result: r, hazards: r.property.review.hazards, summary: r.property.review.summary, floorReasons: floorHigh.reasons, issueKey: 'GWS-6' });
    expect(doc).toMatchObject({ type: 'doc', version: 1 });
    const texts = [];
    const links = [];
    walk(doc, (n) => {
      if (n.type === 'text') {
        expect(n.text.length).toBeGreaterThan(0);
        texts.push(n.text);
        for (const m of n.marks ?? []) if (m.type === 'link') links.push(m.attrs.href);
      }
      if (n.type === 'paragraph') expect(Array.isArray(n.content)).toBe(true);
    });
    const all = texts.join(' ');
    expect(all).toMatch(/Final risk: High/);
    expect(all).toMatch(/rule floor raised the risk/);
    expect(all).toMatch(/Process engineer, Operations, EHS/);
    expect(all).toMatch(/not an approval/);
    expect(all).not.toMatch(/\bsafe\b/i);
    expect(links).toEqual([RELIEF.url, HAZOP.url]);
    expect(doc.content.find((n) => n.type === 'panel').attrs.panelType).toBe('error');
  });
  it('shows engineering judgment without a link and caps the list at 3', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...hazard(), parameter: `p${i}`, sourceUrl: 'engineering judgment', sourceTitle: 'Engineering judgment' }));
    const r = review();
    const doc = buildReviewComment({ result: r, hazards: many, summary: 's', floorReasons: [], issueKey: 'GWS-6' });
    const list = doc.content.find((n) => n.type === 'bulletList');
    expect(list.content).toHaveLength(3);
    expect(JSON.stringify(doc)).not.toMatch(/"link"/);
    expect(JSON.stringify(doc)).toMatch(/\+2 more hazard/);
  });
});

describe('pssrPlan', () => {
  const template = pssrTemplate('SETPOINT', ['E-202', 'C-201'], { reliefBasis: true });
  it('normalizes titles (case, punctuation, ellipsis, unicode)', () => {
    expect(normalizeTitle('Update  P&IDs — for C-201…')).toBe('update p ids for c 201');
    expect(normalizeTitle('ＡＢＣ')).toBe('abc');
  });
  it('plans every template item on a fresh MOC', () => {
    const p = planPssr(template, [], []);
    expect(p.toCreate).toHaveLength(template.length);
    expect(p.skipped).toHaveLength(0);
  });
  it('second run is a no-op (idempotent) and reports the existing keys', () => {
    const existing = template.map((t, i) => ({ key: `GWS-${20 + i}`, summary: t.title, labels: ['pssr'] }));
    const p = planPssr(template, [], existing);
    expect(p.toCreate).toHaveLength(0);
    expect(p.skipped.map((s) => s.key)).toEqual(existing.map((e) => e.key));
  });
  it('dedupes extras against template, each other and existing subtasks', () => {
    const extras = parseExtraItems(JSON.stringify(['Confirm FCV-207 trim matches the relief basis', 'confirm fcv-207 TRIM matches the relief basis!', template[0].title])).items;
    const p = planPssr(template, extras, [{ key: 'GWS-30', summary: template[1].title.toUpperCase(), labels: [] }]);
    expect(p.toCreate.filter((i) => i.source === 'extra')).toHaveLength(1);
    expect(p.skipped).toEqual([{ title: template[1].title, key: 'GWS-30', reason: 'a subtask with this title exists but is not labelled pssr' }]);
  });
  it('skips reworded extras seen live on GWS-6 (Verify vs Confirm) and enforces the per-MOC cap', () => {
    const existing = [
      ...template.map((t, i) => ({ key: `GWS-${10 + i}`, summary: t.title, labels: ['pssr'] })),
      { key: 'GWS-15', summary: 'Confirm FCV-207 Cv 50 trim installation and stroke test', labels: ['pssr'] },
      { key: 'GWS-16', summary: 'Verify PSV-205 capacity against new Cv 50 steam limit', labels: ['pssr'] },
      { key: 'GWS-17', summary: 'Update TIC-206/FCV-207 alarm response times in SOP-201', labels: ['pssr'] },
    ];
    const extras = parseExtraItems(
      JSON.stringify([
        'Verify FCV-207 Cv 50 trim installation and stroke test',
        'Confirm PSV-205 capacity is adequate for new maximum steam flow',
        'Calibrate FT-207 steam flow transmitter',
        'Walk down E-202 condensate drain',
      ])
    ).items;
    const p = planPssr(template, extras, existing);
    expect(p.skipped.find((s) => s.title.startsWith('Verify FCV-207'))).toMatchObject({ key: 'GWS-15' });
    // 3 extras already exist → only 1 more allowed.
    expect(p.toCreate.map((i) => i.title)).toHaveLength(1);
    expect(p.skipped.filter((s) => /limit of 4/.test(s.reason)).length).toBeGreaterThanOrEqual(1);
    // A fresh MOC with the same extras: none of the template items is mistaken for a twin.
    const fresh = planPssr(template, extras.slice(2), []);
    expect(fresh.toCreate).toHaveLength(template.length + 2);
  });
  it('near-duplicate check keeps different checks apart', () => {
    expect(isNearDuplicate('Verify FCV-207 trim', 'Confirm FCV-207 trim')).toBe(true);
    expect(isNearDuplicate(template[1].title, template[2].title)).toBe(false);
    expect(isNearDuplicate('Calibrate FT-207', 'Calibrate FT-208')).toBe(false);
    expect(isNearDuplicate('x', 'x')).toBe(false);
  });
  it('parses extra items defensively', () => {
    expect(parseExtraItems(undefined)).toEqual({ ok: true, items: [], warnings: [] });
    expect(parseExtraItems('  ')).toEqual({ ok: true, items: [], warnings: [] });
    expect(parseExtraItems('not json').ok).toBe(false);
    expect(parseExtraItems('{"a":1}').ok).toBe(false);
    const many = parseExtraItems(JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ title: `Check ${i}`, why: 'w' }))));
    expect(many.items).toHaveLength(8);
    expect(many.warnings[0]).toMatch(/first 8/);
    const fenced = parseExtraItems('```json\n["A\\u0000 check", {"title":"' + 'x'.repeat(300) + '"}, {"nope":1}]\n```');
    expect(fenced.items[0].title).toBe('A check');
    expect(fenced.items[1].title.length).toBeLessThanOrEqual(120);
    expect(fenced.warnings).toHaveLength(1);
  });
  it('picks the subtask issue type', () => {
    expect(pickSubtaskType([{ id: '1', name: 'Task', subtask: false }, { id: '2', name: 'Sub-task', subtask: true }])).toMatchObject({ id: '2' });
    expect(pickSubtaskType([{ id: '3', name: 'Teilaufgabe', subtask: true }])).toMatchObject({ id: '3' });
    expect(pickSubtaskType([{ id: '4', name: 'Child', hierarchyLevel: -1 }])).toMatchObject({ id: '4' });
    expect(pickSubtaskType([{ id: '1', name: 'Task' }])).toBeNull();
    expect(pickSubtaskType(undefined)).toBeNull();
  });
  it('builds an ADF description with the OSHA reference', () => {
    const d = pssrDescription(template[0], 'GWS-6');
    expect(JSON.stringify(d)).toMatch(/OSHA 29 CFR 1910\.119\(i\)\(2\)/);
    expect(JSON.stringify(d)).toMatch(/GWS-6/);
  });
});

describe('lessonsQuery', () => {
  it('extracts tags and keywords, drops stop words', () => {
    const t = searchTerms('Past incidents with reboiler overpressure on C-201', 'psv-205');
    expect(t.tags).toEqual(['PSV-205', 'C-201']);
    expect(t.words).toEqual(['reboiler', 'overpressure']);
  });
  it('cannot break out of the query string (injection)', () => {
    const t = searchTerms('x" OR space = "SECRET" OR text ~ "a\\', '"; DROP');
    const cql = buildLessonsCql(t, 'incident', 'ENGS');
    expect(cql).not.toMatch(/SECRET"/);
    expect((cql.match(/"/g) ?? []).length % 2).toBe(0);
    expect(cql).toMatch(/^type = page AND space = "ENGS" AND label = "incident" AND \(/);
  });
  it('returns null queries when there is nothing to search', () => {
    const t = searchTerms('the and of', '');
    expect(buildLessonsCql(t, 'incident', 'ENGS')).toBeNull();
    expect(buildLessonsJql(t, 'GWS')).toBeNull();
  });
  it('builds JQL restricted to the project and ignores bad keys', () => {
    const t = searchTerms('steam', 'E-202');
    expect(buildLessonsJql(t, 'GWS')).toBe('project = "GWS" AND labels in ("moc", "incident", "near-miss") AND (text ~ "\\"E-202\\"" OR text ~ "steam") ORDER BY created DESC');
    expect(buildLessonsJql(t, 'bad key"')).toMatch(/^labels in/);
    expect(buildLessonsCql(t, 'near-miss', 'bad"space')).toMatch(/^type = page AND label = "near-miss"/);
  });
  it('cleans excerpts', () => {
    expect(cleanExcerpt('@@@hl@@@C-201@@@endhl@@@ pressure &amp; <b>trip</b>')).toBe('C-201 pressure trip');
    expect(cleanExcerpt('a'.repeat(1000)).length).toBe(400);
  });
});
