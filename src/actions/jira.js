import { route } from '@forge/api';
import { describeError, jiraAsUser } from '../lib/http';

/**
 * Jira reads/writes used by several actions. All run AS THE USER chatting with the agent, so
 * Jira's own permissions apply (Browse, Edit, Create subtasks, Add comments).
 * Scopes: read:jira-work (GET issue, property, bulkfetch), write:jira-work (PUT property, comments).
 */

export const PROPERTY_KEY = 'guideword';

/** Current 'guideword' property value, null when missing. { ok, value } | { ok: false, error } */
export async function readProperty(issueKey) {
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`);
  if (res.status === 404) return { ok: true, value: null };
  if (!res.ok) return { ok: false, error: describeError(res) };
  const v = res.body?.value;
  return { ok: true, value: v && typeof v === 'object' && !Array.isArray(v) ? v : null };
}

export async function writeProperty(issueKey, value) {
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  });
  return res.ok ? { ok: true } : { ok: false, status: res.status, error: describeError(res) };
}

/**
 * Subtasks of an issue with labels and status category. Keys come from the issue itself
 * (database, no search-index lag), details from POST /rest/api/3/issue/bulkfetch.
 * `requester` defaults to jiraAsUser; the product-event trigger passes jiraAsApp (no user).
 * → { ok, parent: { id, key, projectId, projectKey, isSubtask, labels, statusCategory }, property, subtasks: [{ key, summary, labels, status }] }
 */
export async function readIssueWithSubtasks(issueKey, requester = jiraAsUser) {
  const res = await requester(route`/rest/api/3/issue/${issueKey}?fields=subtasks,project,issuetype,labels,summary,status&properties=${PROPERTY_KEY}`);
  if (!res.ok || !res.body?.fields) {
    return {
      ok: false,
      status: res.status,
      error:
        res.status === 404
          ? `Work item ${issueKey} was not found, or you do not have permission to see it.`
          : `Could not read ${issueKey} (${describeError(res)}).`,
    };
  }
  const f = res.body.fields;
  const parent = {
    id: res.body.id,
    key: res.body.key,
    summary: f.summary ?? '',
    projectId: f.project?.id ?? null,
    projectKey: f.project?.key ?? issueKey.split('-')[0],
    isSubtask: f.issuetype?.subtask === true,
    labels: Array.isArray(f.labels) ? f.labels : [],
    statusCategory: f.status?.statusCategory?.key ?? null,
    site: (() => {
      try {
        return new URL(res.body.self).origin;
      } catch {
        return null;
      }
    })(),
  };
  const rawProp = res.body.properties?.[PROPERTY_KEY];
  const property = rawProp && typeof rawProp === 'object' && !Array.isArray(rawProp) ? rawProp : null;
  const keys = (Array.isArray(f.subtasks) ? f.subtasks : []).map((s) => s?.key).filter(Boolean);
  if (keys.length === 0) return { ok: true, parent, property, subtasks: [] };

  const subtasks = [];
  for (let i = 0; i < keys.length; i += 100) {
    const bulk = await requester(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      readOnly: true,
      body: JSON.stringify({ issueIdsOrKeys: keys.slice(i, i + 100), fields: ['summary', 'labels', 'status'] }),
    });
    if (!bulk.ok) return { ok: false, status: bulk.status, error: `Could not read the subtasks of ${issueKey} (${describeError(bulk)}).` };
    for (const it of bulk.body?.issues ?? []) {
      subtasks.push({
        key: it.key,
        summary: it.fields?.summary ?? '',
        labels: Array.isArray(it.fields?.labels) ? it.fields.labels : [],
        status: { category: { key: it.fields?.status?.statusCategory?.key ?? null } },
        statusName: it.fields?.status?.name ?? null,
      });
    }
  }
  // Keep Jira's subtask order.
  subtasks.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  return { ok: true, parent, property, subtasks };
}
