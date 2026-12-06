import api from '@forge/api';

/**
 * Thin wrappers around Forge product fetch with:
 *  - JSON parsing that never throws (bad JSON → null body),
 *  - one or two polite retries on HTTP 429 / 503 using Retry-After (capped so we
 *    stay well inside the resolver time limit),
 *  - a uniform result shape: { ok, status, body, text }.
 *
 * `route` values must be built with the `route` tagged template from @forge/api
 * so path parameters are escaped.
 */

const MAX_RETRIES = 2;
const MAX_WAIT_MS = 3000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function send(requester, path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers ?? {}) };
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  for (let attempt = 0; ; attempt += 1) {
    const res = await requester(path, { ...options, headers });
    if ((res.status === 429 || res.status === 503) && attempt < MAX_RETRIES) {
      // Retry-After is in seconds; fall back to a short exponential back-off.
      const retryAfter = Number(res.headers.get('Retry-After'));
      const waitMs = Math.min(
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt,
        MAX_WAIT_MS
      );
      console.warn(`HTTP ${res.status} on ${options.method ?? 'GET'} – retrying in ${waitMs} ms`);
      await sleep(waitMs);
      continue;
    }
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body, text };
  }
}

/** Jira REST as the current user (Jira permissions apply). */
export const jiraAsUser = (path, options) =>
  send((p, o) => api.asUser().requestJira(p, o), path, options);

/** Jira REST as the app. Only for actions the caller was already authorized for in code. */
export const jiraAsApp = (path, options) =>
  send((p, o) => api.asApp().requestJira(p, o), path, options);

/** Confluence REST as the app (works from a Jira-required app; proven in spike C). */
export const confluenceAsApp = (path, options) =>
  send((p, o) => api.asApp().requestConfluence(p, o), path, options);

/** Short, log-safe description of a failed response (never includes headers/tokens). */
export function describeError(res) {
  const msg =
    res?.body?.errorMessages?.[0] ||
    Object.values(res?.body?.errors ?? {})[0] ||
    res?.body?.errors?.[0]?.title ||
    res?.body?.message ||
    (res?.text ?? '').slice(0, 200);
  return `HTTP ${res?.status}${msg ? `: ${msg}` : ''}`;
}
