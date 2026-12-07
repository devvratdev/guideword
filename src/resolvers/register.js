import { route } from '@forge/api';
import { describeError, jiraAsUser } from '../lib/http';
import { getDemoMode } from '../lib/settings';
import { PROPERTY_KEY } from '../actions/jira.js';
import { bulkFetchSubtasks, readGateCaches, writeGateCaches } from '../register/gateCache';
import { buildRow, cacheIsStale, kpis, setupUrlFrom, summarizePssr } from '../register/model';
import { isoDay } from '../engine/watchdog';

/**
 * Resolver for the "MOC Register" project page (jira:projectPage guideword-register).
 * The project ALWAYS comes from the Forge context (req.context.extension.project.key).
 * Jira calls run as the user, so the register lists only MOCs the user may browse.
 *
 * REST per load (target < 3 s for 50 MOCs):
 *   1. GET  /rest/api/3/search/jql  (labels = moc in this project; fields summary,status,labels,subtasks;
 *        properties=guideword; 100 per page)                                     (read:jira-work)
 *   2. KVS batchGet gate:<KEY> (25 keys per call, parallel)                       (storage:app)
 *   3. only for MOCs whose cached subtask set is stale: POST /rest/api/3/issue/bulkfetch
 *        (labels of their subtasks, 100 per call) + KVS batchSet                 (read:jira-work)
 *   Demo mode flag (KVS) runs in parallel with 1.
 */

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const PAGE_SIZE = 100;
const MAX_PAGES = 5; // 500 MOCs

async function searchProjectMocs(projectKey) {
  const issues = [];
  let siteUrl = '';
  let token = null;
  const jql = `project = "${projectKey}" AND labels = moc ORDER BY key DESC`;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = token
      ? await jiraAsUser(
          route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status,labels,subtasks&properties=${PROPERTY_KEY}&maxResults=${String(PAGE_SIZE)}&nextPageToken=${token}`
        )
      : await jiraAsUser(
          route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status,labels,subtasks&properties=${PROPERTY_KEY}&maxResults=${String(PAGE_SIZE)}`
        );
    if (!res.ok) return { ok: false, error: describeError(res) };
    for (const it of res.body?.issues ?? []) {
      if (!siteUrl && typeof it.self === 'string') {
        try {
          siteUrl = new URL(it.self).origin;
        } catch {
          siteUrl = '';
        }
      }
      const f = it.fields ?? {};
      issues.push({
        key: it.key,
        summary: f.summary ?? '',
        labels: Array.isArray(f.labels) ? f.labels : [],
        statusName: f.status?.name ?? null,
        statusCategory: f.status?.statusCategory?.key ?? null,
        subtasks: (Array.isArray(f.subtasks) ? f.subtasks : []).map((s) => ({
          key: s.key,
          category: s.fields?.status?.statusCategory?.key ?? null,
        })),
        property: it.properties?.[PROPERTY_KEY] ?? null,
      });
    }
    token = res.body?.nextPageToken;
    if (!token) break;
  }
  return { ok: true, issues, siteUrl, truncated: !!token };
}

/** Rebuilds the PSSR cache for MOCs whose subtask list changed since the cache was written. */
async function refreshStale(issues, caches) {
  const stale = issues.filter((i) => cacheIsStale(caches[i.key], i.subtasks.map((s) => s.key)));
  if (stale.length === 0) return { refreshed: [] };
  const keys = stale.flatMap((i) => i.subtasks.map((s) => s.key));
  const fetched = keys.length ? await bulkFetchSubtasks(keys, jiraAsUser) : { ok: true, byKey: {} };
  if (!fetched.ok) return { refreshed: [], error: fetched.error };
  const fresh = {};
  for (const i of stale) {
    fresh[i.key] = summarizePssr(i.subtasks.map((s) => fetched.byKey[s.key]).filter(Boolean), new Date(), i.property);
    caches[i.key] = fresh[i.key];
  }
  await writeGateCaches(fresh);
  return { refreshed: Object.keys(fresh) };
}

export function defineRegisterResolvers(resolver) {
  resolver.define('registerGetData', async ({ context }) => {
    const started = Date.now();
    try {
      const projectKey = context?.extension?.project?.key;
      if (typeof projectKey !== 'string' || !PROJECT_KEY.test(projectKey)) {
        return { ok: false, error: 'Open the MOC Register from a Jira project.' };
      }
      const [found, demoMode] = await Promise.all([searchProjectMocs(projectKey), getDemoMode().catch(() => false)]);
      if (!found.ok) return { ok: false, error: `Could not load the MOCs of ${projectKey} (${found.error}).` };

      const caches = found.issues.length ? await readGateCaches(found.issues.map((i) => i.key)) : {};
      const stale = await refreshStale(found.issues, caches);

      const today = isoDay();
      const rows = found.issues.map((i) => buildRow(i, caches[i.key], { today, siteUrl: found.siteUrl }));
      const ms = Date.now() - started;
      console.log(
        `Register ${projectKey}: ${rows.length} MOCs, cache refreshed=[${stale.refreshed.join(', ')}]${stale.error ? ` error=${stale.error}` : ''} ms=${ms}`
      );
      return {
        ok: true,
        projectKey,
        today,
        rows,
        kpis: kpis(rows),
        demoMode,
        truncated: found.truncated,
        setupUrl: setupUrlFrom(context?.localId, found.siteUrl),
        warning: stale.error ? 'PSSR counts may be out of date for some MOCs. Reload the page to try again.' : null,
        ms,
      };
    } catch (err) {
      console.error(`Register resolver error: ${err?.message}`);
      return { ok: false, error: 'Something went wrong loading the MOC Register. Reload the page to try again.' };
    }
  });
}
