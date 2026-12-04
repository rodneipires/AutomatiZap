/**
 * Availability engine for the account calendar. Pure functions: callers
 * pass the settings, the busy ranges (scheduled appointments) and "now".
 *
 * Used by the AI scheduling tools and by the calendar UI, so the bot and
 * a human see the exact same rules.
 */
import {
  addDays,
  fromMinutes,
  isValidDate,
  isValidTime,
  toMinutes,
  utcToZoned,
  weekdayOf,
  zonedToUtc,
} from './time';

export interface HoursRange {
  /** HH:MM */
  start: string;
  /** HH:MM */
  end: string;
}

/** Weekday ("0" = Sunday ... "6" = Saturday) -> opening ranges. */
export type WeeklyHours = Record<string, HoursRange[]>;

export interface CalendarSettings {
  timezone: string;
  slotMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  weeklyHours: WeeklyHours;
}

export interface BusyRange {
  start: Date;
  end: Date;
}

export interface Slot {
  start: Date;
  end: Date;
  /** Local YYYY-MM-DD in the account time zone. */
  date: string;
  /** Local HH:MM in the account time zone. */
  time: string;
  weekday: number;
}

export type UnavailableReason =
  'invalid' | 'past' | 'too_soon' | 'too_far' | 'closed' | 'busy';

export type SlotCheck =
  | { available: true; slot: Slot }
  | { available: false; reason: UnavailableReason; slot?: Slot };

/** Keep only well-formed ranges (start < end), sorted. Tolerates bad JSON from the DB. */
export function normalizeWeeklyHours(raw: unknown): WeeklyHours {
  const out: WeeklyHours = {};
  for (let d = 0; d < 7; d++) out[String(d)] = [];
  if (!raw || typeof raw !== 'object') return out;
  for (let d = 0; d < 7; d++) {
    const ranges = (raw as Record<string, unknown>)[String(d)];
    if (!Array.isArray(ranges)) continue;
    out[String(d)] = ranges
      .filter(
        (r): r is HoursRange =>
          !!r &&
          typeof r === 'object' &&
          isValidTime((r as HoursRange).start) &&
          isValidTime((r as HoursRange).end) &&
          toMinutes((r as HoursRange).start) < toMinutes((r as HoursRange).end)
      )
      .map((r) => ({ start: r.start, end: r.end }))
      .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  }
  return out;
}

function makeSlot(date: string, time: string, s: CalendarSettings): Slot {
  const start = zonedToUtc(date, time, s.timezone);
  return {
    start,
    end: new Date(start.getTime() + s.slotMinutes * 60000),
    date,
    time,
    weekday: weekdayOf(date),
  };
}

function overlapsBusy(slot: Slot, busy: BusyRange[]): boolean {
  return busy.some((b) => b.start < slot.end && slot.start < b.end);
}

function insideOpeningHours(slot: Slot, s: CalendarSettings): boolean {
  const from = toMinutes(slot.time);
  const to = from + s.slotMinutes;
  return (s.weeklyHours[String(slot.weekday)] ?? []).some(
    (r) => from >= toMinutes(r.start) && to <= toMinutes(r.end)
  );
}

/** Last local date that can still be booked. */
function lastBookableDate(s: CalendarSettings, now: Date): string {
  return addDays(utcToZoned(now, s.timezone).date, s.maxDaysAhead);
}

/** Why a slot can't be booked, ignoring opening hours and busy ranges. */
function timingProblem(
  slot: Slot,
  s: CalendarSettings,
  now: Date
): UnavailableReason | null {
  if (slot.start.getTime() <= now.getTime()) return 'past';
  if (slot.start.getTime() < now.getTime() + s.minNoticeMinutes * 60000)
    return 'too_soon';
  if (slot.date > lastBookableDate(s, now)) return 'too_far';
  return null;
}

/** Can an appointment start at `date` `time` (local to the account)? */
export function checkSlot(
  date: string,
  time: string,
  s: CalendarSettings,
  busy: BusyRange[],
  now: Date
): SlotCheck {
  if (!isValidDate(date) || !isValidTime(time))
    return { available: false, reason: 'invalid' };
  const slot = makeSlot(date, time, s);
  const timing = timingProblem(slot, s, now);
  if (timing) return { available: false, reason: timing, slot };
  if (!insideOpeningHours(slot, s))
    return { available: false, reason: 'closed', slot };
  if (overlapsBusy(slot, busy))
    return { available: false, reason: 'busy', slot };
  return { available: true, slot };
}

/** Bookable slots of one local day, on the slot grid of each opening range. */
export function slotsForDay(
  date: string,
  s: CalendarSettings,
  busy: BusyRange[],
  now: Date
): Slot[] {
  if (!isValidDate(date)) return [];
  const out: Slot[] = [];
  for (const r of s.weeklyHours[String(weekdayOf(date))] ?? []) {
    for (
      let t = toMinutes(r.start);
      t + s.slotMinutes <= toMinutes(r.end);
      t += s.slotMinutes
    ) {
      const slot = makeSlot(date, fromMinutes(t), s);
      if (!timingProblem(slot, s, now) && !overlapsBusy(slot, busy))
        out.push(slot);
    }
  }
  return out;
}

/**
 * The `count` bookable slots closest in time to the requested moment,
 * before or after it (ties: the earlier one). The requested start itself
 * is never offered back.
 */
export function suggestAlternatives(
  date: string,
  time: string,
  s: CalendarSettings,
  busy: BusyRange[],
  now: Date,
  count = 3
): Slot[] {
  const today = utcToZoned(now, s.timezone).date;
  const target =
    isValidDate(date) && isValidTime(time)
      ? zonedToUtc(date, time, s.timezone).getTime()
      : now.getTime();
  const last = lastBookableDate(s, now);

  const candidates: Slot[] = [];
  for (let d = today; d <= last; d = addDays(d, 1)) {
    candidates.push(...slotsForDay(d, s, busy, now));
  }
  return candidates
    .filter((c) => c.start.getTime() !== target)
    .sort(
      (a, b) =>
        Math.abs(a.start.getTime() - target) -
          Math.abs(b.start.getTime() - target) ||
        a.start.getTime() - b.start.getTime()
    )
    .slice(0, count)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}
