import { describe, it, expect } from 'vitest'
import { isValidCronExpression, isScheduleDue } from './cron-schedule'

describe('isValidCronExpression', () => {
  it('accepts a standard 5-field expression', () => {
    expect(isValidCronExpression('0 9 * * *')).toBe(true)
  })
  it('accepts ranges and steps', () => {
    expect(isValidCronExpression('0 9,18 * * 1-5')).toBe(true)
  })
  it('rejects garbage', () => {
    expect(isValidCronExpression('not a cron')).toBe(false)
  })
  it('rejects an empty string', () => {
    expect(isValidCronExpression('')).toBe(false)
  })
})

describe('isScheduleDue', () => {
  it('is due when an occurrence falls between lastFiredAt and now', () => {
    // Daily at 9am; last checked at 8am today, now is 10am today.
    // Using explicit UTC timezone to test behavior independent of system timezone.
    const lastFiredAt = new Date('2026-08-19T08:00:00Z')
    const now = new Date('2026-08-19T10:00:00Z')
    expect(isScheduleDue('0 9 * * *', lastFiredAt, now, 'UTC')).toBe(true)
  })
  it('is not due when no occurrence falls in the window', () => {
    // Daily at 9am; last checked at 9:05am today, now is 9:10am — the
    // 9am tick was already consumed by the previous check.
    // Using explicit UTC timezone to test behavior independent of system timezone.
    const lastFiredAt = new Date('2026-08-19T09:05:00Z')
    const now = new Date('2026-08-19T09:10:00Z')
    expect(isScheduleDue('0 9 * * *', lastFiredAt, now, 'UTC')).toBe(false)
  })
  it('fires only once even if multiple occurrences were missed', () => {
    // Hourly; window spans 3 missed hours — still just "due" (boolean),
    // never "due 3 times". The caller fires once and moves lastFiredAt
    // to now, not to each missed tick.
    // Using explicit UTC timezone to test behavior independent of system timezone.
    const lastFiredAt = new Date('2026-08-19T06:00:00Z')
    const now = new Date('2026-08-19T10:00:00Z')
    expect(isScheduleDue('0 * * * *', lastFiredAt, now, 'UTC')).toBe(true)
  })
  it('returns false for an invalid expression instead of throwing', () => {
    const lastFiredAt = new Date('2026-08-19T08:00:00Z')
    const now = new Date('2026-08-19T10:00:00Z')
    expect(() => isScheduleDue('garbage', lastFiredAt, now, 'UTC')).not.toThrow()
    expect(isScheduleDue('garbage', lastFiredAt, now, 'UTC')).toBe(false)
  })
  it('respects the timezone parameter when determining schedule occurrence', () => {
    // Window: 10:00 UTC to 13:00 UTC (2026-08-19)
    const lastFiredAt = new Date('2026-08-19T10:00:00Z')
    const now = new Date('2026-08-19T13:00:00Z')
    // Cron: 9am daily
    const schedule = '0 9 * * *'

    // In UTC: 9am UTC is 09:00Z, which is BEFORE our window → NOT due
    expect(isScheduleDue(schedule, lastFiredAt, now, 'UTC')).toBe(false)

    // In America/Sao_Paulo (UTC-3): 9am Sao Paulo = 12:00Z, which IS within
    // our window [10:00Z, 13:00Z] → due
    expect(isScheduleDue(schedule, lastFiredAt, now, 'America/Sao_Paulo')).toBe(true)

    // Default (America/Sao_Paulo) should match the explicit 'America/Sao_Paulo' call
    expect(isScheduleDue(schedule, lastFiredAt, now)).toBe(true)
  })
})
