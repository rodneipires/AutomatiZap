import { describe, expect, it } from 'vitest';
import {
  checkSlot,
  normalizeWeeklyHours,
  slotsForDay,
  suggestAlternatives,
  type BusyRange,
  type CalendarSettings,
} from './availability';
import { addDays, utcToZoned, weekdayOf, zonedToUtc } from './time';

const SP = 'America/Sao_Paulo';
const weekdays = { start: '09:00', end: '18:00' };

const settings = (over: Partial<CalendarSettings> = {}): CalendarSettings => ({
  timezone: SP,
  slotMinutes: 30,
  minNoticeMinutes: 60,
  maxDaysAhead: 60,
  weeklyHours: normalizeWeeklyHours({
    '1': [weekdays],
    '2': [weekdays],
    '3': [weekdays],
    '4': [weekdays],
    '5': [
      { start: '09:00', end: '12:00' },
      { start: '13:00', end: '18:00' },
    ],
  }),
  ...over,
});

// Monday 2027-01-04, 08:00 in São Paulo.
const NOW = zonedToUtc('2027-01-04', '08:00', SP);
const busyAt = (date: string, time: string, minutes = 30): BusyRange => {
  const start = zonedToUtc(date, time, SP);
  return { start, end: new Date(start.getTime() + minutes * 60000) };
};

describe('time helpers', () => {
  it('converts São Paulo wall time to UTC (UTC-3) and back', () => {
    const utc = zonedToUtc('2027-01-04', '10:00', SP);
    expect(utc.toISOString()).toBe('2027-01-04T13:00:00.000Z');
    expect(utcToZoned(utc, SP)).toEqual({
      date: '2027-01-04',
      time: '10:00',
      weekday: 1,
    });
  });

  it('handles daylight saving time (New York, before and after the March switch)', () => {
    expect(
      zonedToUtc('2027-03-12', '10:00', 'America/New_York').toISOString()
    ).toBe('2027-03-12T15:00:00.000Z');
    expect(
      zonedToUtc('2027-03-15', '10:00', 'America/New_York').toISOString()
    ).toBe('2027-03-15T14:00:00.000Z');
  });

  it('does calendar arithmetic', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(weekdayOf('2027-01-04')).toBe(1);
  });
});

describe('checkSlot', () => {
  const s = settings();

  it('accepts a free slot inside opening hours', () => {
    const r = checkSlot('2027-01-05', '10:00', s, [], NOW);
    expect(r.available).toBe(true);
    if (r.available)
      expect(r.slot.start.toISOString()).toBe('2027-01-05T13:00:00.000Z');
  });

  it('refuses busy, closed, past, too-soon, too-far and malformed requests', () => {
    expect(
      checkSlot('2027-01-05', '10:00', s, [busyAt('2027-01-05', '10:00')], NOW)
    ).toMatchObject({ available: false, reason: 'busy' });
    // Partial overlap with a 10:15 appointment.
    expect(
      checkSlot('2027-01-05', '10:00', s, [busyAt('2027-01-05', '10:15')], NOW)
    ).toMatchObject({ reason: 'busy' });
    expect(checkSlot('2027-01-09', '10:00', s, [], NOW)).toMatchObject({
      reason: 'closed',
    }); // Saturday
    expect(checkSlot('2027-01-05', '17:45', s, [], NOW)).toMatchObject({
      reason: 'closed',
    }); // would end 18:15
    expect(checkSlot('2027-01-08', '12:00', s, [], NOW)).toMatchObject({
      reason: 'closed',
    }); // Friday lunch break
    expect(checkSlot('2027-01-04', '07:00', s, [], NOW)).toMatchObject({
      reason: 'past',
    });
    expect(checkSlot('2027-01-04', '08:30', s, [], NOW)).toMatchObject({
      reason: 'too_soon',
    });
    expect(checkSlot('2027-06-01', '10:00', s, [], NOW)).toMatchObject({
      reason: 'too_far',
    });
    expect(checkSlot('2027-02-30', '10:00', s, [], NOW)).toMatchObject({
      reason: 'invalid',
    });
    expect(checkSlot('2027-01-05', '25:00', s, [], NOW)).toMatchObject({
      reason: 'invalid',
    });
  });

  it('allows a slot that starts right when another one ends', () => {
    expect(
      checkSlot('2027-01-05', '10:30', s, [busyAt('2027-01-05', '10:00')], NOW)
        .available
    ).toBe(true);
  });
});

describe('slotsForDay', () => {
  it('lists the grid, skipping busy slots and the lunch break', () => {
    const s = settings();
    const slots = slotsForDay(
      '2027-01-08',
      s,
      [busyAt('2027-01-08', '09:30')],
      NOW
    );
    const times = slots.map((x) => x.time);
    expect(times[0]).toBe('09:00');
    expect(times).not.toContain('09:30');
    expect(times).not.toContain('12:00');
    expect(times).toContain('13:00');
    expect(times[times.length - 1]).toBe('17:30');
  });

  it('respects the minimum notice on the current day', () => {
    const slots = slotsForDay('2027-01-04', settings(), [], NOW);
    expect(slots[0].time).toBe('09:00'); // 08:00 + 60 min notice
  });
});

describe('suggestAlternatives', () => {
  it('offers the 3 closest free slots around a busy request', () => {
    const s = settings();
    const busy = [busyAt('2027-01-05', '10:00')];
    const alts = suggestAlternatives('2027-01-05', '10:00', s, busy, NOW);
    expect(alts.map((a) => `${a.date} ${a.time}`)).toEqual([
      '2027-01-05 09:00',
      '2027-01-05 09:30',
      '2027-01-05 10:30',
    ]);
  });

  it('crosses to the next open day when the requested day is full or closed', () => {
    const s = settings();
    // Saturday request: nearest are Friday's last slots and Monday's first.
    const alts = suggestAlternatives('2027-01-09', '10:00', s, [], NOW);
    expect(alts).toHaveLength(3);
    expect(alts.every((a) => a.weekday !== 0 && a.weekday !== 6)).toBe(true);
  });

  it('never offers something in the past, too soon or busy', () => {
    const s = settings();
    const busy = [busyAt('2027-01-04', '09:00'), busyAt('2027-01-04', '09:30')];
    const alts = suggestAlternatives('2027-01-04', '08:00', s, busy, NOW);
    expect(alts.map((a) => a.time)).toEqual(['10:00', '10:30', '11:00']);
  });

  it('returns fewer (or none) when nothing is open', () => {
    const s = settings({ weeklyHours: normalizeWeeklyHours({}) });
    expect(suggestAlternatives('2027-01-05', '10:00', s, [], NOW)).toEqual([]);
  });
});

describe('normalizeWeeklyHours', () => {
  it('drops malformed ranges and sorts the rest', () => {
    const w = normalizeWeeklyHours({
      '1': [
        { start: '14:00', end: '18:00' },
        { start: '09:00', end: '12:00' },
        { start: '18:00', end: '10:00' },
        'x',
      ],
      '2': 'nope',
    });
    expect(w['1']).toEqual([
      { start: '09:00', end: '12:00' },
      { start: '14:00', end: '18:00' },
    ]);
    expect(w['2']).toEqual([]);
    expect(Object.keys(w)).toHaveLength(7);
  });
});
