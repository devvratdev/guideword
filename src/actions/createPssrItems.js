import { route } from '@forge/api';
import { describeError, jiraAsUser } from '../lib/http';
import { loadReviewContext } from './getChangeContext';
import { readIssueWithSubtasks } from './jira';
import { PSSR_LABEL, parseExtraItems, pickSubtaskType, planPssr, pssrDescription } from './pssrPlan';
import { MISSING_KEY, fail, resolveIssueKey } from './shared';

/**
 * Action create-pssr-items (CREATE; issueKey, optional extraItemsJson).
 * PSSR template (from the change type, tags and relief basis) + the agent's extra items,
 * deduplicated by normalized title against the MOC's existing subtasks, created as subtasks
 * labelled 'pssr' AS THE USER (Jira's Create permission applies). Safe to run again: existing
 * items are skipped, so a second run creates nothing new.
 */

export const createPssrItemsHandler = async (payload) => {
  const issueKey = resolveIssueKey(payload);
  if (!issueKey) return MISSING_KEY();

  const extras = parseExtraItems(payload.extraItemsJson);
  if (!extras.ok) return fail(extras.error, 'Fix extraItemsJson or leave it out, then call create-pssr-items again.', { issueKey });

  const [ctx, current] = await Promise.all([loadReviewContext(issueKey), readIssueWithSubtasks(issueKey)]);
  if (!current.ok) return fail(current.error, 'Check the work item key with the user.', { issueKey });
  if (!ctx.ok) return fail(ctx.error, 'Check the work item key with the user.', { issueKey });
  if (current.parent.isSubtask) {
    return fail(`${issueKey} is itself a subtask.`, 'Use the parent MOC work item instead.', { issueKey });
  }
  if (!current.parent.labels.includes('moc')) {
    return fail(`${issueKey} is not labelled "moc".`, 'Ask the user to add the label moc, then run the review again.', { issueKey });
  }

  const plan = planPssr(ctx.template, extras.items, current.subtasks);
  const base = {
    ok: true,
    issueKey,
    created: [],
    skipped: plan.skipped,
    failed: [],
    warnings: [...extras.warnings],
  };
  if (plan.toCreate.length === 0) {
    return { ...base, message: 'All PSSR items already exist. Nothing was created.', logNote: `created=0 skipped=${plan.skipped.length}` };
  }

  // Subtask issue type of this project (names differ: "Subtask", "Sub-task", localized …).
  const meta = await jiraAsUser(route`/rest/api/3/issue/createmeta/${current.parent.projectKey}/issuetypes?maxResults=100`);
  if (!meta.ok) {
    return fail(`Could not read the issue types of project ${current.parent.projectKey} (${describeError(meta)}).`, 'The user needs permission to create work items in this project.', { issueKey });
  }
  const subtaskType = pickSubtaskType(meta.body?.issueTypes ?? meta.body?.values);
  if (!subtaskType) {
    return fail(`Project ${current.parent.projectKey} has no subtask issue type.`, 'A Jira admin must enable subtasks for this project.', { issueKey });
  }

  // Sequential on purpose: keeps the checklist order and stops early on a permission error.
  for (const item of plan.toCreate) {
    const res = await jiraAsUser(route`/rest/api/3/issue`, {
      method: 'POST',
      body: JSON.stringify({
        fields: {
          project: { id: current.parent.projectId },
          parent: { key: issueKey },
          issuetype: { id: String(subtaskType.id) },
          summary: item.title,
          description: pssrDescription(item, issueKey),
          labels: [PSSR_LABEL, 'guideword'],
        },
      }),
    });
    if (res.ok && res.body?.key) {
      base.created.push({ key: res.body.key, title: item.title, source: item.source });
    } else {
      base.failed.push({ title: item.title, error: describeError(res) });
      if (res.status === 403 || res.status === 401) {
        base.warnings.push('Stopped: the user may not create subtasks in this project.');
        break;
      }
    }
  }

  const total = base.created.length + plan.skipped.length;
  const allFailed = base.created.length === 0 && base.failed.length > 0;
  return {
    ...base,
    ok: !allFailed,
    ...(allFailed ? { error: `No PSSR items could be created (${base.failed[0].error}).` } : {}),
    message: `${base.created.length} PSSR item(s) created, ${plan.skipped.length} already existed (${total} in total).`,
    hint: base.failed.length ? 'Some items failed; tell the user which ones and suggest creating them by hand.' : null,
    logNote: `created=${base.created.length} skipped=${plan.skipped.length} failed=${base.failed.length}`,
  };
};
