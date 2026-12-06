/**
 * Temporary-change watchdog (pure). Used by the daily scheduled trigger and by the admin
 * "Run now" button on the setup page.
 *
 * A temporary MOC is OVERDUE when its expiry day (YYYY-MM-DD, UTC) is before today.
 * planWatchdog() decides what to write to the 'guideword' property:
 *   - overdue: true / false (only Guideword writes it; the panel and register show it)
 *   - overdueSince: first day the watchdog saw it overdue
 *   - lastNotified: the day of the last overdue comment → at most ONE comment per day
 *   - temporaryExpiry: copied to the top level when only intake.temporaryExpiry exists, so the
 *     JQL alias guidewordTempExpiry (jira:entityProperty, path temporaryExpiry) can find it.
 * Every other field is left untouched.
 *
 * CLOSED MOCs (Jira status category 'done') are never overdue: the change is finished, so no
 * reminder is posted and an earlier overdue flag is cleared. Reopening the MOC makes it count again.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86400000;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

export const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** Valid calendar day string or null. */
export function parseDay(s) {
  if (typeof s !== 'string' || !DAY.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || isoDay(new Date(t)) !== s) return null;
  return s;
}

/** True for Jira's 'done' status category (Done, Closed, Cancelled … in any workflow). */
export const isClosedCategory = (categoryKey) => categoryKey === 'done';

export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY);

/**
 * { temporary, expiry, closed, overdue, daysOverdue } for a property value.
 * closed: the MOC's Jira status category is 'done' → never overdue.
 */
export function temporaryStatus(property, today = isoDay(), { closed = false } = {}) {
  const p = obj(property) ?? {};
  const intake = obj(p.intake) ?? {};
  const temporary = intake.temporary === true || intake.changeType === 'TEMPORARY';
  const expiry = parseDay(intake.temporaryExpiry) ?? parseDay(p.temporaryExpiry);
  const isClosed = closed === true;
  const overdue = temporary && !isClosed && expiry != null && expiry < today;
  return { temporary, expiry, closed: isClosed, overdue, daysOverdue: overdue ? daysBetween(expiry, today) : 0 };
}

/**
 * planWatchdog(property, today, { closed }) → { changed, next, notify, status }
 *   changed — the property must be written
 *   next    — the new property value (same object shape, only watchdog fields touched)
 *   notify  — post the overdue comment today (lastNotified was not today)
 *   closed  — the MOC is in Jira status category 'done': no reminder, overdue flag cleared
 */
export function planWatchdog(property, today = isoDay(), { closed = false } = {}) {
  const prev = obj(property);
  if (!prev) return { changed: false, next: null, notify: false, status: temporaryStatus(null, today, { closed }) };
  const status = temporaryStatus(prev, today, { closed });
  const next = { ...prev };

  // Index backfill: top-level temporaryExpiry mirrors the intake (JQL guidewordTempExpiry).
  if (status.temporary && status.expiry && prev.temporaryExpiry !== status.expiry) next.temporaryExpiry = status.expiry;

  let notify = false;
  if (status.overdue) {
    next.overdue = true;
    next.overdueSince = parseDay(prev.overdueSince) ?? today;
    if (prev.lastNotified !== today) {
      notify = true;
      next.lastNotified = today;
    }
  } else if (prev.overdue === true || prev.overdueSince != null) {
    // MOC closed, expiry extended, temporary flag cleared or bad data → no longer overdue.
    next.overdue = false;
    delete next.overdueSince;
  }

  const keys = ['temporaryExpiry', 'overdue', 'overdueSince', 'lastNotified'];
  const changed = keys.some((k) => prev[k] !== next[k]);
  return { changed, next, notify, status };
}

/** ADF comment for an overdue temporary change (plain text only — nothing from users or AI). */
export function buildOverdueComment({ expiry, daysOverdue, today }) {
  const days = daysOverdue === 1 ? '1 day' : `${daysOverdue} days`;
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Guideword watchdog: temporary change OVERDUE', marks: [{ type: 'strong' }] },
        ],
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `This temporary change expired on ${expiry} (${days} ago, checked ${today}). Restore the original design and close the MOC, or raise a new MOC to make the change permanent. A temporary change must not stay in service past its approved expiry.`,
          },
        ],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Guideword posts at most one reminder per day while the change is overdue.' }],
      },
    ],
  };
}
