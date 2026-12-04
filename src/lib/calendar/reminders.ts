/**
 * WhatsApp reminders for upcoming appointments. Run by the cron route
 * (GET /api/calendar/reminders) every few minutes.
 *
 * For every account with reminders on, each scheduled appointment that
 * starts within `reminder_hours_before` gets the chosen approved template
 * once: {{1}} customer name, {{2}} date, {{3}} time (account time zone,
 * formatted for the template's language). The row is claimed before
 * sending, so overlapping runs never send twice; a failed send is kept
 * in reminder_error (shown on the appointment) and not retried.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { engineSendTemplate } from '@/lib/automations/meta-send';

/** Appointments handled per account per run. */
const BATCH = 50;

export type SendTemplateFn = typeof engineSendTemplate;

export interface ReminderRunResult {
  sent: number;
  failed: number;
}

interface DueRow {
  id: string;
  starts_at: string;
  contact_id: string;
  contact: { name: string | null } | null;
}

/** "pt_BR" -> "pt-BR" (falls back to pt-BR). */
function localeOf(language: string | null): string {
  const tag = (language ?? 'pt_BR').replace('_', '-');
  try {
    new Intl.DateTimeFormat(tag);
    return tag;
  } catch {
    return 'pt-BR';
  }
}

export function reminderParams(
  startsAt: Date,
  timezone: string,
  language: string | null,
  contactName: string | null
): string[] {
  const locale = localeOf(language);
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(startsAt);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(startsAt);
  // Meta rejects empty template parameters.
  const fallback = locale.startsWith('pt') ? 'cliente' : 'there';
  return [contactName?.trim() || fallback, date, time];
}

async function conversationFor(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<{ conversationId: string; userId: string }> {
  const { data: account } = await db
    .from('accounts')
    .select('owner_user_id')
    .eq('id', accountId)
    .single();
  const userId = account?.owner_user_id as string;

  const { data: existing } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .maybeSingle();
  if (existing) return { conversationId: existing.id, userId };

  // Appointment booked by the team for someone who never wrote to us.
  const { data: created, error } = await db
    .from('conversations')
    .insert({ account_id: accountId, contact_id: contactId, user_id: userId })
    .select('id')
    .single();
  if (error || !created) {
    // Lost a race with another insert (one conversation per contact).
    const { data: again } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .single();
    if (!again)
      throw new Error(`could not open a conversation: ${error?.message}`);
    return { conversationId: again.id, userId };
  }
  return { conversationId: created.id, userId };
}

export async function runAppointmentReminders(
  db: SupabaseClient,
  now: Date = new Date(),
  send: SendTemplateFn = engineSendTemplate
): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { sent: 0, failed: 0 };

  const { data: accounts, error } = await db
    .from('calendar_settings')
    .select(
      'account_id, timezone, reminder_hours_before, reminder_template_name, reminder_template_language'
    )
    .eq('reminder_enabled', true)
    .not('reminder_template_name', 'is', null);
  if (error)
    throw new Error(`reminders: settings query failed: ${error.message}`);

  for (const acc of accounts ?? []) {
    const until = new Date(
      now.getTime() + acc.reminder_hours_before * 3600_000
    );
    const { data: due, error: dueErr } = await db
      .from('appointments')
      .select('id, starts_at, contact_id, contact:contacts(name)')
      .eq('account_id', acc.account_id)
      .eq('status', 'scheduled')
      .is('reminder_sent_at', null)
      .not('contact_id', 'is', null)
      .gt('starts_at', now.toISOString())
      .lte('starts_at', until.toISOString())
      .order('starts_at')
      .limit(BATCH);
    if (dueErr) {
      console.error('[reminders] due query failed:', dueErr.message);
      continue;
    }

    for (const row of (due ?? []) as unknown as DueRow[]) {
      // Claim it first: a concurrent run gets 0 rows and skips.
      const { data: claimed } = await db
        .from('appointments')
        .update({ reminder_sent_at: now.toISOString(), reminder_error: null })
        .eq('id', row.id)
        .is('reminder_sent_at', null)
        .select('id');
      if (!claimed || claimed.length === 0) continue;

      try {
        const { conversationId, userId } = await conversationFor(
          db,
          acc.account_id,
          row.contact_id
        );
        await send({
          accountId: acc.account_id,
          userId,
          conversationId,
          contactId: row.contact_id,
          templateName: acc.reminder_template_name,
          language: acc.reminder_template_language ?? undefined,
          params: reminderParams(
            new Date(row.starts_at),
            acc.timezone,
            acc.reminder_template_language,
            row.contact?.name ?? null
          ),
        });
        result.sent++;
      } catch (err) {
        result.failed++;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[reminders] appointment ${row.id} failed:`, message);
        await db
          .from('appointments')
          .update({ reminder_error: message.slice(0, 500) })
          .eq('id', row.id);
      }
    }
  }
  return result;
}
