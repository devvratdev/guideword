import { refreshGateCache } from '../register/gateCache';
import { jiraAsApp } from '../lib/http';
import { parentToRefresh } from './events';

/**
 * Product event trigger (avi:jira:updated:issue, avi:jira:created:issue), filtered in the manifest
 * to subtasks with a parent. When a subtask's status or labels change (or a subtask is created),
 * the parent's cached PSSR summary is refreshed for the MOC Register.
 * Runs as the app (events have no user session); reads only — the cache lives in KVS.
 */

export const pssrSubtaskChanged = async (event) => {
  try {
    const parentKey = parentToRefresh(event);
    if (!parentKey) return;
    const started = Date.now();
    const r = await refreshGateCache(parentKey, jiraAsApp);
    if (!r.ok) console.warn(`PSSR trigger: ${event.issue.key} → ${parentKey} refresh failed (${r.error})`);
    else if (r.skipped) console.log(`PSSR trigger: ${event.issue.key} → ${parentKey} skipped (${r.skipped})`);
    else
      console.log(
        `PSSR trigger: ${event.issue.key} (${event.eventType}) → ${parentKey} PSSR ${r.summary.done}/${r.summary.total} open=[${r.summary.open.join(', ')}] ms=${Date.now() - started}`
      );
  } catch (err) {
    console.error(`PSSR trigger crashed: ${err?.message}`);
  }
};
