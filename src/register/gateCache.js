import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { describeError, jiraAsApp } from '../lib/http';
import { readIssueWithSubtasks } from '../actions/jira';
import { summarizePssr } from './model';

/**
 * Cached PSSR summary per MOC in KVS (key gate:<ISSUE-KEY>) — for the MOC Register ONLY.
 * The workflow validators and the panel always read primary data (property + live subtasks).
 */

export const cacheKey = (issueKey) => `gate:${issueKey}`;
const BATCH = 25; // KVS batch operations take at most 25 keys

/** Re-reads the MOC's subtasks and stores the PSSR summary. requester: jiraAsApp (trigger) or jiraAsUser. */
export async function refreshGateCache(parentKey, requester = jiraAsApp) {
  const read = await readIssueWithSubtasks(parentKey, requester);
  if (!read.ok) return { ok: false, error: read.error };
  if (!read.parent.labels.includes('moc')) return { ok: true, skipped: 'not an MOC' };
  const summary = summarizePssr(read.subtasks, new Date(), read.property);
  await kvs.set(cacheKey(parentKey), summary);
  return { ok: true, summary };
}

/** { KEY: summary } for many MOCs (batchGet, 25 keys per call, in parallel). */
export async function readGateCaches(issueKeys) {
  const out = {};
  const chunks = [];
  for (let i = 0; i < issueKeys.length; i += BATCH) chunks.push(issueKeys.slice(i, i + BATCH));
  const results = await Promise.all(chunks.map((c) => kvs.batchGet(c.map((k) => ({ key: cacheKey(k) })))));
  for (const r of results) {
    for (const item of r?.successfulKeys ?? []) out[item.key.replace(/^gate:/, '')] = item.value;
  }
  return out;
}

/** Stores many summaries (batchSet, 25 per call). */
export async function writeGateCaches(summaries) {
  const entries = Object.entries(summaries);
  const chunks = [];
  for (let i = 0; i < entries.length; i += BATCH) chunks.push(entries.slice(i, i + BATCH));
  await Promise.all(chunks.map((c) => kvs.batchSet(c.map(([k, v]) => ({ key: cacheKey(k), value: v })))));
}

/**
 * Labels + status for many subtasks in one call per 100 keys (POST /rest/api/3/issue/bulkfetch).
 * → { ok, byKey: { KEY: { key, labels, status: { category: { key } } } } }
 */
export async function bulkFetchSubtasks(keys, requester) {
  const byKey = {};
  const chunks = [];
  for (let i = 0; i < keys.length; i += 100) chunks.push(keys.slice(i, i + 100));
  const results = await Promise.all(
    chunks.map((c) =>
      requester(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        readOnly: true,
        body: JSON.stringify({ issueIdsOrKeys: c, fields: ['labels', 'status'] }),
      })
    )
  );
  for (const res of results) {
    if (!res.ok) return { ok: false, error: describeError(res), byKey };
    for (const it of res.body?.issues ?? []) {
      byKey[it.key] = {
        key: it.key,
        labels: Array.isArray(it.fields?.labels) ? it.fields.labels : [],
        status: { category: { key: it.fields?.status?.statusCategory?.key ?? null } },
      };
    }
  }
  return { ok: true, byKey };
}
