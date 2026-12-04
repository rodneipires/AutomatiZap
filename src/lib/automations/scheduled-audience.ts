import type { SupabaseClient } from '@supabase/supabase-js'
import type { ScheduledAudience } from '@/types'

// `.in('id', contactIds)` inlines every contact UUID into the request —
// this feature's whole queue-based design exists because audiences can
// be large enough to hit a URL-length limit on that call. Chunking
// keeps each request bounded regardless of audience size.
const OPT_OUT_CHUNK_SIZE = 200

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/**
 * Contact ids matching a time_based automation's configured audience,
 * with anyone who opted out of marketing messages excluded — same rule
 * Broadcasts applies (src/lib/broadcasts/estimate-audience.ts), kept
 * unconditional here regardless of what the automation's steps do.
 *
 * Throws (rather than silently falling back to an unfiltered list) if
 * the opt-out check itself fails — a compliance-relevant exclusion must
 * fail closed, not fail open. Callers (scheduled-sweep.ts) are expected
 * to catch and skip this automation's enqueue for the tick.
 */
export async function resolveScheduledAudience(
  db: SupabaseClient,
  accountId: string,
  audience: ScheduledAudience,
): Promise<string[]> {
  let contactIds: string[]

  if (audience.type === 'pipeline_stage') {
    const { data } = await db
      .from('deals')
      .select('contact_id')
      .eq('account_id', accountId)
      .eq('pipeline_id', audience.pipeline_id)
      .eq('stage_id', audience.stage_id)
      .eq('status', 'open')
    contactIds = ((data ?? []) as { contact_id: string }[]).map((d) => d.contact_id)
  } else {
    const { data } = await db
      .from('contact_tags')
      .select('contact_id')
      .eq('tag_id', audience.tag_id)
    contactIds = ((data ?? []) as { contact_id: string }[]).map((d) => d.contact_id)
  }

  if (contactIds.length === 0) return []

  const optedOutIds = new Set<string>()
  for (const idsChunk of chunk(contactIds, OPT_OUT_CHUNK_SIZE)) {
    const { data: optedOut, error } = await db
      .from('contacts')
      .select('id')
      .in('id', idsChunk)
      .eq('marketing_opted_out', true)
    if (error) {
      // Fail closed: an unreadable exclusion set must never be treated
      // as an empty one, or opted-out contacts get messaged anyway.
      throw new Error(`resolveScheduledAudience: opt-out check failed: ${error.message}`)
    }
    for (const c of (optedOut ?? []) as { id: string }[]) {
      optedOutIds.add(c.id)
    }
  }

  return contactIds.filter((id) => !optedOutIds.has(id))
}
