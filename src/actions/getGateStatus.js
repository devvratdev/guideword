import { computeGate, isPssrItem } from '../engine/gate';
import { isClosedCategory, isoDay, temporaryStatus } from '../engine/watchdog';
import { readIssueWithSubtasks, readProperty } from './jira';
import { roleName } from './reviewModel';
import { MISSING_KEY, fail, resolveIssueKey } from './shared';

/**
 * Action get-gate-status (GET; issueKey).
 * Runs computeGate() — the exact JS mirror of the two Jira workflow validators — on the
 * 'guideword' property and the MOC's subtasks, so the answer matches what Jira will enforce.
 */
export const getGateStatusHandler = async (payload) => {
  const issueKey = resolveIssueKey(payload);
  if (!issueKey) return MISSING_KEY();

  const [issue, prop] = await Promise.all([readIssueWithSubtasks(issueKey), readProperty(issueKey)]);
  if (!issue.ok) return fail(issue.error, 'Check the work item key with the user.', { issueKey });
  if (!prop.ok) return fail(`Could not read the Guideword review on ${issueKey} (${prop.error}).`, 'Try again in a moment.', { issueKey });

  const p = prop.value;
  const gate = computeGate(p, issue.subtasks, issue.parent.labels);
  const pssrItems = issue.subtasks
    .filter((s) => isPssrItem(s, p))
    .map((s) => ({ key: s.key, title: s.summary, status: s.statusName, done: s.status?.category?.key === 'done' }));

  // Same rule as the watchdog and the register: a closed MOC is never overdue.
  const temp = temporaryStatus(p, isoDay(), { closed: isClosedCategory(issue.parent.statusCategory) });

  return {
    ok: true,
    issueKey,
    reviewed: p?.review != null,
    riskLevel: p?.riskLevel ?? null,
    reviewedAt: p?.review?.reviewedAt ?? null,
    authorizationGate: {
      passes: gate.authorizationReady,
      message: gate.authorization === true ? 'Ready: review saved and all sign-offs given.' : gate.authorization,
      requiredSignOffs: (p?.requiredApprovals ?? []).map(roleName),
      missingSignOffs: gate.missingApprovals.map(roleName),
      signedAt: Object.fromEntries(Object.entries(p?.approvals ?? {}).map(([r, a]) => [roleName(r), a?.at ?? null])),
    },
    pssrGate: {
      passes: gate.pssr === true,
      message: gate.pssr === true ? (gate.pssrTotal ? 'All PSSR items are done.' : 'No PSSR items yet.') : gate.pssr,
      checklistCreated: gate.pssrTotal > 0,
      done: gate.pssrDone,
      total: gate.pssrTotal,
      items: pssrItems,
    },
    temporary: temp.temporary ? { expiry: temp.expiry, closed: temp.closed, overdue: temp.overdue, daysOverdue: temp.daysOverdue } : null,
    blockers: gate.blockers,
    note: 'Only people can sign off, in the Guideword panel. The gates are enforced by Jira workflow validators.',
    logNote: `auth=${gate.authorizationReady} pssr=${gate.pssrDone}/${gate.pssrTotal}`,
  };
};
