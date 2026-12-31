import { ValidationError } from './errors';
import { AUTOMATION_SCHEDULE_TYPES, type AutomationScheduleType } from './types';

interface ParsedField {
  values: Set<number>;
  wildcard: boolean;
}

interface CronSpec {
  minutes: ParsedField;
  hours: ParsedField;
  doms: ParsedField;
  months: ParsedField;
  dows: ParsedField;
}

function parseField(
  raw: string,
  min: number,
  max: number,
  name: string,
  mapDow = false,
): ParsedField {
  const text = raw.trim();
  if (!text) throw new ValidationError(`Cron ${name} field cannot be empty`);
  const values = new Set<number>();
  const parts = text.split(',');
  for (const part of parts) {
    if (!part) throw new ValidationError(`Invalid cron ${name} field: ${raw}`);
    const [rangePart, stepPart] = part.split('/');
    if (part.split('/').length > 2) throw new ValidationError(`Invalid cron ${name} field: ${raw}`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) throw new ValidationError(`Invalid cron ${name} step: ${raw}`);
      step = Number(stepPart);
      if (step < 1) throw new ValidationError(`Invalid cron ${name} step: ${raw}`);
    }
    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const bounds = rangePart.split('-');
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) {
        throw new ValidationError(`Invalid cron ${name} range: ${raw}`);
      }
      start = Number(bounds[0]);
      end = Number(bounds[1]);
    } else {
      if (!/^\d+$/.test(rangePart)) throw new ValidationError(`Invalid cron ${name} field: ${raw}`);
      start = Number(rangePart);
      end = stepPart !== undefined ? max : start;
    }
    if (start < min || end > max || start > end) {
      throw new ValidationError(`Cron ${name} field out of range: ${raw}`);
    }
    for (let value = start; value <= end; value += step) {
      values.add(mapDow && value === 7 ? 0 : value);
    }
  }
  if (values.size === 0) throw new ValidationError(`Invalid cron ${name} field: ${raw}`);
  return { values, wildcard: text === '*' || text === '*/1' };
}

function parseCron(expr: string): CronSpec {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new ValidationError('Cron expression must have 5 fields: minute hour day month weekday');
  }
  return {
    minutes: parseField(fields[0], 0, 59, 'minute'),
    hours: parseField(fields[1], 0, 23, 'hour'),
    doms: parseField(fields[2], 1, 31, 'day-of-month'),
    months: parseField(fields[3], 1, 12, 'month'),
    dows: parseField(fields[4], 0, 7, 'weekday', true),
  };
}

function matchesDay(spec: CronSpec, date: Date): boolean {
  if (!spec.months.values.has(date.getMonth() + 1)) return false;
  const domMatch = spec.doms.values.has(date.getDate());
  const dowMatch = spec.dows.values.has(date.getDay());
  if (spec.doms.wildcard && spec.dows.wildcard) return true;
  if (spec.doms.wildcard) return dowMatch;
  if (spec.dows.wildcard) return domMatch;
  return domMatch || dowMatch;
}

export function nextCronRun(expr: string, fromMs: number): number {
  const spec = parseCron(expr);
  const cursor = new Date(fromMs);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  for (let offset = 0; offset <= 366 * 4; offset++) {
    const day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + offset, 0, 0, 0, 0);
    if (!matchesDay(spec, day)) continue;
    for (let hour = 0; hour <= 23; hour++) {
      if (!spec.hours.values.has(hour)) continue;
      if (offset === 0 && hour < cursor.getHours()) continue;
      for (let minute = 0; minute <= 59; minute++) {
        if (!spec.minutes.values.has(minute)) continue;
        if (offset === 0 && hour === cursor.getHours() && minute < cursor.getMinutes()) continue;
        return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0).getTime();
      }
    }
  }
  throw new ValidationError('Cron expression has no upcoming run within 4 years');
}

function parseInterval(value: string): number {
  const text = value.trim().toLowerCase();
  let ms = 0;
  if (/^\d+$/.test(text)) {
    ms = Number(text);
  } else {
    const match = text.match(/^(\d+)\s*(s|m|h|d)$/);
    if (!match) throw new ValidationError('Interval must be milliseconds or a duration like 30m, 2h, 1d');
    const amount = Number(match[1]);
    const unit = match[2];
    ms = amount * (unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000);
  }
  if (!Number.isFinite(ms) || ms < 1000) {
    throw new ValidationError('Interval must be at least 1000 milliseconds');
  }
  return Math.floor(ms);
}

function parseOnce(value: string): number {
  const text = value.trim();
  if (!text) throw new ValidationError('Scheduled time cannot be empty');
  const numeric = Number(text);
  const ms = Number.isFinite(numeric) && /^\d+$/.test(text) ? numeric : Date.parse(text);
  if (!Number.isFinite(ms)) throw new ValidationError('Scheduled time must be an ISO date/time or a timestamp');
  return ms;
}

export function normalizeSchedule(
  type: string,
  value: string,
): { type: AutomationScheduleType; value: string } {
  if (!(AUTOMATION_SCHEDULE_TYPES as readonly string[]).includes(type)) {
    throw new ValidationError(`Unsupported schedule type: ${type || '(empty)'}`);
  }
  const scheduleType = type as AutomationScheduleType;
  if (scheduleType === 'cron') {
    const expr = value.trim().replace(/\s+/g, ' ');
    parseCron(expr);
    return { type: scheduleType, value: expr };
  }
  if (scheduleType === 'interval') {
    return { type: scheduleType, value: String(parseInterval(value)) };
  }
  const ms = parseOnce(value);
  return { type: scheduleType, value: new Date(ms).toISOString() };
}

export function initialNextRun(type: AutomationScheduleType, value: string, fromMs: number): number {
  if (type === 'once') {
    const ms = parseOnce(value);
    if (ms <= fromMs) throw new ValidationError('Scheduled time must be in the future');
    return ms;
  }
  if (type === 'interval') return fromMs + parseInterval(value);
  return nextCronRun(value, fromMs);
}

export function advanceNextRun(
  type: AutomationScheduleType,
  value: string,
  fromMs: number,
): number | null {
  if (type === 'once') return null;
  if (type === 'interval') return fromMs + parseInterval(value);
  return nextCronRun(value, fromMs);
}

export function scheduleSummary(type: AutomationScheduleType, value: string): string {
  if (type === 'once') return new Date(parseOnce(value)).toISOString();
  if (type === 'interval') {
    const ms = parseInterval(value);
    if (ms % 86_400_000 === 0) return `every ${ms / 86_400_000}d`;
    if (ms % 3_600_000 === 0) return `every ${ms / 3_600_000}h`;
    if (ms % 60_000 === 0) return `every ${ms / 60_000}m`;
    return `every ${ms}ms`;
  }
  return value;
}
