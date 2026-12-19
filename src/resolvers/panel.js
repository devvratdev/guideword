import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { confluenceAsApp, describeError, jiraAsUser } from '../lib/http';
import { getDemoMode, getRoleMap, getTargets } from '../lib/settings';
import { adfToText, stripHtml } from '../context/text.js';
import { findTags } from '../engine/tags.js';
import { knownPages } from '../context/knownPages.js';
import { RELIEF_BASIS_LABEL } from '../engine/rules.js';
import { checkPropertySize } from '../engine/validate.js';
import { PROPERTY_KEY } from '../actions/jira.js';
import {
  MOC_LABEL,
  ROLE_LABELS,
  applyIntake,
  applySignOff,
  buildPanelState,
  checkSignOff,
  detectTags,
  initialProperty,
  safeIntakeTags,
  validateIntake,
  validateProperty,
} from './panelModel.js';

/**
 * Resolvers for the "Guideword safety review" issue panel (jira:issuePanel guideword-panel).
 *
 * The work item ALWAYS comes from the Forge context (req.context.extension.issue.key), and the
 * user ALWAYS from req.context.accountId — never from the browser payload. Jira calls run as the
 * user, so Jira's own permissions (Browse, Edit issue) apply on top of Guideword's rules.
 *
 * getState: ≤ 4 REST calls per load —
 *   1. GET  /rest/api/3/issue/{key}?fields=…&properties=guideword        (read:jira-work)
 *   2. POST /rest/api/3/issue/bulkfetch  (subtasks; only when there are any)  (read:jira-work)
 *   3. GET  /wiki/rest/api/search?cql=label="relief-basis" AND (tags)   (search:confluence; before review)
 *   4. GET  /wiki/api/v2/pages/{id}?body-format=storage                  (read:page:confluence; only on a hit)
 *   2, 3 and the KVS "waiting for Rovo" read run in parallel (settings KVS reads run alongside 1).
 */

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9}$/;
const SPACE_KEY = /^[A-Za-z0-9~_-]{1,255}$/;
const CALL_TIMEOUT_MS = 6000;
const MAX_RELIEF_TAGS = 10;
export const WAIT_LIMIT_MS = 120000;

/**
 * "Waiting for Guideword" survives a panel re-mount (Jira re-mounts the panel when the Rovo
 * sidebar opens): the request time is kept in KVS per work item + user, never shared.
 */
const waitKey = (issueKey, accountId) => `panel:wait:${issueKey}:${accountId}`;

async function readPendingReview(issueKey, accountId, reviewedAt) {
  if (!accountId) return null;
  const key = waitKey(issueKey, accountId);
  let w = null;
  try {
    w = await kvs.get(key);
  } catch {
    return null;
  }
  if (!w || typeof w.at !== 'string') return null;
  const age = Date.now() - Date.parse(w.at);
  const done = (reviewedAt ?? null) !== (w.baseline ?? null);
  if (done || !(age >= 0 && age < WAIT_LIMIT_MS)) {
    await kvs.delete(key).catch(() => {});
    return null;
  }
  return { startedAt: w.at, baseline: w.baseline ?? null };
}

const issueKeyOf = (req) => {
  const k = req?.context?.extension?.issue?.key;
  return typeof k === 'string' && ISSUE_KEY.test(k) ? k : null;
};
const accountIdOf = (req) => {
  const id = req?.context?.accountId;
  return typeof id === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(id) ? id : null;
};

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const NO_ISSUE = { ok: false, error: 'Open this panel on a Jira work item.' };

/** Wraps a panel resolver: uniform error shape, one short log line, never throws to the UI. */
const panelResolver = (name, fn) => async (req) => {
  const started = Date.now();
  const issueKey = issueKeyOf(req);
  if (!issueKey) return NO_ISSUE;
  try {
    const result = await fn({ req, issueKey, accountId: accountIdOf(req), payload: req?.payload ?? {} });
    const note = result?.logNote ? ` (${result.logNote})` : '';
    if (result && 'logNote' in result) delete result.logNote;
    if (result?.ok) console.log(`panel ${name} ${issueKey}: ok in ${Date.now() - started} ms${note}`);
    else console.warn(`panel ${name} ${issueKey}: ${result?.code ?? result?.error ?? 'failed'} (${Date.now() - started} ms)`);
    return result;
  } catch (err) {
    console.error(`panel ${name} ${issueKey}: crashed after ${Date.now() - started} ms: ${err?.message ?? err}`);
    return { ok: false, error: 'Something went wrong. Refresh the panel; if it happens again, an admin can check the Guideword logs.' };
  }
};

/** Work item + Guideword property in ONE call (GET issue supports `properties`). */
async function readIssue(issueKey, fields) {
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}?fields=${fields}&properties=${PROPERTY_KEY}`);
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
  const raw = res.body.properties?.[PROPERTY_KEY];
  let site = null;
  try {
    site = new URL(res.body.self).origin;
  } catch {
    site = null;
  }
  return {
    ok: true,
    id: res.body.id,
    property: raw === undefined ? null : raw,
    issue: {
      key: res.body.key ?? issueKey,
      summary: f.summary ?? '',
      descriptionText: f.description ? adfToText(f.description) : '',
      labels: Array.isArray(f.labels) ? f.labels : [],
      projectKey: f.project?.key ?? issueKey.split('-')[0],
      reporterId: f.reporter?.accountId ?? null,
      statusCategory: f.status?.statusCategory?.key ?? null,
      site,
    },
    subtaskKeys: (Array.isArray(f.subtasks) ? f.subtasks : []).map((s) => s?.key).filter(Boolean),
  };
}

async function readSubtasks(keys) {
  if (!keys.length) return { ok: true, subtasks: [] };
  const res = await jiraAsUser(route`/rest/api/3/issue/bulkfetch`, {
    method: 'POST',
    readOnly: true,
    body: JSON.stringify({ issueIdsOrKeys: keys.slice(0, 100), fields: ['summary', 'labels', 'status'] }),
  });
  if (!res.ok) return { ok: false, error: describeError(res), subtasks: [] };
  const subtasks = (res.body?.issues ?? []).map((it) => ({
    key: it.key,
    summary: it.fields?.summary ?? '',
    labels: Array.isArray(it.fields?.labels) ? it.fields.labels : [],
    status: { category: { key: it.fields?.status?.statusCategory?.key ?? null } },
    statusName: it.fields?.status?.name ?? null,
  }));
  subtasks.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  return { ok: true, subtasks };
}

/**
 * Relief-basis pages that mention the change's tags (for the rule floor preview).
 * Same query as the context engine; the top hit's body is read to know WHICH tags it mentions.
 */
async function readReliefPages(tags, spaceKey) {
  const queryTags = tags.slice(0, MAX_RELIEF_TAGS);
  if (!queryTags.length) return { ok: true, pages: [], checked: false };
  const inSpace = spaceKey ? ` AND space = "${spaceKey}"` : '';
  const anyTag = queryTags.map((t) => `text ~ "\\"${t}\\""`).join(' OR ');
  const cql = `type = page${inSpace} AND label = "${RELIEF_BASIS_LABEL}" AND (${anyTag})`;
  let search;
  try {
    search = await withTimeout(confluenceAsApp(route`/wiki/rest/api/search?cql=${cql}&limit=3`), CALL_TIMEOUT_MS, 'Confluence search');
  } catch (err) {
    return { ok: false, error: err?.message ?? 'Confluence search failed', pages: [], checked: true };
  }
  if (!search.ok) return { ok: false, status: search.status, error: describeError(search), pages: [], checked: true };
  const hits = (search.body?.results ?? [])
    .map((r) => ({ id: String(r?.content?.id ?? ''), title: r?.content?.title ?? r?.title ?? '' }))
    .filter((h) => /^\d+$/.test(h.id));
  if (!hits.length) return readKnownReliefPage(queryTags, spaceKey);

  const top = hits[0];
  let tagsMentioned = null;
  try {
    const page = await withTimeout(
      confluenceAsApp(route`/wiki/api/v2/pages/${top.id}?body-format=storage`),
      CALL_TIMEOUT_MS,
      'Confluence page'
    );
    if (page.ok) tagsMentioned = findTags(`${page.body?.title ?? top.title}\n${stripHtml(page.body?.body?.storage?.value ?? '')}`, queryTags);
  } catch {
    tagsMentioned = null;
  }
  // Pages after the first: CQL already proved they mention at least one tag; use the title only.
  const pages = hits.map((h, i) => ({
    title: h.title,
    labels: [RELIEF_BASIS_LABEL],
    ...(i === 0 && tagsMentioned ? { tagsMentioned } : {}),
  }));
  return { ok: true, pages, checked: true };
}

/**
 * Search found nothing: if Guideword created a relief-basis page in this space (demo plant), read
 * it directly. New pages can take minutes to reach the Confluence search index.
 */
async function readKnownReliefPage(queryTags, spaceKey) {
  const relief = (await knownPages(spaceKey)).find((p) => p.labels.includes(RELIEF_BASIS_LABEL));
  if (!relief) return { ok: true, pages: [], checked: true };
  try {
    const page = await withTimeout(
      confluenceAsApp(route`/wiki/api/v2/pages/${relief.id}?body-format=storage`),
      CALL_TIMEOUT_MS,
      'Confluence page'
    );
    if (!page.ok) return { ok: true, pages: [], checked: true };
    const title = String(page.body?.title ?? '');
    const tagsMentioned = findTags(`${title}\n${stripHtml(page.body?.body?.storage?.value ?? '')}`, queryTags);
    if (!tagsMentioned.length) return { ok: true, pages: [], checked: true };
    return { ok: true, pages: [{ title, labels: [RELIEF_BASIS_LABEL], tagsMentioned }], checked: true };
  } catch {
    return { ok: true, pages: [], checked: true };
  }
}

async function settings() {
  const [demoMode, roleMap, targets] = await Promise.all([getDemoMode(), getRoleMap(), getTargets().catch(() => null)]);
  return { demoMode, roleMap, spaceKey: targets?.spaceKey && SPACE_KEY.test(targets.spaceKey) ? targets.spaceKey : null };
}

const ISSUE_FIELDS = 'summary,description,labels,subtasks,project,reporter,status';

async function loadState(issueKey, accountId) {
  const [read, cfg] = await Promise.all([readIssue(issueKey, ISSUE_FIELDS), settings()]);
  if (!read.ok) return { ok: false, error: read.error, logNote: `read ${read.status}` };

  const isMoc = read.issue.labels.includes(MOC_LABEL);
  const validity = validateProperty(read.property);
  const reviewed = validity.ok && read.property?.review != null;
  // Only well-formed tags: these go into a Confluence CQL query that runs as the app.
  const intakeTags = safeIntakeTags(read.property);
  const tags = [...new Set([...intakeTags, ...detectTags(read.issue.summary, read.issue.descriptionText, read.issue.projectKey)])];
  const wantRelief = isMoc && validity.ok && !reviewed;

  // Independent reads in parallel: subtasks (Jira), relief basis (Confluence), waiting flag (KVS).
  const [subs, relief, pendingReview] = await Promise.all([
    isMoc ? readSubtasks(read.subtaskKeys) : { ok: true, subtasks: [] },
    wantRelief ? readReliefPages(tags, cfg.spaceKey) : { ok: true, pages: null, checked: false },
    isMoc ? readPendingReview(issueKey, accountId, reviewed ? read.property.review.reviewedAt : null) : null,
  ]);

  const state = buildPanelState({
    issue: read.issue,
    property: read.property,
    subtasks: subs.subtasks,
    demoMode: cfg.demoMode,
    roleMap: cfg.roleMap,
    accountId,
    reliefPages: relief.pages,
    confluence: relief.checked ? { ok: relief.ok, checked: true, error: relief.ok ? null : relief.error } : { ok: true, checked: false },
  });
  return {
    ok: true,
    ...state,
    pendingReview,
    subtasksError: subs.ok ? null : `Could not read the subtasks (${subs.error}).`,
    logNote: `state=${state.state} subtasks=${read.subtaskKeys.length} relief=${relief.checked ? (relief.ok ? relief.pages.length : 'FAIL') : '-'}`,
  };
}

async function writeProperty(issueKey, value) {
  const size = checkPropertySize(value);
  if (size && size.ok === false) return { ok: false, error: size.error ?? 'The Guideword data is too large.' };
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  });
  if (res.ok) return { ok: true };
  return {
    ok: false,
    status: res.status,
    error:
      res.status === 403
        ? 'You need permission to edit this work item to change its Guideword data.'
        : `Could not save (${describeError(res)}).`,
  };
}

/** Short audit comment, written as the signer (so Jira shows who signed). Best effort. */
async function postSignOffComment(issueKey, { role, riskLevel, reviewedAt, demoMode }) {
  const text = `Guideword sign-off: ${ROLE_LABELS[role] ?? role} signed this MOC at ${riskLevel ?? 'unknown'} risk (review of ${String(
    reviewedAt ?? ''
  )
    .slice(0, 16)
    .replace('T', ' ')} UTC).${demoMode ? ' Demo mode was on.' : ''}`;
  const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    body: JSON.stringify({
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    }),
  });
  return res.ok;
}

export function definePanelResolvers(resolver) {
  /** Everything the panel needs, in one round-trip. */
  resolver.define(
    'panelGetState',
    panelResolver('getState', async ({ issueKey, accountId }) => loadState(issueKey, accountId))
  );

  /** Cheap poll while waiting for the Rovo review and its PSSR items: only the property (1 REST call). */
  resolver.define(
    'panelGetReviewStamp',
    panelResolver('reviewStamp', async ({ issueKey }) => {
      const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`);
      if (res.status === 404) return { ok: true, reviewedAt: null, pssrUpdatedAt: null };
      if (!res.ok) return { ok: false, error: describeError(res) };
      const v = res.body?.value;
      const r = v?.review;
      return {
        ok: true,
        reviewedAt: r && typeof r.reviewedAt === 'string' ? r.reviewedAt : null,
        pssrUpdatedAt: typeof v?.pssrUpdatedAt === 'string' ? v.pssrUpdatedAt : null,
      };
    })
  );

  /** Remembers that this user started a review in Rovo (so waiting survives a re-mount). */
  resolver.define(
    'panelReviewRequested',
    panelResolver('reviewRequested', async ({ issueKey, accountId, payload }) => {
      if (!accountId) return { ok: false, error: 'Guideword could not tell who you are. Reload the page.' };
      const baseline = typeof payload?.baseline === 'string' && payload.baseline.length <= 40 ? payload.baseline : null;
      await kvs.set(waitKey(issueKey, accountId), { at: new Date().toISOString(), baseline });
      return { ok: true };
    })
  );

  /** Stops waiting (Refresh pressed, or the wait timed out). */
  resolver.define(
    'panelStopWaiting',
    panelResolver('stopWaiting', async ({ issueKey, accountId }) => {
      if (accountId) await kvs.delete(waitKey(issueKey, accountId)).catch(() => {});
      return { ok: true };
    })
  );

  /** Adds label 'moc' and starts the intake with tags detected in the summary and description. */
  resolver.define(
    'panelMakeMoc',
    panelResolver('makeMoc', async ({ issueKey }) => {
      const read = await readIssue(issueKey, 'summary,description,labels,project,reporter');
      if (!read.ok) return { ok: false, error: read.error };
      if (!validateProperty(read.property).ok) {
        return { ok: false, error: 'The Guideword data on this work item is invalid. Ask an admin to check it before making it an MOC.' };
      }
      const tags = detectTags(read.issue.summary, read.issue.descriptionText, read.issue.projectKey);
      if (!read.issue.labels.includes(MOC_LABEL)) {
        const res = await jiraAsUser(route`/rest/api/3/issue/${issueKey}`, {
          method: 'PUT',
          body: JSON.stringify({ update: { labels: [{ add: MOC_LABEL }] } }),
        });
        if (!res.ok) {
          return {
            ok: false,
            error: res.status === 403 ? 'You need permission to edit this work item to make it an MOC.' : `Could not add the label (${describeError(res)}).`,
          };
        }
      }
      const saved = await writeProperty(issueKey, initialProperty(read.property, tags, read.issue.reporterId));
      if (!saved.ok) return saved;
      return { ok: true, detectedTags: tags, logNote: `tags=${tags.length}` };
    })
  );

  /** Validates and saves the intake (change type, tags, temporary + expiry). */
  resolver.define(
    'panelSaveIntake',
    panelResolver('saveIntake', async ({ issueKey, accountId, payload }) => {
      if (!accountId) return { ok: false, error: 'Guideword could not tell who you are. Reload the page.' };
      const checked = validateIntake(payload?.intake);
      if (!checked.ok) return { ok: false, error: 'Check the highlighted fields.', fieldErrors: checked.errors, code: 'INVALID_INTAKE' };
      const read = await readIssue(issueKey, 'labels');
      if (!read.ok) return { ok: false, error: read.error };
      if (!read.issue.labels.includes(MOC_LABEL)) return { ok: false, error: 'Make this work item an MOC first.' };
      if (!validateProperty(read.property).ok) {
        return { ok: false, error: 'The Guideword data on this work item is invalid. Run the AI safety review again.' };
      }
      const next = applyIntake(read.property, checked.intake, { accountId });
      const saved = await writeProperty(issueKey, next.property);
      if (!saved.ok) return saved;
      return {
        ok: true,
        approvalsCleared: next.approvalsCleared,
        logNote: `type=${checked.intake.changeType} tags=${checked.intake.equipmentTags.length} temp=${checked.intake.temporary} changed=${next.changed}`,
      };
    })
  );

  /**
   * Sign-off for one role. Rules (server side, see checkSignOff): requester cannot sign their own
   * change and the user must be mapped to the role — both lifted only in demo mode; the role must
   * be required and not yet signed; the review must be the one the user looked at.
   */
  resolver.define(
    'panelSignOff',
    panelResolver('signOff', async ({ issueKey, accountId, payload }) => {
      const role = typeof payload?.role === 'string' ? payload.role : null;
      // The review the signer actually saw is mandatory: no stamp → treated as stale.
      const seenReviewedAt = typeof payload?.reviewedAt === 'string' ? payload.reviewedAt : null;
      const [read, cfg] = await Promise.all([readIssue(issueKey, 'labels,reporter'), settings()]);
      if (!read.ok) return { ok: false, error: read.error };
      const check = checkSignOff({
        property: read.property,
        role,
        accountId,
        requesterId: read.issue.reporterId,
        demoMode: cfg.demoMode,
        roleMap: cfg.roleMap,
        isMoc: read.issue.labels.includes(MOC_LABEL),
        seenReviewedAt,
      });
      if (!check.ok) return { ok: false, code: check.code, error: check.error };
      const next = applySignOff(read.property, role, accountId);
      const saved = await writeProperty(issueKey, next);
      if (!saved.ok) return saved;
      const commented = await postSignOffComment(issueKey, {
        role,
        riskLevel: next.riskLevel,
        reviewedAt: next.review?.reviewedAt,
        demoMode: cfg.demoMode,
      }).catch(() => false);
      return { ok: true, role, logNote: `role=${role} demo=${cfg.demoMode} comment=${commented}` };
    })
  );
}
