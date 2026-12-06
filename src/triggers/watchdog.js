import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { describeError, jiraAsApp } from '../lib/http';
import { buildOverdueComment, isClosedCategory, isoDay, planWatchdog } from '../engine/watchdog';

/**
 * Temporary-change watchdog (runtime). Runs AS THE APP: scheduled triggers have no user.
 *   1. JQL: every work item labelled moc, with the 'guideword' property (GET /rest/api/3/search/jql).
 *   2. planWatchdog() per item; only items that change are written. MOCs in status category
 *      'done' (closed / completed) get no reminder and an old overdue flag is cleared.
 *   3. Right before writing, the property is re-read so a concurrent sign-off is not lost.
 *   4. Overdue comment at most once per day per MOC: lastNotified in the property AND an atomic
 *      KVS claim (keyPolicy FAIL_IF_EXISTS, 2-day TTL) so duplicate trigger invocations cannot
 *      both post (Forge may deliver a scheduled trigger twice).
 * Scopes: read:jira-work (search, property), write:jira-work (property, comment), storage:app.
 */

export const PROPERTY_KEY = 'guideword';
const PAGE_SIZE = 100;
const MAX_PAGES = 10; // 1,000 MOCs per run is plenty for one plant
const claimKey = (issueKey, day) => `watchdog:notified:${issueKey}:${day}`;

async function searchMocs() {
  const items = [];
  let token = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const jql = 'labels = moc ORDER BY key ASC';
    const res = token
      ? await jiraAsApp(
          route`/rest/api/3/search/jql?jql=${jql}&fields=status&properties=${PROPERTY_KEY}&maxResults=${String(PAGE_SIZE)}&nextPageToken=${token}`
        )
      : await jiraAsApp(
          route`/rest/api/3/search/jql?jql=${jql}&fields=status&properties=${PROPERTY_KEY}&maxResults=${String(PAGE_SIZE)}`
        );
    if (!res.ok) return { ok: false, error: `MOC search failed (${describeError(res)})`, items };
    for (const it of res.body?.issues ?? []) {
      items.push({
        key: it.key,
        closed: isClosedCategory(it.fields?.status?.statusCategory?.key),
        property: it.properties?.[PROPERTY_KEY] ?? null,
      });
    }
    token = res.body?.nextPageToken;
    if (!token) break;
  }
  return { ok: true, items };
}

async function readPropertyAsApp(issueKey) {
  const res = await jiraAsApp(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`);
  if (res.status === 404) return { ok: true, value: null };
  if (!res.ok) return { ok: false, error: describeError(res) };
  return { ok: true, value: res.body?.value ?? null };
}

/** True when this run may post today's comment (first claim wins). */
async function claimNotification(issueKey, day) {
  try {
    await kvs.set(claimKey(issueKey, day), { at: new Date().toISOString() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 2, unit: 'DAYS' } });
    return true;
  } catch (err) {
    // Already claimed today (or KVS unavailable): never risk a duplicate comment.
    console.log(`Watchdog: notification for ${issueKey} on ${day} already claimed (${err?.code ?? err?.message ?? 'error'})`);
    return false;
  }
}

/**
 * runTemporaryCheck({ now }) → { ok, today, checked, temporary, overdue[], commentsPosted[], cleared[], errors[] }
 */
export async function runTemporaryCheck({ now = new Date(), trigger = 'scheduled' } = {}) {
  const started = Date.now();
  const today = isoDay(now);
  const found = await searchMocs();
  const summary = {
    ok: found.ok,
    today,
    checked: found.items.length,
    temporary: 0,
    closedSkipped: [],
    overdue: [],
    commentsPosted: [],
    cleared: [],
    errors: [],
  };
  if (!found.ok) summary.errors.push(found.error);

  for (const item of found.items) {
    const first = planWatchdog(item.property, today, { closed: item.closed });
    if (first.status.temporary) summary.temporary += 1;
    if (first.status.temporary && item.closed) summary.closedSkipped.push(item.key);
    if (first.status.overdue) summary.overdue.push(item.key);
    if (!first.changed) continue;

    // Fresh read right before the write (search results can be seconds old).
    const fresh = await readPropertyAsApp(item.key);
    if (!fresh.ok) {
      summary.errors.push(`${item.key}: read failed (${fresh.error})`);
      continue;
    }
    const plan = planWatchdog(fresh.value, today, { closed: item.closed });
    if (!plan.changed) continue;
    let notify = plan.notify;
    if (notify) notify = await claimNotification(item.key, today);

    const put = await jiraAsApp(route`/rest/api/3/issue/${item.key}/properties/${PROPERTY_KEY}`, {
      method: 'PUT',
      body: JSON.stringify(plan.next),
    });
    if (!put.ok) {
      summary.errors.push(`${item.key}: property write failed (${describeError(put)})`);
      continue;
    }
    if (!plan.status.overdue && item.property?.overdue === true) summary.cleared.push(item.key);

    if (notify) {
      const res = await jiraAsApp(route`/rest/api/3/issue/${item.key}/comment`, {
        method: 'POST',
        body: JSON.stringify({ body: buildOverdueComment({ expiry: plan.status.expiry, daysOverdue: plan.status.daysOverdue, today }) }),
      });
      if (res.ok) summary.commentsPosted.push(item.key);
      else summary.errors.push(`${item.key}: comment failed (${describeError(res)})`);
    }
  }

  console.log(
    `Watchdog (${trigger}) ${today}: checked=${summary.checked} temporary=${summary.temporary} closed=[${summary.closedSkipped.join(', ')}] overdue=[${summary.overdue.join(', ')}] comments=[${summary.commentsPosted.join(
      ', '
    )}] cleared=[${summary.cleared.join(', ')}] errors=${summary.errors.length} ms=${Date.now() - started}`
  );
  for (const e of summary.errors) console.warn(`Watchdog error: ${e}`);
  return summary;
}

/** scheduledTrigger handler (daily). Return value is ignored by Forge. */
export const dailyTempCheck = async () => {
  try {
    await runTemporaryCheck({ trigger: 'scheduled' });
  } catch (err) {
    console.error(`Watchdog crashed: ${err?.message}`);
  }
};
