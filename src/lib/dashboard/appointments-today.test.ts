import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAppointmentsToday } from './queries';

/** Minimal chainable fake: records filters, returns canned rows per table. */
function fakeDb(tables: Record<string, unknown>) {
  const calls: Record<string, [string, unknown][]> = {};
  const db = {
    from(table: string) {
      calls[table] = [];
      const builder = {
        select: () => builder,
        order: () => builder,
        gte: (col: string, v: unknown) => (
          calls[table].push([`gte:${col}`, v]),
          builder
        ),
        lt: (col: string, v: unknown) => (
          calls[table].push([`lt:${col}`, v]),
          builder
        ),
        neq: (col: string, v: unknown) => (
          calls[table].push([`neq:${col}`, v]),
          builder
        ),
        maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
        then: (resolve: (r: unknown) => void) =>
          resolve({ data: tables[table] ?? [], error: null }),
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

describe('loadAppointmentsToday', () => {
  // 13:00 UTC = 10:00 in São Paulo, Jan 5 2027.
  const now = new Date('2027-01-05T13:00:00Z');

  it('counts today in the account time zone and finds the next one', async () => {
    const { db, calls } = fakeDb({
      calendar_settings: { timezone: 'America/Sao_Paulo' },
      appointments: [
        { starts_at: '2027-01-05T12:00:00Z', status: 'completed' }, // 09:00, done
        { starts_at: '2027-01-05T17:30:00Z', status: 'scheduled' }, // 14:30, next
        { starts_at: '2027-01-05T19:00:00Z', status: 'scheduled' }, // 16:00
      ],
    });
    const r = await loadAppointmentsToday(db, now);
    expect(r).toEqual({
      count: 3,
      nextStartsAt: '2027-01-05T17:30:00Z',
      timezone: 'America/Sao_Paulo',
    });
    // Local day Jan 5 in São Paulo = 03:00Z .. next 03:00Z; cancelled excluded.
    expect(calls.appointments).toEqual([
      ['gte:starts_at', '2027-01-05T03:00:00.000Z'],
      ['lt:starts_at', '2027-01-06T03:00:00.000Z'],
      ['neq:status', 'cancelled'],
    ]);
  });

  it('has no "next" when the rest of the day is done, and defaults the time zone', async () => {
    const { db } = fakeDb({
      calendar_settings: null,
      appointments: [
        { starts_at: '2027-01-05T12:00:00Z', status: 'scheduled' },
      ], // 09:00, already past
    });
    const r = await loadAppointmentsToday(db, now);
    expect(r).toEqual({
      count: 1,
      nextStartsAt: null,
      timezone: 'America/Sao_Paulo',
    });
  });
});
