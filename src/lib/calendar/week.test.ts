import { describe, expect, it } from 'vitest';
import {
  minutesOfDay,
  todayIn,
  visibleHours,
  weekDays,
  weekStart,
} from './week';
import { zonedToUtc } from './time';

describe('week helpers', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart('2027-01-06')).toBe('2027-01-04'); // Wednesday -> Monday
    expect(weekStart('2027-01-04')).toBe('2027-01-04'); // Monday
    expect(weekStart('2027-01-10')).toBe('2027-01-04'); // Sunday -> previous Monday
    expect(weekDays('2027-01-04')).toEqual([
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
    ]);
  });

  it('uses the account time zone for "today"', () => {
    // 02:00 UTC on Jan 5 is still Jan 4 in São Paulo.
    expect(todayIn('America/Sao_Paulo', new Date('2027-01-05T02:00:00Z'))).toBe(
      '2027-01-04'
    );
  });

  it('frames the grid around opening hours and stray appointments', () => {
    const hours = {
      '1': [{ start: '09:00', end: '18:00' }],
      '6': [{ start: '08:30', end: '12:00' }],
    };
    expect(visibleHours(hours)).toEqual({ startHour: 8, endHour: 18 });
    expect(
      visibleHours(hours, [{ start: 19 * 60, end: 19 * 60 + 30 }])
    ).toEqual({ startHour: 8, endHour: 20 });
    expect(visibleHours({})).toEqual({ startHour: 8, endHour: 18 });
  });

  it('reads minutes of day in the account zone', () => {
    expect(
      minutesOfDay(
        zonedToUtc('2027-01-04', '10:30', 'America/Sao_Paulo'),
        'America/Sao_Paulo'
      )
    ).toBe(630);
  });
});
