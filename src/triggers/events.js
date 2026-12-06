/** Pure helpers for product-event triggers (unit-tested without Forge runtime). */

export const RELEVANT_FIELDS = ['status', 'labels', 'resolution', 'parent', 'issuetype'];

/** Pure: should this event refresh a parent cache? → parent key or null. */
export function parentToRefresh(event) {
  const issue = event?.issue;
  const fields = issue?.fields ?? {};
  const parentKey = typeof fields.parent?.key === 'string' ? fields.parent.key : null;
  if (!parentKey || fields.issuetype?.subtask !== true) return null;
  if (event?.eventType === 'avi:jira:created:issue') return parentKey;
  const items = Array.isArray(event?.changelog?.items) ? event.changelog.items : [];
  return items.some((i) => RELEVANT_FIELDS.includes(i?.fieldId ?? i?.field)) ? parentKey : null;
}

