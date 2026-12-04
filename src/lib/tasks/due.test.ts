import { describe, expect, it } from 'vitest';
import { dueState, localISODate, parseLocalDate } from './due';

describe('dueState', () => {
  it('classifies against today', () => {
    expect(dueState('2026-12-01', '2026-12-02')).toBe('overdue');
    expect(dueState('2026-12-02', '2026-12-02')).toBe('today');
    expect(dueState('2026-12-03', '2026-12-02')).toBe('upcoming');
    expect(dueState('2025-12-31', '2026-01-01')).toBe('overdue');
  });
});

describe('localISODate / parseLocalDate', () => {
  it('uses the local calendar day and round-trips', () => {
    const d = new Date(2026, 0, 5, 23, 30);
    expect(localISODate(d)).toBe('2026-01-05');
    const parsed = parseLocalDate('2026-01-05');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(0);
    expect(parsed.getDate()).toBe(5);
  });
});
