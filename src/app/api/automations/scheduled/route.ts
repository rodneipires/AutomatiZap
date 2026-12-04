import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runScheduledSweep } from '@/lib/automations/scheduled-sweep'

/**
 * Drive time_based automations. Meant to be hit on a schedule (a
 * Coolify Scheduled Task or any external cron) at least every 5 minutes:
 * audiences larger than one batch (120 contacts) drain over several
 * ticks, not within a single one.
 */
export const maxDuration = 60

export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await runScheduledSweep(new Date())
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    console.error('[automations/scheduled] sweep failed:', err)
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
