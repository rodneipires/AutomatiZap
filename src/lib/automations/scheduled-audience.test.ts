import { describe, it, expect, vi } from 'vitest'
import type { createClient } from '@/lib/supabase/client'
import { resolveScheduledAudience } from './scheduled-audience'

type Response = { data?: unknown[]; error?: unknown }

function fakeSupabase(queue: Record<string, Response[]>) {
  const cursors: Record<string, number> = {}
  function chainFor(table: string) {
    const responses = queue[table] ?? []
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      then: (resolve: (value: Response) => void) => {
        const idx = cursors[table] ?? 0
        cursors[table] = idx + 1
        resolve(responses[idx] ?? { data: [] })
      },
    }
    return chain
  }
  return { from: vi.fn((table: string) => chainFor(table)) } as unknown as ReturnType<
    typeof createClient
  >
}

const ACCOUNT = 'acct-1'

describe('resolveScheduledAudience', () => {
  it('pipeline_stage: returns contacts with an open deal in that stage, minus opt-outs', async () => {
    const supabase = fakeSupabase({
      deals: [{ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] }],
      contacts: [{ data: [{ id: 'c2' }] }], // c2 opted out
    })
    const result = await resolveScheduledAudience(supabase, ACCOUNT, {
      type: 'pipeline_stage',
      pipeline_id: 'p1',
      stage_id: 's1',
    })
    expect(result).toEqual(['c1'])
  })

  it('tag: returns contacts with that tag, minus opt-outs', async () => {
    const supabase = fakeSupabase({
      contact_tags: [{ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] }],
      contacts: [{ data: [] }], // nobody opted out
    })
    const result = await resolveScheduledAudience(supabase, ACCOUNT, {
      type: 'tag',
      tag_id: 't1',
    })
    expect(result.sort()).toEqual(['c1', 'c2'])
  })

  it('returns an empty array when nothing matches', async () => {
    const supabase = fakeSupabase({ deals: [{ data: [] }] })
    const result = await resolveScheduledAudience(supabase, ACCOUNT, {
      type: 'pipeline_stage',
      pipeline_id: 'p1',
      stage_id: 's1',
    })
    expect(result).toEqual([])
  })

  it('Finding 3: throws rather than returning an unfiltered list when the opt-out check errors', async () => {
    const supabase = fakeSupabase({
      deals: [{ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }] }],
      // The opt-out query fails (e.g. a URL-length limit on .in() with a
      // large audience). The exclusion is compliance-relevant, so this
      // must fail closed — never silently fall back to an empty
      // exclusion set that would message opted-out contacts anyway.
      contacts: [{ error: { message: 'request failed' } }],
    })
    await expect(
      resolveScheduledAudience(supabase, ACCOUNT, {
        type: 'pipeline_stage',
        pipeline_id: 'p1',
        stage_id: 's1',
      }),
    ).rejects.toThrow()
  })
})
