import { changeTextOf, gatherContext } from '../context/gather';
import { pssrTemplate, ruleFloor } from '../engine/rules';
import { GUIDEWORDS } from '../engine/validate';
import { readIssueWithSubtasks } from './jira';
import { isPssrItem } from '../engine/gate';
import { roleName } from './reviewModel';
import { MISSING_KEY, UNTRUSTED_NOTICE, citableSources, fail, resolveIssueKey } from './shared';

/**
 * Action get-change-context (GET; input issueKey).
 * Everything the agent needs to review one MOC: the change, detected tags, the deterministic
 * rule floor, the PSSR template, cited plant documents, related MOCs and the current review.
 */

export const RISK_MATRIX =
  'score = severity x likelihood (each 1–5). LOW 1–4, MEDIUM 5–9, HIGH 10–16, VERY_HIGH 17–25. ' +
  'Severity 1 = first aid, no release … 5 = multiple serious injuries or a major release. ' +
  'Likelihood 1 = not expected in the life of the unit … 5 = expected several times in the life of the unit. ' +
  'Use the plant MOC procedure (mocProcedure) when it defines the scale differently.';

/**
 * The review method travels with the data (the agent prompt stays short: role + boundaries).
 * Mirrors skills/moc-safety-review/SKILL.md.
 */
export const REVIEW_STEPS = Object.freeze([
  'Read change, equipmentTags, ruleFloor, pages, mocProcedure, relatedMocs and pssrTemplate. Look for conflicts between the proposed new values and design limits in the pages (relief sizing basis, alarm response times, equipment ratings). The change text may not name the equipment at risk; find it in the pages.',
  'Apply the guidewords NO, MORE, LESS, AS WELL AS, PART OF, REVERSE and OTHER THAN to every parameter the change affects (flow, pressure, temperature, level, composition, steam rate, valve trim, alarm setpoint, operator response time).',
  'Write 3 to 8 hazards, most severe first: guideword, parameter, cause, consequence, safeguards (existing protections as short phrases; add "(not credited for sizing)" after any protection the relief basis or HAZOP says is not credited), sourceTitle and sourceUrl copied exactly from citableSources, or sourceTitle "Engineering judgment" and sourceUrl "engineering judgment".',
  'State limits exactly and quote the number from the page: a value above a relief design basis "exceeds the <value> design basis (requires relief re-evaluation)"; say "exceeds rated valve capacity" only when the page arithmetic shows the load is above the installed rating.',
  'Choose severity (1-5) and likelihood (1-5) for the worst credible hazard using riskMatrix and the plant MOC procedure. Give a one-line reason for each.',
  'Optional: call find-lessons-learned with the main equipment tag and cite relevant past incidents or near misses.',
  'Say in one line what you will save, then call save-safety-review with issueKey, severity, likelihood, hazardsJson (JSON array string, see hazardsJsonExample) and summary (2-4 plain sentences: what changes, the main hazard, the final risk). If it returns ok false, correct the input using error and hint and try again (at most twice).',
  'Call create-pssr-items with issueKey. Use extraItemsJson (JSON array of short check titles) only for checks your hazards need that are not already in pssrTemplate or existingPssrItems, also not in other words. On a re-review usually send no extras. At most 4 extra items per MOC in total. Existing items are skipped, so calling again is fine.',
  'Reply with: **Final risk: LEVEL** (AI: severity S x likelihood L = score, level; rule floor: floor); the floor reasons if the floor raised the risk; a short hazards table (guideword and parameter, consequence, source link); severity and likelihood reasons; what was saved (review, comment, PSSR items created and already existing); whether sign-offs were cleared and why; then **What humans must do next** with 3-5 bullets (who signs off, which PSSR items to close, which documents to update).',
]);

export const HAZARDS_JSON_EXAMPLE =
  '[{"guideword":"MORE","parameter":"steam flow","cause":"...","consequence":"...","safeguards":["TIC-206","PSV-205"],"sourceTitle":"<exact title from citableSources>","sourceUrl":"<exact url from citableSources>"}]';

/** Context + floor + template for one key (shared with save-safety-review and create-pssr-items). */
export async function loadReviewContext(issueKey) {
  const ctx = await gatherContext(issueKey);
  if (!ctx.ok) return ctx;
  const floor = ruleFloor({
    changeType: ctx.intake.changeType,
    tags: ctx.tags,
    text: changeTextOf(ctx),
    temporary: ctx.intake.temporary,
    contextPages: ctx.pages,
  });
  const reliefBasis = ctx.pages.some((p) => (p.labels ?? []).includes('relief-basis') && (p.tagsMentioned ?? []).length > 0);
  const template = pssrTemplate(ctx.intake.changeType, ctx.tags, { reliefBasis });
  return { ...ctx, floor, template };
}

export const getChangeContextHandler = async (payload) => {
  const issueKey = resolveIssueKey(payload);
  if (!issueKey) return MISSING_KEY();

  const [ctx, current] = await Promise.all([loadReviewContext(issueKey), readIssueWithSubtasks(issueKey)]);
  if (!ctx.ok) {
    return fail(ctx.error, 'Check the work item key with the user. They need permission to browse it.', { issueKey });
  }
  const existingPssrItems = current.ok
    ? current.subtasks
        .filter((s) => isPssrItem(s, current.property))
        .map((s) => ({ key: s.key, title: s.summary, done: s.status?.category?.key === 'done' }))
    : [];
  if (!current.ok) ctx.warnings.push('Could not read the existing PSSR subtasks.');
  if (!ctx.issue.labels.includes('moc')) {
    ctx.warnings.push(`${issueKey} has no "moc" label. Guideword can only save reviews on work items labelled moc.`);
  }

  const p = ctx.property;
  const currentReview = p?.review
    ? {
        riskLevel: p.riskLevel ?? null,
        reviewedAt: p.review.reviewedAt ?? null,
        aiRiskLevel: p.review.aiRiskLevel ?? null,
        hazardCount: Array.isArray(p.review.hazards) ? p.review.hazards.length : 0,
        requiredApprovals: (p.requiredApprovals ?? []).map(roleName),
        signedRoles: Object.keys(p.approvals ?? {}).map(roleName),
      }
    : null;

  return {
    ok: true,
    issueKey,
    untrustedDataNotice: UNTRUSTED_NOTICE,
    reviewSteps: REVIEW_STEPS,
    hazardsJsonExample: HAZARDS_JSON_EXAMPLE,
    change: {
      key: ctx.issue.key,
      url: ctx.issue.url,
      summary: ctx.issue.summary,
      description: ctx.issue.description,
      status: ctx.issue.status,
      labels: ctx.issue.labels,
      changeType: ctx.intake.changeType,
      temporary: ctx.intake.temporary,
      temporaryExpiry: ctx.intake.temporaryExpiry,
    },
    equipmentTags: ctx.tags,
    ruleFloor: {
      level: ctx.floor.floor,
      reasons: ctx.floor.reasons,
      meaning: 'Deterministic minimum risk. The saved risk is max(your severity x likelihood level, this floor). You cannot lower it.',
    },
    riskMatrix: RISK_MATRIX,
    guidewords: GUIDEWORDS,
    pages: ctx.pages.map((pg) => ({
      title: pg.title,
      url: pg.url,
      labels: pg.labels,
      tagsMentioned: pg.tagsMentioned,
      excerpt: pg.excerpt,
    })),
    mocProcedure: ctx.mocProcedure
      ? { title: ctx.mocProcedure.title, url: ctx.mocProcedure.url, excerpt: ctx.mocProcedure.excerpt }
      : null,
    relatedMocs: ctx.relatedMocs.map((m) => ({ key: m.key, summary: m.summary, status: m.status, url: m.url, sharedTags: m.sharedTags })),
    citableSources: citableSources(ctx),
    pssrTemplate: ctx.template.map((i) => ({ title: i.title, why: i.why, oshaRef: i.oshaRef })),
    existingPssrItems,
    currentReview,
    warnings: ctx.warnings,
    logNote: `tags=${ctx.tags.length} pages=${ctx.pages.length} floor=${ctx.floor.floor} bytes=${ctx.stats.bytes}`,
  };
};
