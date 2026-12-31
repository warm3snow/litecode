import { describe, expect, test } from 'bun:test';
import { advanceNextRun, initialNextRun, nextCronRun, normalizeSchedule } from '../src/automation-schedule';

describe('automation schedule', () => {
  test('normalizes cron, interval, and once schedules', () => {
    expect(normalizeSchedule('cron', ' 0   9 * * * ')).toEqual({ type: 'cron', value: '0 9 * * *' });
    expect(normalizeSchedule('interval', '30m')).toEqual({ type: 'interval', value: '1800000' });
    expect(normalizeSchedule('interval', '86400000')).toEqual({ type: 'interval', value: '86400000' });
    const once = normalizeSchedule('once', '2030-01-02T03:04:05.000Z');
    expect(once.type).toBe('once');
    expect(once.value).toBe('2030-01-02T03:04:05.000Z');
  });

  test('rejects invalid schedules', () => {
    expect(() => normalizeSchedule('nope', 'x')).toThrow(/Unsupported schedule type/);
    expect(() => normalizeSchedule('cron', '* * *')).toThrow(/5 fields/);
    expect(() => normalizeSchedule('cron', '61 * * * *')).toThrow(/out of range/);
    expect(() => normalizeSchedule('interval', '100')).toThrow(/at least 1000/);
    expect(() => normalizeSchedule('once', 'not a date')).toThrow(/ISO date/);
    expect(() => initialNextRun('once', '2000-01-01T00:00:00.000Z', Date.now())).toThrow(/future/);
  });

  test('computes the next cron occurrence in local time', () => {
    const from = new Date(2026, 0, 1, 8, 30, 0, 0).getTime();
    const next = nextCronRun('0 9 * * *', from);
    expect(new Date(next).getHours()).toBe(9);
    expect(new Date(next).getMinutes()).toBe(0);
    expect(next).toBe(new Date(2026, 0, 1, 9, 0, 0, 0).getTime());

    const afterNine = new Date(2026, 0, 1, 9, 0, 0, 0).getTime();
    expect(nextCronRun('0 9 * * *', afterNine)).toBe(new Date(2026, 0, 2, 9, 0, 0, 0).getTime());

    const everyFifteen = nextCronRun('*/15 * * * *', new Date(2026, 0, 1, 9, 7, 0, 0).getTime());
    expect(new Date(everyFifteen).getMinutes()).toBe(15);
    expect(new Date(everyFifteen).getHours()).toBe(9);
  });

  test('supports weekday and day-of-month restrictions', () => {
    const monday = new Date(2026, 0, 5, 10, 0, 0, 0).getTime();
    const nextWeekday = nextCronRun('0 9 * * 1', monday);
    expect(new Date(nextWeekday).getDay()).toBe(1);
    expect(new Date(nextWeekday).getDate()).toBe(12);
    const nextMonthStart = nextCronRun('0 0 1 * *', monday);
    expect(new Date(nextMonthStart).getDate()).toBe(1);
    expect(new Date(nextMonthStart).getMonth()).toBe(1);
  });

  test('advances schedules after a run', () => {
    const now = new Date(2026, 0, 1, 9, 0, 0, 0).getTime();
    expect(advanceNextRun('once', '2026-01-01T10:00:00.000Z', now)).toBeNull();
    expect(advanceNextRun('interval', '60000', now)).toBe(now + 60_000);
    expect(advanceNextRun('cron', '0 9 * * *', now)).toBe(new Date(2026, 0, 2, 9, 0, 0, 0).getTime());
  });
});
