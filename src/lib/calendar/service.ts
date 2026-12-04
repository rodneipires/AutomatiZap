/**
 * Server-side calendar operations shared by the AI tools (and usable by
 * API routes). Callers pass a Supabase client: the AI path uses the
 * service-role client, so every query here filters by account_id itself.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkSlot,
  normalizeWeeklyHours,
  suggestAlternatives,
  type BusyRange,
  type CalendarSettings,
  type Slot,
  type UnavailableReason,
} from './availability';
import { addDays, utcToZoned, zonedToUtc } from './time';

export interface CalendarConfig extends CalendarSettings {
  aiBookingEnabled: boolean;
  reminderEnabled: boolean;
  reminderHoursBefore: number;
  reminderTemplateName: string | null;
  reminderTemplateLanguage: string | null;
}

export const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
  timezone: 'America/Sao_Paulo',
  slotMinutes: 30,
  minNoticeMinutes: 60,
  maxDaysAhead: 60,
  weeklyHours: normalizeWeeklyHours({
    '1': [{ start: '09:00', end: '18:00' }],
    '2': [{ start: '09:00', end: '18:00' }],
    '3': [{ start: '09:00', end: '18:00' }],
    '4': [{ start: '09:00', end: '18:00' }],
    '5': [{ start: '09:00', end: '18:00' }],
  }),
  aiBookingEnabled: false,
  reminderEnabled: false,
  reminderHoursBefore: 24,
  reminderTemplateName: null,
  reminderTemplateLanguage: null,
};

interface SettingsRow {
  timezone: string;
  slot_minutes: number;
  min_notice_minutes: number;
  max_days_ahead: number;
  weekly_hours: unknown;
  ai_booking_enabled: boolean;
  reminder_enabled: boolean;
  reminder_hours_before: number;
  reminder_template_name: string | null;
  reminder_template_language: string | null;
}

export function configFromRow(row: SettingsRow | null): CalendarConfig {
  if (!row) return DEFAULT_CALENDAR_CONFIG;
  return {
    timezone: row.timezone,
    slotMinutes: row.slot_minutes,
    minNoticeMinutes: row.min_notice_minutes,
    maxDaysAhead: row.max_days_ahead,
    weeklyHours: normalizeWeeklyHours(row.weekly_hours),
    aiBookingEnabled: row.ai_booking_enabled,
    reminderEnabled: row.reminder_enabled,
    reminderHoursBefore: row.reminder_hours_before,
    reminderTemplateName: row.reminder_template_name,
    reminderTemplateLanguage: row.reminder_template_language,
  };
}

export async function loadCalendarConfig(
  db: SupabaseClient,
  accountId: string
): Promise<CalendarConfig> {
  const { data } = await db
    .from('calendar_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  return configFromRow((data as SettingsRow | null) ?? null);
}

/** Scheduled appointments overlapping [now, last bookable day]. */
export async function loadBusy(
  db: SupabaseClient,
  accountId: string,
  config: CalendarConfig,
  now: Date,
  excludeId?: string
): Promise<BusyRange[]> {
  const lastDay = addDays(
    utcToZoned(now, config.timezone).date,
    config.maxDaysAhead + 1
  );
  let q = db
    .from('appointments')
    .select('id, starts_at, ends_at')
    .eq('account_id', accountId)
    .eq('status', 'scheduled')
    .gt('ends_at', now.toISOString())
    .lt(
      'starts_at',
      zonedToUtc(lastDay, '00:00', config.timezone).toISOString()
    );
  if (excludeId) q = q.neq('id', excludeId);
  const { data, error } = await q;
  if (error) throw new Error(`loadBusy failed: ${error.message}`);
  return (data ?? []).map((r: { starts_at: string; ends_at: string }) => ({
    start: new Date(r.starts_at),
    end: new Date(r.ends_at),
  }));
}

export interface CustomerAppointment {
  id: string;
  date: string;
  time: string;
  weekday: number;
  starts_at: string;
}

/** Upcoming scheduled appointments of one contact. */
export async function loadContactAppointments(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  config: CalendarConfig,
  now: Date
): Promise<CustomerAppointment[]> {
  const { data, error } = await db
    .from('appointments')
    .select('id, starts_at')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'scheduled')
    .gt('starts_at', now.toISOString())
    .order('starts_at')
    .limit(10);
  if (error)
    throw new Error(`loadContactAppointments failed: ${error.message}`);
  return (data ?? []).map((r: { id: string; starts_at: string }) => ({
    id: r.id,
    starts_at: r.starts_at,
    ...utcToZoned(new Date(r.starts_at), config.timezone),
  }));
}

export type BookingOutcome =
  | { ok: true; appointmentId: string; slot: Slot }
  | {
      ok: false;
      reason: UnavailableReason | 'not_found';
      alternatives: Slot[];
    };

const EXCLUSION_VIOLATION = '23P01';

/** Check, then insert. The DB exclusion constraint settles races. */
export async function bookAppointment(
  db: SupabaseClient,
  args: {
    accountId: string;
    contactId: string | null;
    conversationId: string | null;
    title: string;
    notes: string | null;
    date: string;
    time: string;
    source: 'ai' | 'agent';
    config: CalendarConfig;
    now: Date;
  }
): Promise<BookingOutcome> {
  const { config, now } = args;
  const busy = await loadBusy(db, args.accountId, config, now);
  const check = checkSlot(args.date, args.time, config, busy, now);
  if (!check.available) {
    return {
      ok: false,
      reason: check.reason,
      alternatives: suggestAlternatives(
        args.date,
        args.time,
        config,
        busy,
        now
      ),
    };
  }
  const { data, error } = await db
    .from('appointments')
    .insert({
      account_id: args.accountId,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      title: args.title,
      notes: args.notes,
      starts_at: check.slot.start.toISOString(),
      ends_at: check.slot.end.toISOString(),
      source: args.source,
    })
    .select('id')
    .single();
  if (error?.code === EXCLUSION_VIOLATION) {
    // Someone took it between our check and the insert.
    const fresh = await loadBusy(db, args.accountId, config, now);
    return {
      ok: false,
      reason: 'busy',
      alternatives: suggestAlternatives(
        args.date,
        args.time,
        config,
        fresh,
        now
      ),
    };
  }
  if (error || !data)
    throw new Error(`bookAppointment failed: ${error?.message}`);
  return { ok: true, appointmentId: data.id, slot: check.slot };
}

/** Move one of the contact's own upcoming appointments. */
export async function rescheduleAppointment(
  db: SupabaseClient,
  args: {
    accountId: string;
    contactId: string;
    appointmentId: string;
    date: string;
    time: string;
    config: CalendarConfig;
    now: Date;
  }
): Promise<BookingOutcome> {
  const { config, now } = args;
  const own = await loadContactAppointments(
    db,
    args.accountId,
    args.contactId,
    config,
    now
  );
  if (!own.some((a) => a.id === args.appointmentId)) {
    return { ok: false, reason: 'not_found', alternatives: [] };
  }
  const busy = await loadBusy(
    db,
    args.accountId,
    config,
    now,
    args.appointmentId
  );
  const check = checkSlot(args.date, args.time, config, busy, now);
  if (!check.available) {
    return {
      ok: false,
      reason: check.reason,
      alternatives: suggestAlternatives(
        args.date,
        args.time,
        config,
        busy,
        now
      ),
    };
  }
  const { error } = await db
    .from('appointments')
    .update({
      starts_at: check.slot.start.toISOString(),
      ends_at: check.slot.end.toISOString(),
      // A new time deserves a new reminder.
      reminder_sent_at: null,
      reminder_error: null,
    })
    .eq('id', args.appointmentId)
    .eq('account_id', args.accountId);
  if (error?.code === EXCLUSION_VIOLATION) {
    const fresh = await loadBusy(
      db,
      args.accountId,
      config,
      now,
      args.appointmentId
    );
    return {
      ok: false,
      reason: 'busy',
      alternatives: suggestAlternatives(
        args.date,
        args.time,
        config,
        fresh,
        now
      ),
    };
  }
  if (error) throw new Error(`rescheduleAppointment failed: ${error.message}`);
  return { ok: true, appointmentId: args.appointmentId, slot: check.slot };
}

/** Cancel one of the contact's own upcoming appointments. */
export async function cancelAppointment(
  db: SupabaseClient,
  args: {
    accountId: string;
    contactId: string;
    appointmentId: string;
    config: CalendarConfig;
    now: Date;
  }
): Promise<boolean> {
  const own = await loadContactAppointments(
    db,
    args.accountId,
    args.contactId,
    args.config,
    args.now
  );
  if (!own.some((a) => a.id === args.appointmentId)) return false;
  const { error } = await db
    .from('appointments')
    .update({ status: 'cancelled', cancelled_at: args.now.toISOString() })
    .eq('id', args.appointmentId)
    .eq('account_id', args.accountId);
  if (error) throw new Error(`cancelAppointment failed: ${error.message}`);
  return true;
}
