/**
 * Pure helpers for the week view. Dates are local YYYY-MM-DD strings in
 * the ACCOUNT time zone (not the browser's), so everyone on the team sees
 * the same grid.
 */
import type { WeeklyHours } from './availability';
import { addDays, toMinutes, utcToZoned, weekdayOf } from './time';

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const wd = weekdayOf(date); // 0 = Sunday
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

/** The 7 dates of the week starting at `start` (Monday). */
export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Today's local date in the account time zone. */
export function todayIn(tz: string, now: Date = new Date()): string {
  return utcToZoned(now, tz).date;
}

/**
 * First and last hour shown in the grid: the week's opening hours,
 * widened to fit any appointment outside them, with a sane default.
 */
export function visibleHours(
  hours: WeeklyHours,
  appointmentMinutes: { start: number; end: number }[] = []
): { startHour: number; endHour: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const ranges of Object.values(hours)) {
    for (const r of ranges) {
      min = Math.min(min, toMinutes(r.start));
      max = Math.max(max, toMinutes(r.end));
    }
  }
  for (const a of appointmentMinutes) {
    min = Math.min(min, a.start);
    max = Math.max(max, a.end);
  }
  if (!Number.isFinite(min)) return { startHour: 8, endHour: 18 };
  return {
    startHour: Math.max(0, Math.floor(min / 60)),
    endHour: Math.min(
      24,
      Math.max(Math.ceil(max / 60), Math.floor(min / 60) + 1)
    ),
  };
}

/** Minutes since local midnight of an instant, in `tz`. */
export function minutesOfDay(instant: Date, tz: string): number {
  return toMinutes(utcToZoned(instant, tz).time);
}
