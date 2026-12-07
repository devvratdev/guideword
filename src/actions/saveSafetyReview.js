import { route } from '@forge/api';
import { confluenceAsApp, describeError, jiraAsUser } from '../lib/http';
import { getTargets } from '../lib/settings';
import { checkPropertySize, cleanSummary, parseHazards, urlKey } from '../engine/validate';
import { loadReviewContext } from './getChangeContext';
import { readProperty, writeProperty } from './jira';
import { buildReview, buildReviewComment, nextSteps, roleName } from './reviewModel';
import { MISSING_KEY, callerAccountId, citableSources, fail, parseFactor, resolveIssueKey } from './shared';

/**
 * Action save-safety-review (UPDATE; issueKey, severity, likelihood, hazardsJson, summary).
 *
 *  1. Validate inputs (severity/likelihood 1–5, hazards via validate.js, summary).
 *  2. Re-gather the context ON THE SERVER: the rule floor and the citable sources are never taken
 *     from the agent. A hazard source that is not a fetched page becomes 'engineering judgment'
 *     (URLs the agent got from find-lessons-learned are checked against Confluence/Jira first).
 *  3. finalRisk = max(AI, floor); required sign-offs; approvals kept unless the level rose.
 *  4. Write the 'guideword' issue property, then post (or update) ONE ADF comment.
 *
 * Writes run as the user (Jira Edit / Add comment permissions apply). The reviewer recorded in
 * the property is the accountId from the invocation context.
 */

const MAX_EXTRA_SOURCE_CHECKS = 4;

/** sourceUrl values in the raw hazards JSON (best effort; full validation happens in parseHazards). */
function rawSourceUrls(hazardsJson) {
  try {
    const s = String(hazardsJson ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let data = JSON.parse(s);
    if (data && !Array.isArray(data) && Array.isArray(data.hazards)) data = data.hazards;
    return Array.isArray(data) ? data.map((h) => h?.sourceUrl).filter((u) => typeof u === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Cited URLs that are not in the gathered context but point to a real Confluence page in the
 * knowledge space or a Jira work item the user can see (for example from find-lessons-learned).
 * Each one is verified before it may be cited.
 */
async function verifyExtraSources(urls, known, site) {
  const knownKeys = new Set(known.map((s) => urlKey(s.url)).filter(Boolean));
  const siteHost = site ? new URL(site).host.toLowerCase() : null;
  const todo = [...new Set(urls)].filter((u) => {
    const k = urlKey(u);
    return k && !knownKeys.has(k) && siteHost && new URL(u).host.toLowerCase() === siteHost;
  });
  if (todo.length === 0) return [];
  let spaceId = null;
  try {
    spaceId = (await getTargets())?.spaceId ?? null;
  } catch {
    spaceId = null;
  }
  const verified = [];
  for (const url of todo.slice(0, MAX_EXTRA_SOURCE_CHECKS)) {
    const u = new URL(url);
    const pageId = /\/pages\/(\d+)/.exec(u.pathname)?.[1];
    const issue = /\/browse\/([A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9})$/.exec(u.pathname)?.[1];
    if (pageId) {
      const res = await confluenceAsApp(route`/wiki/api/v2/pages/${pageId}`);
      if (res.ok && res.body?.title && (!spaceId || String(res.body.spaceId) === String(spaceId))) {
        verified.push({ url, title: String(res.body.title) });
      }
    } else if (issue) {
      const res = await jiraAsUser(route`/rest/api/3/issue/${issue}?fields=summary`);
      if (res.ok && res.body?.key) verified.push({ url, title: `${res.body.key}: ${res.body.fields?.summary ?? ''}`.slice(0, 150) });
    }
  }
  return verified;
}

/** Post a new comment, or update the previous Guideword comment (falls back to a new one). */
async function upsertComment(issueKey, previousId, adf) {
  if (previousId && /^\d{1,20}$/.test(previousId)) {
    const upd = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/comment/${previousId}`, {
      method: 'PUT',
      body: JSON.stringify({ body: adf }),
    });
    if (upd.ok) return { ok: true, id: String(upd.body?.id ?? previousId), updated: true };
    // 404 (deleted) or 403 (someone else's comment) → post a fresh one.
  }
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: adf }),
  });
  return res.ok ? { ok: true, id: String(res.body?.id ?? ''), updated: false } : { ok: false, error: describeError(res) };
}

export const saveSafetyReviewHandler = async (payload, context) => {
  const issueKey = resolveIssueKey(payload);
  if (!issueKey) return MISSING_KEY();

  // 1. Inputs -------------------------------------------------------------------------------
  const sev = parseFactor('severity', payload.severity);
  const lik = parseFactor('likelihood', payload.likelihood);
  if (!sev.ok || !lik.ok) {
    return fail([sev.error, lik.error].filter(Boolean).join(' '), 'Use the 5x5 matrix: whole numbers 1–5. Then call save-safety-review again.', { issueKey });
  }
  const sum = cleanSummary(payload.summary);
  if (!sum.ok) return fail(sum.error, 'Send a 2–4 sentence summary of the review.', { issueKey });
  if (typeof payload.hazardsJson !== 'string' || !payload.hazardsJson.trim()) {
    return fail('hazardsJson is required.', 'Send a JSON array of 1–8 hazards (see the moc-safety-review skill for the schema).', { issueKey });
  }

  // 2. Server-side context (floor + citable sources) ------------------------------------------
  const ctx = await loadReviewContext(issueKey);
  if (!ctx.ok) return fail(ctx.error, 'Check the work item key with the user.', { issueKey });
  if (!ctx.issue.labels.includes('moc')) {
    return fail(`${issueKey} is not labelled "moc".`, 'Guideword only saves reviews on MOC work items. Ask the user to add the label moc first.', { issueKey });
  }
  const site = ctx.issue.url ? new URL(ctx.issue.url).origin : null;
  const known = citableSources(ctx);
  const extra = await verifyExtraSources(rawSourceUrls(payload.hazardsJson), known, site);
  const parsed = parseHazards(payload.hazardsJson, { contextSources: [...known, ...extra] });
  if (!parsed.ok) {
    return fail('The hazards could not be saved.', `Fix these problems and call save-safety-review again: ${parsed.errors.join(' ')}`, {
      issueKey,
      errors: parsed.errors,
    });
  }

  // 3. Build the property on the freshest approvals ------------------------------------------
  const fresh = await readProperty(issueKey);
  if (!fresh.ok) return fail(`Could not read the current review on ${issueKey} (${fresh.error}).`, 'Try again in a moment.', { issueKey });
  const accountId = callerAccountId(context);
  const result = buildReview({
    previous: fresh.value,
    intake: ctx.intake,
    tags: ctx.tags,
    severity: sev.value,
    likelihood: lik.value,
    hazards: parsed.hazards,
    summary: sum.summary,
    floor: ctx.floor,
    accountId,
    scopeHash: ctx.issue.scopeHash ?? null,
  });
  const size = checkPropertySize(result.property);
  if (!size.ok) return fail(size.error, 'Use fewer or shorter hazards and a shorter summary.', { issueKey });

  // 4. Write property, then the comment ------------------------------------------------------
  const written = await writeProperty(issueKey, result.property);
  if (!written.ok) {
    return fail(
      `Could not save the review on ${issueKey} (${written.error}).`,
      written.status === 403 ? 'The user needs permission to edit this work item.' : 'Try again in a moment.',
      { issueKey }
    );
  }

  const adf = buildReviewComment({
    result,
    hazards: parsed.hazards,
    summary: sum.summary,
    floorReasons: ctx.floor.reasons,
    issueKey,
  });
  const comment = await upsertComment(issueKey, result.property.review.commentId, adf);
  const warnings = [...parsed.warnings];
  if (comment.ok && comment.id && comment.id !== result.property.review.commentId) {
    result.property.review.commentId = comment.id;
    const again = await writeProperty(issueKey, result.property);
    if (!again.ok) warnings.push('The comment link could not be stored; the next review will post a new comment.');
  }
  if (!comment.ok) warnings.push(`The review was saved, but the summary comment could not be posted (${comment.error}).`);

  return {
    ok: true,
    issueKey,
    saved: true,
    finalRisk: result.finalRisk,
    aiRiskLevel: result.aiLevel,
    score: result.score,
    ruleFloor: ctx.floor.floor,
    floorRaisedRisk: result.floorRaised,
    floorReasons: ctx.floor.reasons,
    previousRiskLevel: result.previousLevel,
    requiredSignOffs: result.required.map(roleName),
    signOffsKept: result.approvalsKept.map(roleName),
    signOffsCleared: result.approvalsCleared,
    signOffsClearedReason: result.clearedReason,
    hazardsSaved: parsed.hazards.length,
    hazardsCitedAsEngineeringJudgment: parsed.hazards.filter((h) => h.sourceUrl === 'engineering judgment').length,
    comment: comment.ok ? (comment.updated ? 'updated the existing Guideword comment' : 'posted a new comment') : 'not posted',
    warnings,
    nextSteps: nextSteps(result, { issueKey }),
    reminder: 'This is a draft for human reviewers. Do not tell the user the change is safe or approved.',
    logNote: `risk=${result.finalRisk} ai=${result.aiLevel} floor=${ctx.floor.floor} hazards=${parsed.hazards.length} bytes=${size.bytes} comment=${comment.ok ? (comment.updated ? 'updated' : 'new') : 'failed'} cleared=${result.approvalsCleared}`,
  };
};
