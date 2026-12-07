import { route } from '@forge/api';
import { confluenceAsApp, describeError, jiraAsUser } from '../lib/http';
import { getTargets } from '../lib/settings';
import { extractTags, findTags, isTag } from '../engine/tags.js';
import { scopeHash } from '../engine/scope.js';
import { CHANGE_TYPES } from '../engine/rules.js';
import { adfToText, excerpt, stripHtml } from './text.js';
import {
  MAX_CANDIDATES,
  MAX_CONTEXT_BYTES,
  MAX_PAGES,
  MAX_RELATED,
  PAGE_EXCERPT,
  PROCEDURE_EXCERPT,
  enforceBudget,
  rankCandidates,
  rankPages,
} from './rank.js';
import { byteLength } from '../engine/validate.js';
import { RELIEF_BASIS_LABEL } from '../engine/rules.js';
import { knownPages } from './knownPages.js';

/**
 * gatherContext(issueKey) — everything the safety review needs about one MOC work item.
 *
 *   Jira (as the user, so Jira permissions apply):
 *     GET /rest/api/3/issue/{key}                        read:jira-work
 *     GET /rest/api/3/issue/{key}/properties/guideword   read:jira-work
 *     GET /rest/api/3/search/jql                         read:jira-work  (same project, label moc)
 *   Confluence (as the app; restricted to the configured knowledge space when one is set):
 *     GET /wiki/rest/api/search?cql=…                    search:confluence
 *     GET /wiki/api/v2/pages/{id}?body-format=storage&include-labels=true   read:page:confluence
 *
 * Every call has its own timeout. Failures become warnings[] and the rest is still returned;
 * only an unreadable work item is fatal ({ ok: false, error }).
 */

export const CALL_TIMEOUT_MS = 6000;
const MAX_QUERY_TAGS = 10;
const CQL_LIMIT = 10;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9}$/;
const SPACE_KEY = /^[A-Za-z0-9~_-]{1,255}$/;

const defaultDeps = {
  jira: jiraAsUser,
  confluence: confluenceAsApp,
  getTargets,
  knownPages,
  timeoutMs: CALL_TIMEOUT_MS,
};

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const phrase = (tag) => `text ~ "\\"${tag}\\""`;

export async function gatherContext(issueKey, deps = {}) {
  const d = { ...defaultDeps, ...deps };
  const started = Date.now();
  const warnings = [];

  /** Runs one REST call with a timeout; returns the response or null (and records a warning). */
  const call = async (label, fn) => {
    try {
      const res = await withTimeout(Promise.resolve().then(fn), d.timeoutMs, label);
      if (!res?.ok) warnings.push(`${label}: ${describeError(res)}`);
      return res;
    } catch (err) {
      warnings.push(`${label}: ${err?.message ?? 'failed'}`);
      return null;
    }
  };

  const key = String(issueKey ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) {
    return { ok: false, error: `"${String(issueKey ?? '').slice(0, 40)}" is not a Jira work item key (example: MOC-1).` };
  }

  // 1. Work item + Guideword property ------------------------------------------------------
  const [issueRes, propRes] = await Promise.all([
    call('Jira work item', () =>
      d.jira(route`/rest/api/3/issue/${key}?fields=summary,description,labels,issuetype,status,project,created`)
    ),
    (async () => {
      try {
        return await withTimeout(d.jira(route`/rest/api/3/issue/${key}/properties/guideword`), d.timeoutMs, 'Guideword property');
      } catch (err) {
        warnings.push(`Guideword property: ${err?.message ?? 'failed'}`);
        return null;
      }
    })(),
  ]);
  if (!issueRes?.ok || !issueRes.body?.fields) {
    const notFound = issueRes?.status === 404;
    return {
      ok: false,
      error: notFound
        ? `Work item ${key} was not found, or you do not have permission to see it.`
        : `Could not read work item ${key}${issueRes ? ` (${describeError(issueRes)})` : ''}.`,
      warnings,
    };
  }
  if (propRes && !propRes.ok && propRes.status !== 404) warnings.push(`Guideword property: ${describeError(propRes)}`);

  const f = issueRes.body.fields;
  const site = (() => {
    try {
      return new URL(issueRes.body.self).origin;
    } catch {
      return null;
    }
  })();
  const projectKey = /^[A-Z][A-Z0-9_]{0,49}$/.test(f.project?.key ?? '') ? f.project.key : key.split('-')[0];
  const description = adfToText(f.description).trim();
  const changeText = `${f.summary ?? ''}\n${description}`;
  const property = propRes?.ok && propRes.body?.value && typeof propRes.body.value === 'object' ? propRes.body.value : null;
  const intakeIn = property?.intake && typeof property.intake === 'object' ? property.intake : {};

  // Human-confirmed intake tags first, then tags found in the text.
  const intakeTags = (Array.isArray(intakeIn.equipmentTags) ? intakeIn.equipmentTags : [])
    .filter((t) => isTag(t))
    .map((t) => t.toUpperCase());
  const tags = [...new Set([...intakeTags, ...extractTags(changeText, { ignorePrefixes: [projectKey] })])];
  const queryTags = tags.slice(0, MAX_QUERY_TAGS);
  if (tags.length > MAX_QUERY_TAGS) warnings.push(`Only the first ${MAX_QUERY_TAGS} of ${tags.length} tags were searched.`);
  if (tags.length === 0) warnings.push('No equipment tags found. Add tags such as C-201 to the work item.');

  // 2. Searches in parallel ------------------------------------------------------------------
  let spaceKey = null;
  try {
    const targets = await d.getTargets();
    if (targets?.spaceKey && SPACE_KEY.test(targets.spaceKey)) spaceKey = targets.spaceKey;
  } catch {
    warnings.push('Settings: could not read the configured Confluence space; searching the whole site.');
  }
  const inSpace = spaceKey ? ` AND space = "${spaceKey}"` : '';
  const cql = (q, limit = CQL_LIMIT) =>
    d.confluence(route`/wiki/rest/api/search?cql=${q}&limit=${String(limit)}`);

  const anyTag = queryTags.map(phrase).join(' OR ');
  const [tagResults, reliefRes, procRes, jqlRes, known] = await Promise.all([
    Promise.all(
      queryTags.map((tag) => call(`Confluence search ${tag}`, () => cql(`type = page${inSpace} AND ${phrase(tag)}`)))
    ),
    anyTag
      ? call('Confluence relief-basis search', () =>
          cql(`type = page${inSpace} AND label = "relief-basis" AND (${anyTag})`, 5)
        )
      : null,
    call('MOC procedure search', () => cql(`type = page${inSpace} AND label = "moc-procedure" ORDER BY lastmodified DESC`, 1)),
    anyTag
      ? call('Jira search for related MOCs', () =>
          d.jira(
            route`/rest/api/3/search/jql?jql=${`project = "${projectKey}" AND labels = "moc" AND issuekey != "${key}" AND (${anyTag}) ORDER BY created DESC`}&maxResults=${String(
              MAX_RELATED
            )}&fields=summary,status,labels,created,description`
          )
        )
      : null,
    // Pages Guideword created in this space (demo plant): read directly in case search lags.
    spaceKey && d.knownPages ? Promise.resolve(d.knownPages(spaceKey)).catch(() => []) : [],
  ]);

  const hitsOf = (res) =>
    (res?.ok ? res.body?.results ?? [] : [])
      .map((r) => ({ id: String(r?.content?.id ?? ''), title: r?.content?.title ?? r?.title ?? '' }))
      .filter((h) => h.id);
  const hitsByTag = Object.fromEntries(queryTags.map((t, i) => [t, hitsOf(tagResults[i])]));
  const reliefIds = hitsOf(reliefRes).map((h) => h.id);
  let procedureHit = hitsOf(procRes)[0] ?? null;

  const fetchPage = async (id) => {
    const res = await call(`Confluence page ${id}`, () =>
      d.confluence(route`/wiki/api/v2/pages/${id}?body-format=storage&include-labels=true`)
    );
    if (!res?.ok || !res.body) return null;
    const b = res.body;
    const text = stripHtml(b.body?.storage?.value ?? '');
    const base = b._links?.base ?? (site ? `${site}/wiki` : '');
    return {
      id: String(b.id ?? id),
      title: String(b.title ?? ''),
      url: b._links?.webui ? `${base}${b._links.webui}` : null,
      labels: (b.labels?.results ?? []).map((l) => l?.name).filter((n) => typeof n === 'string'),
      text,
    };
  };

  // 2b. Search-index safety net: merge Guideword's own pages that the search has not returned.
  const pageCache = new Map();
  const searchedIds = new Set([
    ...Object.values(hitsByTag).flat().map((h) => h.id),
    ...reliefIds,
    ...(procedureHit ? [procedureHit.id] : []),
  ]);
  const unseen = (Array.isArray(known) ? known : []).filter((p) => p?.id && !searchedIds.has(p.id));
  if (unseen.length) {
    const read = (await Promise.all(unseen.map((p) => fetchPage(p.id)))).filter(Boolean);
    let added = 0;
    for (const p of read) {
      pageCache.set(p.id, p);
      const body = `${p.title}\n${p.text}`;
      if (!procedureHit && p.labels.includes('moc-procedure')) {
        procedureHit = { id: p.id, title: p.title };
        added += 1;
        continue;
      }
      const mentioned = findTags(body, queryTags);
      if (!mentioned.length) continue;
      added += 1;
      for (const t of mentioned) hitsByTag[t] = [...(hitsByTag[t] ?? []), { id: p.id, title: p.title }];
      if (p.labels.includes(RELIEF_BASIS_LABEL)) reliefIds.push(p.id);
    }
    if (added) {
      warnings.push(
        `Confluence search has not indexed ${added} new Guideword page(s) yet; they were read directly.`
      );
    }
  }
  if (procRes?.ok && !procedureHit) {
    warnings.push(`No page labelled "moc-procedure"${spaceKey ? ` in space ${spaceKey}` : ''}. Load the demo plant or label your MOC procedure page.`);
  }

  // 3. Fetch candidate pages (+ the procedure) in parallel -------------------------------
  const candidates = rankCandidates(hitsByTag, {
    pinned: reliefIds,
    exclude: procedureHit ? [procedureHit.id] : [],
    max: MAX_CANDIDATES,
  });
  const fetchCached = (id) => (pageCache.has(id) ? pageCache.get(id) : fetchPage(id));
  const [fetched, procedurePage] = await Promise.all([
    Promise.all(candidates.map(fetchCached)),
    procedureHit ? fetchCached(procedureHit.id) : null,
  ]);

  const pages = rankPages(
    fetched
      .filter(Boolean)
      .filter((p) => !p.labels.includes('moc-procedure'))
      .map((p) => ({ ...p, tagsMentioned: findTags(`${p.title}\n${p.text}`, tags) })),
    { max: MAX_PAGES }
  ).map(({ text, ...p }) => ({ ...p, excerpt: excerpt(text, PAGE_EXCERPT) }));

  const mocProcedure = procedurePage
    ? {
        id: procedurePage.id,
        title: procedurePage.title,
        url: procedurePage.url,
        labels: procedurePage.labels,
        excerpt: excerpt(procedurePage.text, PROCEDURE_EXCERPT),
      }
    : null;

  // 4. Related MOCs -----------------------------------------------------------------------------
  const relatedMocs = (jqlRes?.ok ? jqlRes.body?.issues ?? [] : []).slice(0, MAX_RELATED).map((it) => ({
    key: it.key,
    summary: excerpt(it.fields?.summary ?? '', 200),
    status: it.fields?.status?.name ?? null,
    statusCategory: it.fields?.status?.statusCategory?.key ?? null,
    created: it.fields?.created ?? null,
    url: site ? `${site}/browse/${it.key}` : null,
    sharedTags: findTags(`${it.fields?.summary ?? ''}\n${adfToText(it.fields?.description)}`, tags),
  }));

  // 5. Assemble + budget ------------------------------------------------------------------------
  const changeType = CHANGE_TYPES.includes(intakeIn.changeType) ? intakeIn.changeType : null;
  const ctx = {
    ok: true,
    issueKey: key,
    issue: {
      key,
      url: site ? `${site}/browse/${key}` : null,
      summary: f.summary ?? '',
      description: excerpt(description, 6000),
      // Fingerprint of the full summary + description (J-03: edits after review mark it stale).
      scopeHash: scopeHash(f.summary ?? '', description),
      labels: Array.isArray(f.labels) ? f.labels : [],
      issueType: f.issuetype?.name ?? null,
      status: f.status?.name ?? null,
      projectKey,
    },
    intake: {
      changeType,
      temporary: intakeIn.temporary === true,
      temporaryExpiry: typeof intakeIn.temporaryExpiry === 'string' ? intakeIn.temporaryExpiry : null,
      equipmentTags: tags,
    },
    tags,
    knowledgeSpace: spaceKey,
    pages,
    mocProcedure,
    relatedMocs,
    contextSources: [...pages, ...(mocProcedure ? [mocProcedure] : [])]
      .filter((p) => p.url)
      .map((p) => ({ url: p.url, title: p.title })),
    property,
    warnings,
    stats: {},
  };
  enforceBudget(ctx, MAX_CONTEXT_BYTES);
  ctx.stats = { bytes: byteLength(ctx), ms: Date.now() - started, candidates: candidates.length };
  return ctx;
}

/** Text the rule floor scans: summary + description of the change. */
export const changeTextOf = (ctx) => `${ctx?.issue?.summary ?? ''}\n${ctx?.issue?.description ?? ''}`;
