import { getDemoState } from '../lib/settings';
import { confluencePages } from '../demo/plantAlpha.js';

/**
 * Search-index safety net.
 *
 * Confluence search (CQL) can take several minutes to index pages that were just created. On a
 * fresh site a judge loads the demo plant and runs the first review right away, so CQL finds none
 * of the new pages: no citations, and no relief-basis rule floor. Guideword knows the IDs of the
 * pages it created itself (KVS demo state), so the context engine and the panel read those pages
 * directly and match tags locally. Only pages in the configured knowledge space are returned.
 */

const MAX_KNOWN = 20;
const LABELS_BY_KEY = Object.freeze(Object.fromEntries(confluencePages.map((p) => [p.key, p.labels])));

/** Pure: [{ key, id, labels }] for the demo pages recorded in `state` for `spaceKey`. */
export function knownPagesFromState(state, spaceKey) {
  if (!spaceKey || !state || state.spaceKey !== spaceKey) return [];
  return Object.entries(state.pages ?? {})
    .map(([key, id]) => ({ key, id: String(id ?? ''), labels: LABELS_BY_KEY[key] ?? [] }))
    .filter((p) => /^\d{1,20}$/.test(p.id))
    .slice(0, MAX_KNOWN);
}

/** Demo pages Guideword created in `spaceKey` (never throws; [] when none). */
export async function knownPages(spaceKey) {
  try {
    return knownPagesFromState(await getDemoState(), spaceKey);
  } catch {
    return [];
  }
}
