import api from '@forge/api';

/**
 * Thin wrappers around Forge product fetch with:
 *  - JSON parsing that never throws (bad JSON → null body),
 *  - a timeout on every call (default 10 s, well inside the 25 s resolver limit); a timeout or a
 *    network error becomes a normal failed result (status 0) instead of an exception,
 *  - one or two polite retries on HTTP 429 / 503 using Retry-After (capped) — ONLY for reads
 *    (GET, or a read-only POST such as bulkfetch marked { readOnly: true }). Writes are never
 *    retried automatically, so a slow write can never be applied twice by this layer,
 *  - a uniform result shape: { ok, status, body, text }.
 *
 * `route` values must be built with the `route` tagged template from @forge/api
 * so path parameters are escaped.
 */

const MAX_RETRIES = 2;
const MAX_WAIT_MS = 3000;
export const DEFAULT_TIMEOUT_MS = 10000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when the request only reads data, so repeating it is harmless. */
export const isReadRequest = (options = {}) => {
  const method = String(options.method ?? 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD' || options.readOnly === true;
};

/** Resolves with the request's response, or rejects after `ms` (the timer is always cleared). */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`Request timed out after ${ms} ms`), { code: 'TIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function send(requester, path, options = {}) {
  const { readOnly, timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const headers = { Accept: 'application/json', ...(fetchOptions.headers ?? {}) };
  if (fetchOptions.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const canRetry = isReadRequest({ method: fetchOptions.method, readOnly });
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await withTimeout(Promise.resolve().then(() => requester(path, { ...fetchOptions, headers })), timeoutMs);
    } catch (err) {
      // Timeout or network failure: a normal failed result the caller turns into a friendly message.
      const text = err?.code === 'TIMEOUT' ? err.message : 'The Atlassian API could not be reached';
      return { ok: false, status: 0, body: null, text };
    }
    if ((res.status === 429 || res.status === 503) && canRetry && attempt < MAX_RETRIES) {
      // Retry-After is in seconds; fall back to a short exponential back-off.
      const retryAfter = Number(res.headers?.get?.('Retry-After'));
      const waitMs = Math.min(
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt,
        MAX_WAIT_MS
      );
      console.warn(`HTTP ${res.status} on ${fetchOptions.method ?? 'GET'} – retrying in ${waitMs} ms`);
      await sleep(waitMs);
      continue;
    }
    let text = '';
    try {
      text = await res.text();
    } catch {
      text = '';
    }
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

/** Confluence REST as the app (works from a Jira-required app; Confluence must be on the installation). */
export const confluenceAsApp = (path, options) =>
  send((p, o) => api.asApp().requestConfluence(p, o), path, options);

/** Short, log-safe description of a failed response (never includes headers/tokens). */
export function describeError(res) {
  const errors = res?.body?.errors;
  const first = Array.isArray(errors) ? errors[0]?.title ?? errors[0]?.detail : Object.values(errors ?? {})[0];
  const msg = String(
    res?.body?.errorMessages?.[0] || (typeof first === 'string' ? first : '') || res?.body?.message || (res?.text ?? '')
  ).slice(0, 200);
  if (res?.status === 0) return msg || 'No response from the Atlassian API';
  return `HTTP ${res?.status}${msg ? `: ${msg}` : ''}`;
}
