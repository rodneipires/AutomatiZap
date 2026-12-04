import CronExpressionParser from 'cron-parser'

export function isValidCronExpression(schedule: string): boolean {
  if (!schedule || !schedule.trim()) return false
  try {
    CronExpressionParser.parse(schedule)
    return true
  } catch {
    return false
  }
}

/**
 * Whether a scheduled occurrence falls strictly after `lastFiredAt` and
 * at-or-before `now`. Fires at most once regardless of how many
 * occurrences were missed in that window — the caller stamps
 * `lastFiredAt = now` after firing, it never replays each missed tick.
 */
export function isScheduleDue(
  schedule: string,
  lastFiredAt: Date,
  now: Date,
  timezone: string = 'America/Sao_Paulo',
): boolean {
  try {
    const interval = CronExpressionParser.parse(schedule, {
      currentDate: lastFiredAt,
      endDate: now,
      // Default to America/Sao_Paulo (Brazil) because AutomatiZap is a Brazil-focused CRM.
      // This ensures cron times like "9h" match user expectations in their local timezone,
      // not UTC. Callers can override this if needed (e.g., for testing or multi-timezone support).
      tz: timezone,
    })
    const next = interval.next().toDate()
    return next.getTime() <= now.getTime()
  } catch {
    return false
  }
}
