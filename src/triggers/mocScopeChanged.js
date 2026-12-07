import { route } from '@forge/api';
import { adfToText } from '../context/text';
import { decideScopeChange, scopeFieldsChanged, scopeHash } from '../engine/scope';
import { describeError, jiraAsApp } from '../lib/http';
import { roleName } from '../actions/reviewModel';

/**
 * Product event trigger (avi:jira:updated:issue), filtered in the manifest to edits of the
 * summary or description of a work item that is not a subtask (J-03).
 *
 * When an MOC's scope is edited AFTER its safety review (the scope hash saved with the review no
 * longer matches), the review is marked stale and every sign-off is cleared, with ONE audit
 * comment. The authorization gate then blocks until the review is run again and people sign
 * again. Runs as the app (events have no user session).
 */

const PROPERTY_KEY = 'guideword';

function auditComment({ reviewedAt, clearedRoles }) {
  const day = typeof reviewedAt === 'string' ? reviewedAt.slice(0, 16).replace('T', ' ') : 'the last review';
  const cleared = clearedRoles.length
    ? `The sign-offs from ${clearedRoles.map(roleName).join(', ')} were cleared because they approved the earlier version.`
    : 'No sign-offs had been given yet.';
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Guideword: approvals cleared. ', marks: [{ type: 'strong' }] },
              {
                type: 'text',
                text: `The change scope (summary or description) was edited after the safety review of ${day} UTC. ${cleared} Run the AI safety review again, then sign again. Jira blocks Start implementation and Done until then.`,
              },
            ],
          },
        ],
      },
    ],
  };
}

export const mocScopeChanged = async (event) => {
  try {
    if (!scopeFieldsChanged(event)) return;
    const key = event?.issue?.key;
    if (typeof key !== 'string') return;
    const started = Date.now();
    const res = await jiraAsApp(route`/rest/api/3/issue/${key}?fields=summary,description,labels&properties=${PROPERTY_KEY}`);
    if (!res.ok || !res.body?.fields) {
      console.warn(`Scope trigger: could not read ${key} (${describeError(res)})`);
      return;
    }
    const property = res.body.properties?.[PROPERTY_KEY] ?? null;
    const hash = scopeHash(res.body.fields.summary ?? '', adfToText(res.body.fields.description).trim());
    const decision = decideScopeChange(property, hash);
    if (!decision.stale) {
      console.log(`Scope trigger: ${key} skipped (${decision.reason})`);
      return;
    }
    const put = await jiraAsApp(route`/rest/api/3/issue/${key}/properties/${PROPERTY_KEY}`, {
      method: 'PUT',
      body: JSON.stringify(decision.next),
    });
    if (!put.ok) {
      console.warn(`Scope trigger: ${key} could not mark the review stale (${describeError(put)})`);
      return;
    }
    const comment = await jiraAsApp(route`/rest/api/3/issue/${key}/comment`, {
      method: 'POST',
      body: JSON.stringify({ body: auditComment({ reviewedAt: property?.review?.reviewedAt, clearedRoles: decision.clearedRoles }) }),
    });
    console.log(
      `Scope trigger: ${key} review marked stale, cleared=[${decision.clearedRoles.join(', ')}] comment=${comment.ok ? 'posted' : describeError(comment)} ms=${Date.now() - started}`
    );
  } catch (err) {
    console.error(`Scope trigger crashed: ${err?.message}`);
  }
};
