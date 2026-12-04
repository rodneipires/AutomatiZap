import { describe, expect, it } from 'vitest';
import { reminderParams } from './reminders';

describe('reminderParams', () => {
  const at = new Date('2027-01-05T13:00:00Z'); // 10:00 in São Paulo

  it('formats name, date and time in the account zone, for a Portuguese template', () => {
    expect(reminderParams(at, 'America/Sao_Paulo', 'pt_BR', 'Maria')).toEqual([
      'Maria',
      '05/01/2027',
      '10:00',
    ]);
  });

  it('uses the template language for the format', () => {
    const [, date, time] = reminderParams(
      at,
      'America/Sao_Paulo',
      'en_US',
      'Maria'
    );
    expect(date).toBe('01/05/2027');
    expect(time).toMatch(/10:00\s?AM/);
  });

  it('never sends an empty name (Meta rejects empty parameters)', () => {
    expect(reminderParams(at, 'America/Sao_Paulo', 'pt_BR', '  ')[0]).toBe(
      'cliente'
    );
    expect(reminderParams(at, 'America/Sao_Paulo', 'en_US', null)[0]).toBe(
      'there'
    );
  });

  it('falls back to pt-BR for an unknown language code', () => {
    expect(reminderParams(at, 'America/Sao_Paulo', '???', 'Ana')).toEqual([
      'Ana',
      '05/01/2027',
      '10:00',
    ]);
  });
});
