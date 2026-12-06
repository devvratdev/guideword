import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Guards the rovo:skill format rules (Forge docs: SKILL.md frontmatter + body ≤ 500 lines). */
const raw = readFileSync(new URL('../../skills/moc-safety-review/SKILL.md', import.meta.url), 'utf8');
const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw.replace(/\r\n/g, '\n'));
const field = (k) => new RegExp(`^${k}: (.+)$`, 'm').exec(front)?.[1]?.trim();
const manifest = readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8');

describe('rovo:skill moc-safety-review', () => {
  it('name matches the folder and the naming rule', () => {
    expect(field('name')).toBe('moc-safety-review');
    expect(field('name')).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(field('name').length).toBeLessThanOrEqual(55);
  });
  it('description is 50–1024 characters', () => {
    expect(field('description').length).toBeGreaterThanOrEqual(50);
    expect(field('description').length).toBeLessThanOrEqual(1024);
  });
  it('allowed-tools includes every dependency tool', () => {
    const allowed = field('allowed-tools').split(/\s+/);
    for (const t of ['get-change-context', 'save-safety-review', 'create-pssr-items']) expect(allowed).toContain(t);
  });
  it('body is at most 500 lines and documents the guidewords and hazardsJson fields', () => {
    expect(body.split('\n').length).toBeLessThanOrEqual(500);
    for (const g of ['NO', 'MORE', 'LESS', 'AS WELL AS', 'PART OF', 'REVERSE', 'OTHER THAN']) expect(body).toContain(`| ${g} |`);
    for (const f of ['guideword', 'parameter', 'cause', 'consequence', 'safeguards', 'sourceTitle', 'sourceUrl']) expect(body).toContain(f);
  });
  it('the referenced file exists', () => {
    expect(body).toContain('references/osha-moc-checklist.md');
    expect(() => readFileSync(new URL('../../skills/moc-safety-review/references/osha-moc-checklist.md', import.meta.url))).not.toThrow();
  });
  it('app.rovo metadata stays within limits', () => {
    const tag = /\n {4}tag: (\S+)/.exec(manifest)[1];
    const desc = /\n {4}description: (.+)/.exec(manifest.slice(manifest.indexOf('\n  rovo:')))[1];
    const kw = manifest.slice(manifest.indexOf('    keywords:')).split('\n').slice(1).filter((l) => /^ {6}- /.test(l)).map((l) => l.trim().slice(2));
    expect(tag.length).toBeLessThanOrEqual(8);
    expect(desc.length).toBeLessThanOrEqual(100);
    expect(kw.join('').length).toBeLessThanOrEqual(50);
  });
});
