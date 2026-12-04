import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { runAppointmentReminders } from '@/lib/calendar/reminders';

/**
 * Send due appointment reminders over WhatsApp. Meant to be hit on a
 * schedule (every 5 minutes, like the other crons) with the shared
 * `x-cron-secret` header = AUTOMATION_CRON_SECRET.
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }
  // Constant-time compare (length pre-check required by timingSafeEqual).
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '');
  const wanted = Buffer.from(expected);
  if (supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runAppointmentReminders(supabaseAdmin());
    return NextResponse.json(result);
  } catch (err) {
    console.error('[calendar/reminders] run failed:', err);
    return NextResponse.json({ error: 'reminder run failed' }, { status: 500 });
  }
}
