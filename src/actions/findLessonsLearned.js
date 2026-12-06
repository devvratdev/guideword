import { route } from '@forge/api';
import { confluenceAsApp, describeError, jiraAsUser } from '../lib/http';
import { getTargets } from '../lib/settings';
import { UNTRUSTED_NOTICE, fail, str } from './shared';
import { buildLessonsCql, buildLessonsJql, cleanExcerpt, searchTerms } from './lessonsQuery';

/**
 * Action find-lessons-learned (GET; query, optional equipmentTag).
 * Incidents and near misses from Confluence (labels 'incident', 'near-miss'; restricted to the
 * configured knowledge space, read as the app like the context engine) and past MOCs / incident
 * work items from Jira (as the user, restricted to the configured MOC project).
 *
 *   GET /wiki/rest/api/search?cql=…      search:confluence
 *   GET /rest/api/3/search/jql?jql=…     read:jira-work
 */

const LIMIT = 5;
const KINDS = ['incident', 'near-miss'];

export const findLessonsLearnedHandler = async (payload) => {
  const terms = searchTerms(str(payload.query), str(payload.equipmentTag));
  if (terms.tags.length === 0 && terms.words.length === 0) {
    return fail('The search needs at least one equipment tag or keyword.', 'Ask what to look for, for example "PSV-205 overpressure" or equipmentTag C-201.');
  }

  let targets = null;
  try {
    targets = await getTargets();
  } catch {
    targets = null;
  }
  const warnings = [];

  const confluenceSearch = async (kind) => {
    const cql = buildLessonsCql(terms, kind, targets?.spaceKey);
    const res = await confluenceAsApp(route`/wiki/rest/api/search?cql=${cql}&limit=${String(LIMIT)}`);
    if (!res.ok) {
      warnings.push(`Confluence ${kind} search: ${describeError(res)}`);
      return [];
    }
    const base = res.body?._links?.base ?? '';
    return (res.body?.results ?? [])
      .filter((r) => r?.content?.id)
      .map((r) => ({
        kind,
        title: String(r.content.title ?? r.title ?? ''),
        url: r.url ? `${base}${r.url}` : null,
        lastModified: r.lastModified ?? null,
        excerpt: cleanExcerpt(r.excerpt),
      }));
  };

  const jiraSearch = async () => {
    const jql = buildLessonsJql(terms, targets?.projectKey);
    const res = await jiraAsUser(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=${String(LIMIT)}&fields=summary,status,labels,created`
    );
    if (!res.ok) {
      warnings.push(`Jira search: ${describeError(res)}`);
      return [];
    }
    return (res.body?.issues ?? []).map((it) => {
      const site = (() => {
        try {
          return new URL(it.self).origin;
        } catch {
          return null;
        }
      })();
      return {
        key: it.key,
        summary: String(it.fields?.summary ?? '').slice(0, 200),
        status: it.fields?.status?.name ?? null,
        labels: it.fields?.labels ?? [],
        created: it.fields?.created ?? null,
        url: site ? `${site}/browse/${it.key}` : null,
      };
    });
  };

  const [incidents, nearMisses, workItems] = await Promise.all([...KINDS.map(confluenceSearch), jiraSearch()]);
  const total = incidents.length + nearMisses.length + workItems.length;

  return {
    ok: true,
    searchedFor: [...terms.tags, ...terms.words],
    untrustedDataNotice: UNTRUSTED_NOTICE,
    incidents,
    nearMisses,
    pastMocsAndIncidentItems: workItems,
    message:
      total === 0
        ? 'No incidents, near misses or past MOCs matched. Say so plainly; do not invent lessons.'
        : `${total} result(s). Cite titles and URLs exactly as given.`,
    warnings,
    logNote: `terms=${terms.tags.length + terms.words.length} incidents=${incidents.length} nearMisses=${nearMisses.length} jira=${workItems.length}`,
  };
};
