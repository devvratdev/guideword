import { describe, expect, it } from 'vitest';
import { buildOverdueComment, parseDay, planWatchdog, temporaryStatus } from '../../src/engine/watchdog.js';

const TODAY = '2026-12-06';
const moc3 = () => ({
  schemaVersion: 1,
  intake: { changeType: 'TEMPORARY', equipmentTags: ['FCV-207'], temporary: true, temporaryExpiry: '2026-12-01' },
  demo: { seedKey: 'MOC-3' },
});

describe('temporaryStatus', () => {
  it('MOC-3: expired 5 days ago → overdue', () => {
    expect(temporaryStatus(moc3(), TODAY)).toEqual({ temporary: true, expiry: '2026-12-01', overdue: true, daysOverdue: 5 });
  });
  it('expiry today is NOT overdue (expires at the end of the day)', () => {
    const p = moc3();
    p.intake.temporaryExpiry = TODAY;
    expect(temporaryStatus(p, TODAY).overdue).toBe(false);
  });
  it('permanent change is never overdue, even with an old date', () => {
    expect(temporaryStatus({ intake: { changeType: 'SETPOINT', temporary: false, temporaryExpiry: '2020-01-01' } }, TODAY).overdue).toBe(false);
  });
  it('changeType TEMPORARY counts as temporary without the flag', () => {
    expect(temporaryStatus({ intake: { changeType: 'TEMPORARY', temporaryExpiry: '2026-11-30' } }, TODAY).overdue).toBe(true);
  });
  it('falls back to top-level temporaryExpiry; ignores invalid dates', () => {
    expect(temporaryStatus({ intake: { temporary: true }, temporaryExpiry: '2026-12-05' }, TODAY).overdue).toBe(true);
    expect(temporaryStatus({ intake: { temporary: true, temporaryExpiry: '2026-02-30' } }, TODAY)).toMatchObject({ expiry: null, overdue: false });
    expect(temporaryStatus(null, TODAY).temporary).toBe(false);
  });
  it('parseDay rejects junk', () => {
    expect(parseDay('2026-13-01')).toBe(null);
    expect(parseDay('tomorrow')).toBe(null);
    expect(parseDay(20261201)).toBe(null);
    expect(parseDay('2026-12-01')).toBe('2026-12-01');
  });
});

describe('planWatchdog (idempotent, one comment per day)', () => {
  it('first run: overdue + notify + index backfill, other fields untouched', () => {
    const plan = planWatchdog(moc3(), TODAY);
    expect(plan).toMatchObject({ changed: true, notify: true });
    expect(plan.next).toMatchObject({ overdue: true, overdueSince: TODAY, lastNotified: TODAY, temporaryExpiry: '2026-12-01' });
    expect(plan.next.intake).toEqual(moc3().intake);
    expect(plan.next.demo).toEqual({ seedKey: 'MOC-3' });
  });
  it('second run on the same day: nothing to write, no comment', () => {
    const once = planWatchdog(moc3(), TODAY).next;
    expect(planWatchdog(once, TODAY)).toMatchObject({ changed: false, notify: false });
  });
  it('next day: one more comment, overdueSince kept', () => {
    const once = planWatchdog(moc3(), TODAY).next;
    const next = planWatchdog(once, '2026-12-07');
    expect(next).toMatchObject({ changed: true, notify: true });
    expect(next.next).toMatchObject({ overdueSince: TODAY, lastNotified: '2026-12-07' });
  });
  it('expiry extended → overdue cleared, no comment', () => {
    const once = planWatchdog(moc3(), TODAY).next;
    once.intake = { ...once.intake, temporaryExpiry: '2026-12-20' };
    const plan = planWatchdog(once, TODAY);
    expect(plan).toMatchObject({ changed: true, notify: false });
    expect(plan.next.overdue).toBe(false);
    expect(plan.next.overdueSince).toBeUndefined();
    expect(plan.next.temporaryExpiry).toBe('2026-12-20');
  });
  it('reviewed MOC keeps review, approvals and risk', () => {
    const p = { ...moc3(), review: { severity: 4 }, riskLevel: 'HIGH', requiredApprovals: ['EHS'], approvals: { EHS: { accountId: 'a' } } };
    const plan = planWatchdog(p, TODAY);
    expect(plan.next).toMatchObject({ review: { severity: 4 }, riskLevel: 'HIGH', approvals: { EHS: { accountId: 'a' } } });
  });
  it('permanent change: no write at all', () => {
    expect(planWatchdog({ intake: { changeType: 'SETPOINT', temporary: false, temporaryExpiry: null } }, TODAY).changed).toBe(false);
  });
  it('temporary but not yet expired: only the index backfill', () => {
    const p = { intake: { temporary: true, temporaryExpiry: '2026-12-20' } };
    const plan = planWatchdog(p, TODAY);
    expect(plan).toMatchObject({ changed: true, notify: false });
    expect(plan.next.temporaryExpiry).toBe('2026-12-20');
    expect(plan.next.overdue).toBeUndefined();
    expect(planWatchdog(plan.next, TODAY).changed).toBe(false);
  });
  it('no property / junk → nothing', () => {
    expect(planWatchdog(null, TODAY).changed).toBe(false);
    expect(planWatchdog('x', TODAY).changed).toBe(false);
  });
});

describe('buildOverdueComment', () => {
  it('is valid ADF with the expiry and day count', () => {
    const adf = buildOverdueComment({ expiry: '2026-12-01', daysOverdue: 5, today: TODAY });
    expect(adf).toMatchObject({ type: 'doc', version: 1 });
    const text = JSON.stringify(adf);
    expect(text).toContain('OVERDUE');
    expect(text).toContain('expired on 2026-12-01 (5 days ago');
    expect(JSON.stringify(buildOverdueComment({ expiry: '2026-12-05', daysOverdue: 1, today: TODAY }))).toContain('(1 day ago');
  });
});
