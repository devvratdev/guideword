import { route } from '@forge/api';
import { confluenceAsApp, describeError, jiraAsApp, jiraAsUser } from '../lib/http';
import { clearDemoState, getDemoState, getTargets, setDemoState } from '../lib/settings';
import { confluencePages, getMocItems, FICTIONAL_FOOTER, KNOWLEDGE_BASE_TITLE } from './plantAlpha';
import {
  isEmpty,
  loadProgress,
  nextLoadBatch,
  nextResetBatch,
  pickIssueType,
  planItems,
  recordedItems,
  withoutItem,
} from './plan';

/**
 * Demo plant loader and reset. Each exported function does ONE small batch and returns
 * progress; the setup page calls it repeatedly until `complete` (or a failure) is returned.
 * Every created ID is written to KVS immediately after it is created, so a retry never
 * duplicates anything and reset only ever deletes what is recorded here.
 */

/** Extra label on everything the loader creates, so demo content is easy to find. */
export const DEMO_LABEL = 'guideword-demo';

const PAGE_KEYS = confluencePages.map((p) => p.key);
const MOC_KEYS = getMocItems(new Date(0)).map((m) => m.key);
const ITEMS = planItems(PAGE_KEYS, MOC_KEYS);

const xmlEscape = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Storage-format body of the parent page: a short intro, a children list, the fictional footer. */
const PARENT_BODY = [
  '<p>Knowledge base for <strong>Plant Alpha, Unit 200 (Toluene Recovery)</strong>: SOPs, HAZOP nodes, relief basis, incidents and the plant MOC procedure. Guideword cites these pages when it drafts a safety review.</p>',
  '<ac:structured-macro ac:name="children" ac:schema-version="2"><ac:parameter ac:name="all">true</ac:parameter></ac:structured-macro>',
  `<hr/><p><em>${xmlEscape(FICTIONAL_FOOTER)}</em></p>`,
].join('');

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** Public view of the demo state for the setup page. */
export async function getDemoStatus() {
  const state = await getDemoState();
  const progress = loadProgress(state, ITEMS);
  return {
    state: state
      ? {
          projectKey: state.projectKey,
          spaceKey: state.spaceKey,
          spaceName: state.spaceName,
          parentPageId: state.parentPageId,
          parentUrl: state.parentUrl ?? null,
          pageCount: Object.keys(state.pages ?? {}).length,
          issueKeys: MOC_KEYS.map((k) => state.issues?.[k]).filter(Boolean),
          loadedAt: state.loadedAt ?? null,
        }
      : null,
    progress,
    complete: progress.done === progress.total,
    recordedCount: recordedItems(state).length,
  };
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

async function createPage({ spaceId, parentId, title, storageBody, labels }) {
  const created = await confluenceAsApp(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({
      spaceId,
      status: 'current',
      title,
      ...(parentId ? { parentId } : {}),
      body: { representation: 'storage', value: storageBody },
    }),
  });
  if (!created.ok || !created.body?.id) return { ok: false, error: describeError(created) };
  const id = String(created.body.id);
  const url =
    created.body._links?.base && created.body._links?.webui
      ? `${created.body._links.base}${created.body._links.webui}`
      : null;

  // Labels: v1 endpoint (the v2 API has no "add label" operation).
  const labelRes = await confluenceAsApp(route`/wiki/rest/api/content/${id}/label`, {
    method: 'POST',
    body: JSON.stringify(labels.map((name) => ({ prefix: 'global', name }))),
  });
  // The page exists either way; record it and report a label problem as a warning.
  return { ok: true, id, url, warning: labelRes.ok ? null : `labels not added (${describeError(labelRes)})` };
}

async function resolveIssueType(state) {
  if (state.issueTypeId) return { id: state.issueTypeId, name: state.issueTypeName };
  const res = await jiraAsUser(
    route`/rest/api/3/issue/createmeta/${state.projectKey}/issuetypes?maxResults=100`
  );
  if (!res.ok) return { error: `could not read issue types (${describeError(res)})` };
  const type = pickIssueType(res.body?.issueTypes);
  if (!type) return { error: `project ${state.projectKey} has no standard issue type you can create` };
  return { id: String(type.id), name: type.name };
}

async function createMoc(state, moc, issueTypeId) {
  const res = await jiraAsUser(route`/rest/api/3/issue`, {
    method: 'POST',
    body: JSON.stringify({
      fields: {
        project: { id: state.projectId },
        issuetype: { id: issueTypeId },
        summary: moc.summary,
        description: moc.descriptionAdf,
        labels: [...new Set([...(moc.labels ?? ['moc']), DEMO_LABEL])],
      },
      // Intake data for later phases, in the single source of truth (issue property 'guideword').
      properties: [
        {
          key: 'guideword',
          value: {
            schemaVersion: 1,
            intake: {
              changeType: moc.changeType,
              equipmentTags: moc.equipmentTags,
              temporary: moc.temporary,
              temporaryExpiry: moc.temporaryExpiry,
            },
            // Top-level copy for the JQL index (jira:entityProperty alias guidewordTempExpiry).
            temporaryExpiry: moc.temporaryExpiry ?? null,
            demo: { seedKey: moc.key },
          },
        },
      ],
    }),
  });
  if (!res.ok || !res.body?.key) return { ok: false, error: describeError(res) };
  return { ok: true, issueKey: res.body.key };
}

/**
 * Creates the next small batch of demo content.
 * @returns {{ ok, complete, alreadyLoaded, created: string[], failures: {key,error}[], warnings: string[], progress }}
 */
export async function loadNext() {
  const targets = await getTargets();
  if (!targets?.projectKey || !targets?.spaceId) {
    return { ok: false, error: 'Choose and save a Jira project and a Confluence space first (section Targets).' };
  }

  let state = await getDemoState();
  if (state && !isEmpty(state) && (state.projectKey !== targets.projectKey || state.spaceId !== targets.spaceId)) {
    return {
      ok: false,
      error: `The demo plant is already in project ${state.projectKey} / space ${state.spaceKey}. Reset demo first, then load it into the new targets.`,
    };
  }
  if (!state || isEmpty(state)) {
    state = {
      version: 1,
      projectId: targets.projectId,
      projectKey: targets.projectKey,
      spaceId: targets.spaceId,
      spaceKey: targets.spaceKey,
      spaceName: targets.spaceName,
      parentPageId: null,
      parentUrl: null,
      pages: {},
      issues: {},
      startedAt: new Date().toISOString(),
    };
  }

  const batch = nextLoadBatch(state, ITEMS);
  if (batch.length === 0) {
    return { ok: true, complete: true, alreadyLoaded: true, created: [], failures: [], warnings: [], progress: loadProgress(state, ITEMS) };
  }

  const created = [];
  const failures = [];
  const warnings = [];

  for (const item of batch) {
    if (item.kind === 'parent') {
      const r = await createPage({
        spaceId: state.spaceId,
        parentId: null,
        title: KNOWLEDGE_BASE_TITLE,
        storageBody: PARENT_BODY,
        labels: [DEMO_LABEL],
      });
      if (!r.ok) {
        failures.push({ key: KNOWLEDGE_BASE_TITLE, error: r.error });
        break; // child pages need the parent
      }
      state = { ...state, parentPageId: r.id, parentUrl: r.url };
      await setDemoState(state);
      created.push(KNOWLEDGE_BASE_TITLE);
      if (r.warning) warnings.push(`${KNOWLEDGE_BASE_TITLE}: ${r.warning}`);
    } else if (item.kind === 'page') {
      const page = confluencePages.find((p) => p.key === item.key);
      const r = await createPage({
        spaceId: state.spaceId,
        parentId: state.parentPageId,
        title: page.title,
        storageBody: page.storageBody,
        labels: [...new Set([...page.labels, DEMO_LABEL])],
      });
      if (!r.ok) {
        failures.push({ key: page.title, error: r.error });
        continue;
      }
      state = { ...state, pages: { ...state.pages, [item.key]: r.id } };
      await setDemoState(state);
      created.push(page.title);
      if (r.warning) warnings.push(`${page.title}: ${r.warning}`);
    } else {
      const type = await resolveIssueType(state);
      if (type.error) {
        failures.push({ key: item.key, error: type.error });
        break;
      }
      if (state.issueTypeId !== type.id) {
        state = { ...state, issueTypeId: type.id, issueTypeName: type.name };
        await setDemoState(state);
      }
      // Seed time is fixed at the first MOC so MOC-3's "expired 5 days ago" is stable across batches.
      if (!state.seededAt) state = { ...state, seededAt: new Date().toISOString() };
      const moc = getMocItems(new Date(state.seededAt)).find((m) => m.key === item.key);
      const r = await createMoc(state, moc, type.id);
      if (!r.ok) {
        failures.push({ key: `${item.key} (${moc.summary})`, error: r.error });
        continue;
      }
      state = { ...state, issues: { ...state.issues, [item.key]: r.issueKey } };
      await setDemoState(state);
      created.push(`${r.issueKey} ${moc.summary}`);
    }
  }

  const progress = loadProgress(state, ITEMS);
  const complete = progress.done === progress.total;
  if (complete && !state.loadedAt) {
    state = { ...state, loadedAt: new Date().toISOString() };
    await setDemoState(state);
  }
  for (const f of failures) console.warn(`Demo load failed for "${f.key}": ${f.error}`);
  console.log(`Demo load batch: created ${created.length}, failed ${failures.length}, progress ${progress.done}/${progress.total}`);
  return { ok: true, complete, alreadyLoaded: false, created, failures, warnings, progress };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

async function deletePage(id) {
  // Step 1: move to trash. 404 = already gone (or already trashed) → nothing of ours left there.
  const trash = await confluenceAsApp(route`/wiki/api/v2/pages/${id}`, { method: 'DELETE' });
  if (!trash.ok && trash.status !== 404) return { ok: false, error: describeError(trash) };
  // Step 2: purge from trash so the titles are free for a reload. Needs space admin; non-fatal.
  const purge = await confluenceAsApp(route`/wiki/api/v2/pages/${id}?purge=true`, { method: 'DELETE' });
  return { ok: true, warning: purge.ok || purge.status === 404 ? null : `not purged from trash (${describeError(purge)})` };
}

async function deleteIssue(issueKey) {
  // deleteSubtasks=true: PSSR subtasks created by Guideword under a demo MOC go with it.
  const path = route`/rest/api/3/issue/${issueKey}?deleteSubtasks=true`;
  const res = await jiraAsUser(path, { method: 'DELETE' });
  if (res.ok || res.status === 404) return { ok: true };
  if (res.status === 403) {
    // Many permission schemes don't give admins "Delete issues". The caller is already verified as a
    // Jira administrator (adminOnly) and the key comes from our own KVS record, never from the browser,
    // so deleting as the app is safe and limited to work items Guideword created.
    const asApp = await jiraAsApp(path, { method: 'DELETE' });
    if (asApp.ok || asApp.status === 404) {
      console.log(`Deleted ${issueKey} as app (user lacks Delete issues permission)`);
      return { ok: true };
    }
    return { ok: false, error: `${describeError(res)} (as app: ${describeError(asApp)})` };
  }
  return { ok: false, error: describeError(res) };
}

/**
 * Deletes the next small batch of recorded demo content (only IDs stored in KVS).
 * @returns {{ ok, complete, deleted: string[], failures, warnings, remaining }}
 */
export async function resetNext() {
  let state = await getDemoState();
  if (!state || isEmpty(state)) {
    await clearDemoState();
    return { ok: true, complete: true, deleted: [], failures: [], warnings: [], remaining: 0 };
  }

  const batch = nextResetBatch(state);
  const deleted = [];
  const failures = [];
  const warnings = [];

  for (const item of batch) {
    const label = item.kind === 'issue' ? item.id : item.kind === 'parent' ? KNOWLEDGE_BASE_TITLE : item.key;
    const r = item.kind === 'issue' ? await deleteIssue(item.id) : await deletePage(item.id);
    if (!r.ok) {
      failures.push({ key: label, error: r.error });
      continue;
    }
    if (r.warning) warnings.push(`${label}: ${r.warning}`);
    state = withoutItem(state, item);
    await setDemoState(state);
    deleted.push(label);
  }

  const remaining = recordedItems(state).length;
  if (remaining === 0) await clearDemoState();
  for (const f of failures) console.warn(`Demo reset failed for "${f.key}": ${f.error}`);
  for (const w of warnings) console.warn(`Demo reset warning: ${w}`);
  console.log(`Demo reset batch: deleted ${deleted.length}, failed ${failures.length}, remaining ${remaining}`);
  return { ok: true, complete: remaining === 0, deleted, failures, warnings, remaining };
}
