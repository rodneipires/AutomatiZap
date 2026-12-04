/**
 * Calendar tools for the AI agent: check availability, list free slots,
 * book, and list / reschedule / cancel the CURRENT customer's own
 * appointments. Every answer about availability comes from the database
 * through these tools; the model is told never to guess.
 *
 * `dryRun` (Playground) reads the real calendar but never writes:
 * bookings, moves and cancellations are simulated.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkSlot,
  slotsForDay,
  suggestAlternatives,
  type Slot,
  type UnavailableReason,
} from '@/lib/calendar/availability';
import {
  bookAppointment,
  cancelAppointment,
  loadBusy,
  loadContactAppointments,
  rescheduleAppointment,
  type CalendarConfig,
} from '@/lib/calendar/service';
import { utcToZoned } from '@/lib/calendar/time';
import { stringArg, type AiTool } from './tools';

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export interface CalendarToolContext {
  db: SupabaseClient;
  accountId: string;
  /** null in the Playground (no real customer). */
  contactId: string | null;
  conversationId: string | null;
  /** Used as the appointment title (contact name or phone). */
  contactLabel: string;
  config: CalendarConfig;
  /** Injected for tests; defaults to the real clock. */
  now?: () => Date;
  dryRun?: boolean;
}

function slotView(s: Slot) {
  return { date: s.date, time: s.time, weekday: WEEKDAY_NAMES[s.weekday] };
}

function reasonText(
  reason: UnavailableReason | 'not_found',
  c: CalendarConfig
): string {
  switch (reason) {
    case 'busy':
      return 'That time is already taken.';
    case 'closed':
      return 'The business is closed at that time (outside opening hours).';
    case 'past':
      return 'That time has already passed.';
    case 'too_soon':
      return `Appointments need at least ${c.minNoticeMinutes} minutes of notice.`;
    case 'too_far':
      return `Appointments can be booked at most ${c.maxDaysAhead} days ahead.`;
    case 'invalid':
      return 'Invalid date or time. Use date YYYY-MM-DD and time HH:MM (24h).';
    case 'not_found':
      return "No upcoming appointment of this customer has that id. List the customer's appointments first.";
  }
}

const DATE_TIME_PARAMS = {
  date: { type: 'string' as const, description: 'Local date, YYYY-MM-DD.' },
  time: {
    type: 'string' as const,
    description: 'Local start time, HH:MM (24h).',
  },
};

export function buildCalendarTools(ctx: CalendarToolContext): AiTool[] {
  const now = () => (ctx.now ? ctx.now() : new Date());
  const { config } = ctx;

  const unavailable = (
    reason: UnavailableReason | 'not_found',
    alternatives: Slot[]
  ) => ({
    available: false,
    reason: reasonText(reason, config),
    alternatives: alternatives.map(slotView),
  });

  const tools: AiTool[] = [
    {
      name: 'check_availability',
      description:
        'Check whether an appointment can start at a given local date and time. ' +
        'If not, returns up to 3 alternative slots closest to the requested time.',
      parameters: {
        type: 'object',
        properties: DATE_TIME_PARAMS,
        required: ['date', 'time'],
      },
      async execute(args) {
        const n = now();
        const date = stringArg(args, 'date');
        const time = stringArg(args, 'time');
        const busy = await loadBusy(ctx.db, ctx.accountId, config, n);
        const check = checkSlot(date, time, config, busy, n);
        if (check.available)
          return { available: true, slot: slotView(check.slot) };
        // "Busy" because of THIS customer's own appointment: say so, so the
        // model doesn't treat their own booking as someone else's.
        if (check.reason === 'busy' && check.slot && ctx.contactId) {
          const own = await loadContactAppointments(
            ctx.db,
            ctx.accountId,
            ctx.contactId,
            config,
            n
          );
          const mine = own.find((a) => {
            const start = new Date(a.starts_at).getTime();
            const end = start + config.slotMinutes * 60000;
            return (
              start < check.slot!.end.getTime() &&
              check.slot!.start.getTime() < end
            );
          });
          if (mine) {
            return {
              available: false,
              reason: 'The customer already has an appointment at that time.',
              customer_appointment: {
                appointment_id: mine.id,
                date: mine.date,
                time: mine.time,
                weekday: WEEKDAY_NAMES[mine.weekday],
              },
            };
          }
        }
        return unavailable(
          check.reason,
          suggestAlternatives(date, time, config, busy, n)
        );
      },
    },
    {
      name: 'list_available_slots',
      description:
        'List the free appointment slots of one local date (e.g. when the customer asks "what times do you have tomorrow?").',
      parameters: {
        type: 'object',
        properties: { date: DATE_TIME_PARAMS.date },
        required: ['date'],
      },
      async execute(args) {
        const n = now();
        const date = stringArg(args, 'date');
        const busy = await loadBusy(ctx.db, ctx.accountId, config, n);
        const slots = slotsForDay(date, config, busy, n);
        if (slots.length > 0)
          return { date, slots: slots.slice(0, 16).map(slotView) };
        return {
          date,
          slots: [],
          note: 'No free slots that day.',
          nearest: suggestAlternatives(date, '12:00', config, busy, n).map(
            slotView
          ),
        };
      },
    },
    {
      name: 'book_appointment',
      description:
        'Book an appointment for the current customer at a local date and time. ' +
        'Only call this after the customer clearly agreed to that exact date and time.',
      parameters: {
        type: 'object',
        properties: {
          ...DATE_TIME_PARAMS,
          notes: {
            type: 'string',
            description: 'Optional short note (reason for the appointment).',
          },
        },
        required: ['date', 'time'],
      },
      async execute(args) {
        const n = now();
        const date = stringArg(args, 'date');
        const time = stringArg(args, 'time');
        if (ctx.dryRun) {
          const busy = await loadBusy(ctx.db, ctx.accountId, config, n);
          const check = checkSlot(date, time, config, busy, n);
          if (!check.available)
            return {
              booked: false,
              ...unavailable(
                check.reason,
                suggestAlternatives(date, time, config, busy, n)
              ),
            };
          return { booked: true, simulated: true, slot: slotView(check.slot) };
        }
        const r = await bookAppointment(ctx.db, {
          accountId: ctx.accountId,
          contactId: ctx.contactId,
          conversationId: ctx.conversationId,
          title: ctx.contactLabel,
          notes: stringArg(args, 'notes') || null,
          date,
          time,
          source: 'ai',
          config,
          now: n,
        });
        if (r.ok)
          return {
            booked: true,
            appointment_id: r.appointmentId,
            slot: slotView(r.slot),
          };
        return { booked: false, ...unavailable(r.reason, r.alternatives) };
      },
    },
    {
      name: 'list_customer_appointments',
      description:
        "List the current customer's upcoming appointments (with their ids).",
      parameters: { type: 'object', properties: {} },
      async execute() {
        if (!ctx.contactId) return { appointments: [] };
        const list = await loadContactAppointments(
          ctx.db,
          ctx.accountId,
          ctx.contactId,
          config,
          now()
        );
        return {
          appointments: list.map((a) => ({
            appointment_id: a.id,
            date: a.date,
            time: a.time,
            weekday: WEEKDAY_NAMES[a.weekday],
          })),
        };
      },
    },
    {
      name: 'reschedule_appointment',
      description:
        "Move one of the current customer's upcoming appointments to a new local date and time. " +
        'Only after the customer confirmed the new time.',
      parameters: {
        type: 'object',
        properties: {
          appointment_id: {
            type: 'string',
            description: 'Id from list_customer_appointments.',
          },
          ...DATE_TIME_PARAMS,
        },
        required: ['appointment_id', 'date', 'time'],
      },
      async execute(args) {
        const n = now();
        const date = stringArg(args, 'date');
        const time = stringArg(args, 'time');
        if (!ctx.contactId)
          return {
            rescheduled: false,
            reason: reasonText('not_found', config),
          };
        if (ctx.dryRun) {
          const busy = await loadBusy(ctx.db, ctx.accountId, config, n);
          const check = checkSlot(date, time, config, busy, n);
          if (!check.available)
            return {
              rescheduled: false,
              ...unavailable(
                check.reason,
                suggestAlternatives(date, time, config, busy, n)
              ),
            };
          return {
            rescheduled: true,
            simulated: true,
            slot: slotView(check.slot),
          };
        }
        const r = await rescheduleAppointment(ctx.db, {
          accountId: ctx.accountId,
          contactId: ctx.contactId,
          appointmentId: stringArg(args, 'appointment_id'),
          date,
          time,
          config,
          now: n,
        });
        if (r.ok) return { rescheduled: true, slot: slotView(r.slot) };
        return { rescheduled: false, ...unavailable(r.reason, r.alternatives) };
      },
    },
    {
      name: 'cancel_appointment',
      description:
        "Cancel one of the current customer's upcoming appointments. Only after the customer confirmed the cancellation.",
      parameters: {
        type: 'object',
        properties: {
          appointment_id: {
            type: 'string',
            description: 'Id from list_customer_appointments.',
          },
        },
        required: ['appointment_id'],
      },
      async execute(args) {
        if (!ctx.contactId)
          return { cancelled: false, reason: reasonText('not_found', config) };
        if (ctx.dryRun) return { cancelled: true, simulated: true };
        const ok = await cancelAppointment(ctx.db, {
          accountId: ctx.accountId,
          contactId: ctx.contactId,
          appointmentId: stringArg(args, 'appointment_id'),
          config,
          now: now(),
        });
        return ok
          ? { cancelled: true }
          : { cancelled: false, reason: reasonText('not_found', config) };
      },
    },
  ];
  return tools;
}

/** Calendar rules + "what is today" for the system prompt. */
export function buildCalendarInstructions(
  config: CalendarConfig,
  now: Date
): string {
  const local = utcToZoned(now, config.timezone);
  const hours = [1, 2, 3, 4, 5, 6, 0]
    .map((d) => {
      const ranges = config.weeklyHours[String(d)] ?? [];
      return `${WEEKDAY_NAMES[d]}: ${ranges.length ? ranges.map((r) => `${r.start}-${r.end}`).join(', ') : 'closed'}`;
    })
    .join('; ');
  return [
    "Appointments: you can manage this business's calendar with the calendar tools.",
    `Now it is ${WEEKDAY_NAMES[local.weekday]}, ${local.date} ${local.time} (time zone ${config.timezone}). ` +
      `Appointments last ${config.slotMinutes} minutes. Opening hours: ${hours}.`,
    'Rules:',
    '- Always use the tools for availability, bookings, reschedules and cancellations. Never assume or invent a free time.',
    '- Turn relative dates ("tomorrow", "next Friday", "amanhã") into YYYY-MM-DD using the current date above; times as HH:MM (24h).',
    '- If the customer did not say a time, ask, or use list_available_slots to offer options.',
    '- If the requested time is not available, offer the alternatives the tool returned (up to 3, with weekday, date and time) and ask which one they prefer. Then wait for their answer.',
    '- Book, reschedule or cancel only after the customer clearly confirmed. Then confirm back with weekday, date and time.',
    '- Never book or move an appointment to a time the customer did not explicitly choose. If their chosen time turns out to be unavailable, do not pick another one yourself: offer the alternatives and ask.',
    '- A question like "is 3pm free?" is not a confirmation: answer whether it is free and ask if they want it.',
    '- If a tool says the customer already has an appointment at that time, the change is already done: just confirm it, do not change anything else.',
    "- For reschedules and cancellations, first call list_customer_appointments; you can only change this customer's own appointments.",
    '- Cancelling always takes two steps, even when the customer says "I want to cancel": first ask "Confirm cancelling your appointment on <weekday, date, time>?", and only call cancel_appointment after they say yes to that question.',
    '- Write dates the way the customer would (e.g. "terça, 05/01 às 10h" in Portuguese).',
  ].join('\n');
}
