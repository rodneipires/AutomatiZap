import { describe, it, expect } from 'vitest'
import { SCHEDULE_PRESETS, CUSTOM_SCHEDULE_ID } from './cron-presets'
import { isValidCronExpression } from './cron-schedule'

describe('SCHEDULE_PRESETS', () => {
  it('every preset is a valid cron expression', () => {
    for (const preset of SCHEDULE_PRESETS) {
      expect(isValidCronExpression(preset.cron)).toBe(true)
    }
  })
  it('every preset has a unique id, none of them "custom"', () => {
    const ids = SCHEDULE_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(CUSTOM_SCHEDULE_ID)
  })
  it('includes the daily-9am example used in the schedule hint', () => {
    const daily9am = SCHEDULE_PRESETS.find((p) => p.cron === '0 9 * * *')
    expect(daily9am).toBeDefined()
  })
})
