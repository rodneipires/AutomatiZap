/** How a task's due date relates to today (in the viewer's local time). */
export type DueState = 'overdue' | 'today' | 'upcoming';

/** Local calendar date as YYYY-MM-DD (not UTC: a task due "today" must match the user's day). */
export function localISODate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** `due` is a YYYY-MM-DD date; string comparison is chronological for that format. */
export function dueState(
  due: string,
  today: string = localISODate()
): DueState {
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return 'upcoming';
}

/** Parse a YYYY-MM-DD date as a LOCAL date (new Date("2026-12-02") would be UTC midnight). */
export function parseLocalDate(due: string): Date {
  const [y, m, d] = due.split('-').map(Number);
  return new Date(y, m - 1, d);
}
