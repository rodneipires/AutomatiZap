import { supabaseAdmin } from './admin-client'
import { isScheduleDue } from './cron-schedule'
import { resolveScheduledAudience } from './scheduled-audience'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import type { ScheduledAudience, TimeBasedTriggerConfig } from '@/types'

const BATCH_SIZE = 120
// Insert the resolved audience in chunks rather than one huge statement —
// a large audience in a single .insert() risks a payload-size failure
// silently dropping the whole batch after the claim above has already
// consumed the occurrence.
const INSERT_CHUNK_SIZE = 500

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/**
 * Runtime guard on `trigger_config.audience` before it's dereferenced.
 * Automations activated before Task 5's activation validation shipped
 * (which now requires a well-formed audience) can have one that's
 * missing or malformed — without this guard, resolveScheduledAudience
 * would throw on the bad shape and, absent the per-automation
 * try/catch below, take down the whole sweep for every account.
 */
function isValidScheduledAudience(audience: unknown): audience is ScheduledAudience {
  if (!audience || typeof audience !== 'object') return false
  const a = audience as Record<string, unknown>
  if (a.type === 'pipeline_stage') {
    return (
      typeof a.pipeline_id === 'string' &&
      a.pipeline_id.length > 0 &&
      typeof a.stage_id === 'string' &&
      a.stage_id.length > 0
    )
  }
  if (a.type === 'tag') {
    return typeof a.tag_id === 'string' && a.tag_id.length > 0
  }
  return false
}

export async function runScheduledSweep(
  now: Date,
  batchSize: number = BATCH_SIZE,
): Promise<{ enqueued: number; processed: number }> {
  const db = supabaseAdmin()
  let enqueued = 0

  const { data: automations, error: automationsErr } = await db
    .from('automations')
    .select('id, account_id, trigger_config, time_based_last_fired_at')
    .eq('trigger_type', 'time_based')
    .eq('is_active', true)

  if (automationsErr) {
    console.error('[scheduled-sweep] failed to load due automations:', automationsErr)
  }

  for (const automation of (automations ?? []) as Array<{
    id: string
    account_id: string
    trigger_config: TimeBasedTriggerConfig
    time_based_last_fired_at: string | null
  }>) {
    // Defense in depth beyond the audience guard below: nothing here
    // should be able to take down another automation's processing —
    // a Supabase client quirk, a malformed schedule that somehow passed
    // activation validation, etc. must log and move on, not throw.
    try {
      const lastFiredRaw = automation.time_based_last_fired_at

      // Never checked before — start the clock now without firing, so
      // activating a schedule doesn't retroactively fire for whatever
      // happened to be "due" before the automation existed.
      if (lastFiredRaw === null) {
        // `.eq('col', null)` generates `col = null`, which SQL never
        // matches (NULL comparisons are neither true nor false) — the
        // null-check needs `.is()`, not `.eq()`.
        const { error: initErr } = await db
          .from('automations')
          .update({ time_based_last_fired_at: now.toISOString() })
          .eq('id', automation.id)
          .is('time_based_last_fired_at', null)
          .select()
        if (initErr) {
          console.error(
            '[scheduled-sweep] failed to initialize time_based_last_fired_at:',
            automation.id,
            initErr,
          )
        }
        continue
      }

      const lastFiredAt = new Date(lastFiredRaw)
      if (
        !isScheduleDue(
          automation.trigger_config.schedule,
          lastFiredAt,
          now,
          automation.trigger_config.timezone,
        )
      ) {
        continue
      }

      // Optimistic claim: only proceed if time_based_last_fired_at still
      // equals the value we just read — otherwise another overlapping
      // sweep already claimed this occurrence.
      const { data: claimed, error: claimErr } = await db
        .from('automations')
        .update({ time_based_last_fired_at: now.toISOString() })
        .eq('id', automation.id)
        .eq('time_based_last_fired_at', lastFiredRaw)
        .select()
      if (claimErr) {
        console.error('[scheduled-sweep] claim update failed:', automation.id, claimErr)
        continue
      }
      if (!claimed || claimed.length === 0) continue

      // Don't pile a fresh batch on top of an undrained backlog for
      // this same automation — the drain phase only removes up to
      // `batchSize` rows per tick, so a frequently-firing automation
      // with a large audience could otherwise grow the queue without
      // bound.
      const { count: pendingCount, error: pendingErr } = await db
        .from('automation_scheduled_queue')
        .select('id', { count: 'exact', head: true })
        .eq('automation_id', automation.id)
      if (pendingErr) {
        console.error('[scheduled-sweep] pending-queue check failed:', automation.id, pendingErr)
        continue
      }
      if (pendingCount && pendingCount > 0) {
        console.error(
          '[scheduled-sweep] skipping enqueue, undrained backlog still pending:',
          automation.id,
          pendingCount,
        )
        continue
      }

      if (!isValidScheduledAudience(automation.trigger_config.audience)) {
        console.error(
          '[scheduled-sweep] malformed or missing trigger_config.audience, skipping:',
          automation.id,
        )
        continue
      }

      const contactIds = await resolveScheduledAudience(
        db,
        automation.account_id,
        automation.trigger_config.audience,
      )
      if (contactIds.length === 0) continue

      for (const idsChunk of chunk(contactIds, INSERT_CHUNK_SIZE)) {
        const { error: insertErr } = await db.from('automation_scheduled_queue').insert(
          idsChunk.map((contactId) => ({
            automation_id: automation.id,
            account_id: automation.account_id,
            contact_id: contactId,
          })),
        )
        if (insertErr) {
          console.error('[scheduled-sweep] failed to enqueue chunk:', automation.id, insertErr)
          continue
        }
        enqueued += idsChunk.length
      }
    } catch (err) {
      console.error(
        '[scheduled-sweep] unexpected error processing automation, skipping it this tick:',
        automation.id,
        err,
      )
    }
  }

  const { data: queueRows, error: queueErr } = await db
    .from('automation_scheduled_queue')
    .select('id, account_id, contact_id, automation_id')
    .order('created_at')
    .limit(batchSize)

  if (queueErr) {
    console.error('[scheduled-sweep] failed to load queue rows:', queueErr)
  }

  let processed = 0
  for (const row of (queueRows ?? []) as Array<{
    id: string
    account_id: string
    contact_id: string
    automation_id: string
  }>) {
    try {
      // Scope dispatch to exactly the automation that enqueued this row —
      // without automationId, runAutomationsForTrigger fires EVERY active
      // time_based automation on the account, cross-firing and duplicating
      // sends when an account has more than one.
      await runAutomationsForTrigger({
        accountId: row.account_id,
        triggerType: 'time_based',
        automationId: row.automation_id,
        contactId: row.contact_id,
        context: {},
      })
      const { error: delErr } = await db
        .from('automation_scheduled_queue')
        .delete()
        .eq('id', row.id)
      if (delErr) {
        console.error('[scheduled-sweep] failed to delete processed queue row:', row.id, delErr)
      }
      processed++
    } catch (err) {
      console.error('[scheduled-sweep] failed to process queue row, leaving it queued:', row.id, err)
    }
  }

  return { enqueued, processed }
}
