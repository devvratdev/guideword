import { LEVEL_LABELS, level, rank, score } from '../engine/risk.js';
import { finalRisk, reconcileApprovals, requiredApprovers } from '../engine/rules.js';
import { ENGINEERING_JUDGMENT, urlKey } from '../engine/validate.js';

/**
 * Builds the new 'guideword' issue property from a validated review (pure).
 * The property is the single source of truth: the panel, the validators and the register read it.
 *
 * Risk: finalRisk = max(AI level from severity x likelihood, deterministic rule floor).
 * Sign-offs: kept when the level stayed the same or fell (only still-required roles),
 * ALL cleared when the level rose (signers approved a lower-risk change).
 */

export const ROLE_NAMES = Object.freeze({
  PROCESS_ENGINEER: 'Process engineer',
  OPERATIONS: 'Operations',
  EHS: 'EHS',
  PLANT_MANAGER: 'Plant manager',
});

export const roleName = (r) => ROLE_NAMES[r] ?? r;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/**
 * buildReview({ previous, intake, tags, severity, likelihood, hazards, summary, floor, accountId, scopeHash, now })
 *  previous: current property value or null
 *  intake:   ctx.intake (used only when the property has no intake yet; human intake is never overwritten)
 *  floor:    ruleFloor() result { floor, reasons }
 */
export function buildReview({ previous, intake, tags, severity, likelihood, hazards, summary, floor, accountId, scopeHash = null, now = new Date() }) {
  const prev = obj(previous) ?? {};
  const prevReview = obj(prev.review) ?? {};
  const s = score(severity, likelihood);
  const aiLevel = level(s);
  const final = finalRisk(aiLevel, floor?.floor);
  const required = requiredApprovers(final);
  const previousLevel = typeof prev.riskLevel === 'string' ? prev.riskLevel : null;
  const reconciled = reconcileApprovals(previousLevel, final, prev.approvals);

  const baseIntake = obj(prev.intake) ?? {
    changeType: intake?.changeType ?? null,
    equipmentTags: Array.isArray(intake?.equipmentTags) ? intake.equipmentTags : [],
    temporary: intake?.temporary === true,
    temporaryExpiry: intake?.temporaryExpiry ?? null,
  };

  const property = {
    ...prev,
    schemaVersion: 1,
    intake: baseIntake,
    review: {
      severity,
      likelihood,
      score: s,
      aiRiskLevel: aiLevel,
      ruleFloor: floor?.floor ?? 'LOW',
      floorReasons: Array.isArray(floor?.reasons) ? floor.reasons.slice(0, 8) : [],
      hazards,
      summary,
      equipmentTags: Array.isArray(tags) ? tags.slice(0, 20) : [],
      reviewedAt: now.toISOString(),
      reviewedBy: accountId ?? null,
      reviewCount: (Number.isInteger(prevReview.reviewCount) ? prevReview.reviewCount : 0) + 1,
      commentId: typeof prevReview.commentId === 'string' ? prevReview.commentId : null,
      // Summary + description fingerprint at review time; a later edit marks the review stale.
      scopeHash: typeof scopeHash === 'string' ? scopeHash : null,
      stale: false,
    },
    riskLevel: final,
    requiredApprovals: required,
    approvals: reconciled.approvals,
    approvalsNote: reconciled.cleared ? reconciled.reason : null,
    temporaryExpiry: baseIntake.temporaryExpiry ?? prev.temporaryExpiry ?? null,
    overdue: prev.overdue === true,
  };

  const kept = Object.keys(reconciled.approvals);
  return {
    property,
    score: s,
    aiLevel,
    finalRisk: final,
    previousLevel,
    floorRaised: rank(final) > rank(aiLevel),
    required,
    approvalsKept: kept,
    approvalsCleared: reconciled.cleared,
    clearedReason: reconciled.reason,
    missingApprovals: required.filter((r) => !kept.includes(r)),
  };
}

/** Short, plain next steps for humans (the agent repeats them at the end of its answer). */
export function nextSteps(result, { issueKey, pssrCreated = false } = {}) {
  const steps = [];
  if (result.approvalsCleared) steps.push(`${result.clearedReason}`);
  if (!pssrCreated) steps.push('Create the PSSR checklist items for this MOC (create-pssr-items).');
  if (result.missingApprovals.length) {
    steps.push(
      `Sign-offs needed in the Guideword panel on ${issueKey}: ${result.missingApprovals.map(roleName).join(', ')}. ` +
        'Each person checks the hazards and sources first. The requester cannot sign their own change.'
    );
  } else {
    steps.push('All required sign-offs are still in place for this risk level; re-check them against the new review.');
  }
  steps.push('Close every PSSR subtask before the MOC can move to Done.');
  return steps;
}

// ---------------------------------------------------------------------------
// ADF comment
// ---------------------------------------------------------------------------
const t = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const strong = (text) => t(text, [{ type: 'strong' }]);
const em = (text) => t(text, [{ type: 'em' }]);
const link = (text, href) => t(text, [{ type: 'link', attrs: { href } }]);
const para = (...content) => ({ type: 'paragraph', content: content.filter((c) => c && c.text) });
const heading = (lvl, text) => ({ type: 'heading', attrs: { level: lvl }, content: [t(text)] });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((content) => ({ type: 'listItem', content: [para(...content)] })),
});

const PANEL = { LOW: 'info', MEDIUM: 'warning', HIGH: 'error', VERY_HIGH: 'error' };
const label = (lvl) => LEVEL_LABELS[lvl] ?? lvl;

const isLinkable = (url) => typeof url === 'string' && url !== ENGINEERING_JUDGMENT && urlKey(url) !== null;

export const TOP_HAZARDS = 3;

/** One clean ADF comment: final risk, why, top hazards with clickable sources, sign-offs. */
export function buildReviewComment({ result, hazards, summary, floorReasons, issueKey }) {
  const final = result.finalRisk;
  const headline = [
    strong(`Final risk: ${label(final)}`),
    t(
      ` — AI assessment severity ${result.property.review.severity} × likelihood ${result.property.review.likelihood} = ${result.score} (${label(
        result.aiLevel
      )}); rule floor ${label(result.property.review.ruleFloor)}.`
    ),
  ];
  const panelContent = [para(...headline)];
  if (result.floorRaised && floorReasons?.length) {
    panelContent.push(para(t(`The rule floor raised the risk to ${label(final)}: ${floorReasons.join('; ')}.`)));
  }

  const top = hazards.slice(0, TOP_HAZARDS).map((h) => {
    const source = isLinkable(h.sourceUrl) ? link(h.sourceTitle || h.sourceUrl, h.sourceUrl) : em('engineering judgment');
    return [strong(`${h.guideword} ${h.parameter}`), t(`: ${h.consequence} Source: `), source];
  });

  const content = [
    heading(3, `Guideword safety review: ${label(final)} risk`),
    { type: 'panel', attrs: { panelType: PANEL[final] ?? 'info' }, content: panelContent },
    para(t(summary)),
    heading(4, 'Top hazards'),
    bullets(top),
  ];
  if (hazards.length > TOP_HAZARDS) {
    content.push(para(em(`+${hazards.length - TOP_HAZARDS} more hazard(s) in the Guideword panel on ${issueKey}.`)));
  }
  content.push(heading(4, 'Sign-offs required'));
  content.push(para(t(result.required.map(roleName).join(', '))));
  if (result.approvalsCleared) content.push(para(strong('Earlier sign-offs were cleared: '), t(result.clearedReason)));
  content.push(
    para(
      em(
        'Drafted by the Guideword Rovo agent and checked against deterministic rule floors. This comment is not an approval: only the named people can sign off, in the Guideword panel.'
      )
    )
  );
  return { type: 'doc', version: 1, content };
}
