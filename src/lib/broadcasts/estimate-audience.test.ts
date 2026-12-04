import { describe, it, expect, vi } from 'vitest';
import type { createClient } from '@/lib/supabase/client';
import { estimateAudienceReach } from './estimate-audience';

type Response = { data?: unknown[]; count?: number; error?: unknown };

/**
 * Minimal chainable Supabase mock — each `.from(table)` call returns a
 * thenable that resolves to the next queued response for that table
 * (FIFO), so tests only need to know WHAT gets queried and in what
 * order, not simulate real filtering. `.select`/`.eq`/`.neq`/`.ilike`/
 * `.in` are no-ops that just return the same chain.
 */
function fakeSupabase(queue: Record<string, Response[]>) {
  const cursors: Record<string, number> = {};
  function chainFor(table: string) {
    const responses = queue[table] ?? [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      ilike: () => chain,
      in: () => chain,
      then: (resolve: (value: Response) => void) => {
        const idx = cursors[table] ?? 0;
        cursors[table] = idx + 1;
        resolve(responses[idx] ?? { data: [] });
      },
    };
    return chain;
  }
  return { from: vi.fn((table: string) => chainFor(table)) } as unknown as ReturnType<
    typeof createClient
  >;
}

describe('estimateAudienceReach', () => {
  it("'all': excludes an opted-out contact from the total count", async () => {
    const supabase = fakeSupabase({
      contacts: [
        { data: [{ id: 'opted-out-1' }] }, // marketing_opted_out lookup
        { count: 1 }, // total contacts count (the single opted-out contact)
      ],
    });
    const result = await estimateAudienceReach(supabase, { type: 'all' });
    expect(result).toBe(0);
  });

  it("'all': counts everyone when nobody has opted out", async () => {
    const supabase = fakeSupabase({
      contacts: [
        { data: [] }, // no opted-out rows
        { count: 5 },
      ],
    });
    const result = await estimateAudienceReach(supabase, { type: 'all' });
    expect(result).toBe(5);
  });

  it("'tags': excludes an opted-out contact even though they carry the tag", async () => {
    const supabase = fakeSupabase({
      contact_tags: [{ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] }],
      contacts: [{ data: [{ id: 'c2' }] }], // c2 opted out
    });
    const result = await estimateAudienceReach(supabase, { type: 'tags', tagIds: ['tag-1'] });
    expect(result).toBe(1);
  });

  it("'tags': also subtracts excludeTagIds on top of opt-outs", async () => {
    const supabase = fakeSupabase({
      contact_tags: [
        { data: [{ contact_id: 'c1' }, { contact_id: 'c2' }, { contact_id: 'c3' }] }, // base tag
        { data: [{ contact_id: 'c3' }] }, // exclude tag
      ],
      contacts: [{ data: [{ id: 'c2' }] }], // opted out
    });
    const result = await estimateAudienceReach(supabase, {
      type: 'tags',
      tagIds: ['tag-1'],
      excludeTagIds: ['tag-2'],
    });
    expect(result).toBe(1); // c1 only — c2 opted out, c3 excluded by tag
  });

  it("'custom_field': excludes an opted-out contact matching the filter", async () => {
    const supabase = fakeSupabase({
      contact_custom_values: [{ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] }],
      contacts: [{ data: [{ id: 'c1' }] }], // c1 opted out
    });
    const result = await estimateAudienceReach(supabase, {
      type: 'custom_field',
      customField: { fieldId: 'field-1', operator: 'is', value: 'yes' },
    });
    expect(result).toBe(1);
  });

  it("'custom_field': null when the filter isn't fully configured yet", async () => {
    const supabase = fakeSupabase({});
    const result = await estimateAudienceReach(supabase, {
      type: 'custom_field',
      customField: { fieldId: 'field-1', operator: 'is', value: '' },
    });
    expect(result).toBeNull();
  });

  it("'tags': null when no tagIds are selected yet", async () => {
    const supabase = fakeSupabase({});
    const result = await estimateAudienceReach(supabase, { type: 'tags', tagIds: [] });
    expect(result).toBeNull();
  });

  it("'csv': excludes a row whose phone already matches an opted-out contact", async () => {
    const supabase = fakeSupabase({
      contacts: [{ data: [{ phone: '5511900000000', marketing_opted_out: true }] }],
    });
    const result = await estimateAudienceReach(supabase, {
      type: 'csv',
      csvContacts: [{ phone: '5511900000000' }, { phone: '5511911111111' }],
    });
    expect(result).toBe(1);
  });

  it("'csv': null for an empty list", async () => {
    const supabase = fakeSupabase({});
    const result = await estimateAudienceReach(supabase, { type: 'csv', csvContacts: [] });
    expect(result).toBeNull();
  });
});
