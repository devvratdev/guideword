import { byteLength } from '../engine/validate.js';
import { excerpt } from './text.js';

/**
 * Ranking and size budget for gathered context (pure).
 */

export const MAX_PAGES = 8;
export const MAX_CANDIDATES = 16;
export const MAX_RELATED = 10;
export const PAGE_EXCERPT = 1500;
export const PROCEDURE_EXCERPT = 3000;
export const MAX_CONTEXT_BYTES = 100_000;

/** Labels that make a page more useful for a safety review. */
export const LABEL_WEIGHT = Object.freeze({
  'relief-basis': 9,
  hazop: 8,
  incident: 7,
  'near-miss': 6,
  'alarm-register': 5,
  sop: 4,
  training: 3,
  overview: 2,
});

export const labelWeight = (labels) =>
  Math.max(0, ...(Array.isArray(labels) ? labels : []).map((l) => LABEL_WEIGHT[String(l).toLowerCase()] ?? 0));

/**
 * hitsByTag: { 'E-202': [{ id, title }...], ... } from one CQL search per tag.
 * Returns candidate page ids, most tag hits first (ties: first-seen order), capped.
 */
export function rankCandidates(hitsByTag, { exclude = [], max = MAX_CANDIDATES, pinned = [] } = {}) {
  const skip = new Set(exclude.map(String));
  const score = new Map();
  const order = [];
  for (const id of pinned.map(String)) {
    if (skip.has(id) || score.has(id)) continue;
    score.set(id, 1000);
    order.push(id);
  }
  for (const hits of Object.values(hitsByTag ?? {})) {
    for (const h of Array.isArray(hits) ? hits : []) {
      const id = String(h?.id ?? '');
      if (!id || skip.has(id)) continue;
      if (!score.has(id)) {
        score.set(id, 0);
        order.push(id);
      }
      score.set(id, score.get(id) + 1);
    }
  }
  return order
    .map((id, i) => ({ id, s: score.get(id), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.id);
}

/**
 * Final page order: relief-basis pages first, then number of change tags the full page mentions
 * (x10) + label weight.
 * Pages that mention none of the tags are dropped. Keeps at most `max`.
 */
export function rankPages(pages, { max = MAX_PAGES } = {}) {
  return pages
    .filter((p) => p && Array.isArray(p.tagsMentioned) && p.tagsMentioned.length > 0)
    // Relief-basis pages always come first: the rule floor depends on them.
    .map((p, i) => ({
      p,
      s: (p.labels?.includes('relief-basis') ? 1000 : 0) + p.tagsMentioned.length * 10 + labelWeight(p.labels),
      i,
    }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.p);
}

/**
 * Keeps the context under maxBytes: first shortens page excerpts step by step, then drops
 * related work items, then the lowest-ranked pages. Mutates and returns ctx; adds a warning.
 */
export function enforceBudget(ctx, maxBytes = MAX_CONTEXT_BYTES) {
  if (byteLength(ctx) <= maxBytes) return ctx;
  const before = byteLength(ctx);
  const target = maxBytes - 300; // room for the warning added below
  for (const limit of [1000, 600, 300]) {
    for (const p of ctx.pages ?? []) p.excerpt = excerpt(p.excerpt, limit);
    if (ctx.issue?.description) ctx.issue.description = excerpt(ctx.issue.description, limit * 3);
    if (byteLength(ctx) <= target) break;
  }
  while (byteLength(ctx) > target && (ctx.relatedMocs?.length ?? 0) > 0) ctx.relatedMocs.pop();
  while (byteLength(ctx) > target && (ctx.pages?.length ?? 0) > 1) ctx.pages.pop();
  ctx.warnings = [...(ctx.warnings ?? []), `Context shortened from ${before} to ${byteLength(ctx)} bytes to stay under ${maxBytes}.`];
  return ctx;
}
