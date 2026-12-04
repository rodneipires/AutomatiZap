import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  state: {
    dueAutomations: [] as Record<string, unknown>[],
    claimSucceeds: true as boolean,
    audienceContactIds: [] as string[],
    audienceThrows: false as boolean,
    queueRows: [] as { id: string; automation_id: string; account_id: string; contact_id: string }[],
    inserted: [] as Record<string, unknown>[],
    deletedIds: [] as string[],
    // automation_id -> already-pending queue row count, for the
    // Finding-7 backlog check. Defaults to 0 (no backlog) for every id.
    pendingCounts: {} as Record<string, number>,
  },
  runAutomationsForTrigger: vi.fn(),
  resolveScheduledAudience: vi.fn(),
}))

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: h.runAutomationsForTrigger,
}))
vi.mock('./scheduled-audience', () => ({
  resolveScheduledAudience: h.resolveScheduledAudience,
}))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => Promise.resolve({ data: h.state.dueAutomations, error: null }),
            }),
          }),
          update: () => {
            const claimResult = () =>
              Promise.resolve({
                data: h.state.claimSucceeds ? [{ id: 'a1' }] : [],
                error: null,
              })
            // Both the never-fired init path (.eq().is().select()) and
            // the optimistic-claim path (.eq().eq().select()) chain off
            // the same node here — cover both shapes.
            const afterEq = {
              eq: () => ({ select: claimResult }),
              is: () => ({ select: claimResult }),
            }
            return { eq: () => afterEq }
          },
        }
      }
      if (table === 'automation_scheduled_queue') {
        // .select() is used two different ways in scheduled-sweep.ts:
        //  - the Finding-7 backlog count: .select('id', {count,head}).eq(automation_id)
        //  - the drain-phase row read: .select('cols').order().limit()
        // Both chain off this same node, differentiated by which method
        // the caller invokes next.
        const selectChain = {
          eq: (_col: string, automationId: string) =>
            Promise.resolve({
              count: h.state.pendingCounts[automationId] ?? 0,
              error: null,
            }),
          order: () => ({
            limit: () =>
              Promise.resolve({
                data: h.state.queueRows.slice(0, 120),
                error: null,
              }),
          }),
        }
        return {
          insert: (rows: Record<string, unknown>[]) => {
            h.state.inserted.push(...rows)
            return Promise.resolve({ error: null })
          },
          select: () => selectChain,
          delete: () => ({
            eq: (_col: string, id: string) => {
              h.state.deletedIds.push(id)
              return Promise.resolve({ error: null })
            },
          }),
        }
      }
      throw new Error(`unexpected table in test: ${table}`)
    },
  }),
}))

import { runScheduledSweep } from './scheduled-sweep'

beforeEach(() => {
  h.state.dueAutomations = []
  h.state.claimSucceeds = true
  h.state.audienceContactIds = []
  h.state.audienceThrows = false
  h.state.queueRows = []
  h.state.inserted = []
  h.state.deletedIds = []
  h.state.pendingCounts = {}
  h.runAutomationsForTrigger.mockReset()
  h.resolveScheduledAudience.mockReset()
  h.resolveScheduledAudience.mockImplementation(() => {
    if (h.state.audienceThrows) return Promise.reject(new Error('opt-out check failed'))
    return Promise.resolve(h.state.audienceContactIds)
  })
})

function dueAutomation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    account_id: 'acct-1',
    trigger_config: { schedule: '0 9 * * *', audience: { type: 'tag', tag_id: 't1' } },
    // isScheduleDue is NOT mocked in this file (only engine + scheduled-audience
    // + admin-client are), so this window is evaluated by the real cron-parser
    // with its America/Sao_Paulo default (UTC-3, no DST) — see Task 2's ruling
    // in progress.md. "0 9 * * *" therefore fires at 12:00 UTC, not 09:00 UTC;
    // the brief's original 08:00/10:00Z window predates that ruling and never
    // brackets a real occurrence, so it's shifted +3h here to keep bracketing
    // the intended 9am-local fire time.
    time_based_last_fired_at: new Date('2026-08-19T11:00:00Z').toISOString(),
    ...overrides,
  }
}

const DUE_NOW = new Date('2026-08-19T13:00:00Z')

describe('runScheduledSweep — enqueue phase', () => {
  it('enqueues the resolved audience for a due automation it successfully claims', async () => {
    h.state.dueAutomations = [dueAutomation()]
    h.state.audienceContactIds = ['c1', 'c2']

    const result = await runScheduledSweep(DUE_NOW)

    expect(h.state.inserted).toHaveLength(2)
    expect(h.state.inserted).toContainEqual(
      expect.objectContaining({ automation_id: 'a1', account_id: 'acct-1', contact_id: 'c1' }),
    )
    expect(result.enqueued).toBe(2)
  })

  it('does not enqueue when the schedule is not due yet', async () => {
    h.state.dueAutomations = [
      dueAutomation({
        // Last fired 5 minutes ago — no 9am tick in that tiny window.
        time_based_last_fired_at: new Date('2026-08-19T09:05:00Z').toISOString(),
      }),
    ]
    const result = await runScheduledSweep(new Date('2026-08-19T09:10:00Z'))
    expect(h.state.inserted).toHaveLength(0)
    expect(result.enqueued).toBe(0)
  })

  it('initializes a never-fired automation without enqueueing (avoids retroactive firing)', async () => {
    h.state.dueAutomations = [dueAutomation({ time_based_last_fired_at: null })]
    const result = await runScheduledSweep(new Date('2026-08-19T10:00:00Z'))
    expect(h.state.inserted).toHaveLength(0)
    expect(result.enqueued).toBe(0)
  })

  it('does not enqueue when the optimistic claim loses the race', async () => {
    h.state.dueAutomations = [dueAutomation()]
    h.state.audienceContactIds = ['c1']
    h.state.claimSucceeds = false // another tick already claimed it

    const result = await runScheduledSweep(DUE_NOW)
    expect(h.state.inserted).toHaveLength(0)
    expect(result.enqueued).toBe(0)
  })

  it('Finding 2: skips an automation with a malformed audience but still enqueues a valid one', async () => {
    h.state.dueAutomations = [
      dueAutomation({
        id: 'bad-audience',
        // Plausible real-world shape: an automation activated before
        // Task 5's activation validation shipped, with no audience at
        // all — resolveScheduledAudience would throw on this if it
        // weren't guarded before the call.
        trigger_config: { schedule: '0 9 * * *', audience: undefined },
      }),
      dueAutomation({ id: 'good-audience', account_id: 'acct-2' }),
    ]
    h.state.audienceContactIds = ['c1']

    const result = await runScheduledSweep(DUE_NOW)

    // Only the well-formed automation's audience got enqueued — the bad
    // one was skipped rather than throwing and killing the whole loop.
    expect(h.state.inserted).toEqual([
      expect.objectContaining({ automation_id: 'good-audience', account_id: 'acct-2', contact_id: 'c1' }),
    ])
    expect(result.enqueued).toBe(1)
    // resolveScheduledAudience must never even be called for the bad one.
    expect(h.resolveScheduledAudience).toHaveBeenCalledTimes(1)
  })

  it('Finding 2: an unexpected throw from one automation does not block the next', async () => {
    h.state.dueAutomations = [
      dueAutomation({ id: 'throws' }),
      dueAutomation({ id: 'survives', account_id: 'acct-2' }),
    ]
    h.state.audienceContactIds = ['c1']
    // Make resolveScheduledAudience throw only for the first call
    // (simulating Finding 3's fail-closed opt-out error), then succeed.
    let call = 0
    h.resolveScheduledAudience.mockImplementation(() => {
      call++
      if (call === 1) return Promise.reject(new Error('boom'))
      return Promise.resolve(h.state.audienceContactIds)
    })

    const result = await runScheduledSweep(DUE_NOW)

    expect(h.state.inserted).toEqual([
      expect.objectContaining({ automation_id: 'survives', account_id: 'acct-2', contact_id: 'c1' }),
    ])
    expect(result.enqueued).toBe(1)
  })

  it('Finding 7: skips enqueue when the automation already has an undrained backlog', async () => {
    h.state.dueAutomations = [dueAutomation()]
    h.state.audienceContactIds = ['c1', 'c2']
    h.state.pendingCounts = { a1: 3 } // 3 rows already queued for a1

    const result = await runScheduledSweep(DUE_NOW)

    expect(h.state.inserted).toHaveLength(0)
    expect(result.enqueued).toBe(0)
    expect(h.resolveScheduledAudience).not.toHaveBeenCalled()
  })
})

describe('runScheduledSweep — drain phase', () => {
  it('dispatches runAutomationsForTrigger once per queued contact, scoped to the enqueuing automation, and deletes each processed row', async () => {
    h.state.queueRows = [
      { id: 'q1', automation_id: 'a1', account_id: 'acct-1', contact_id: 'c1' },
      { id: 'q2', automation_id: 'a2', account_id: 'acct-1', contact_id: 'c2' },
    ]

    const result = await runScheduledSweep(new Date('2026-08-19T10:00:00Z'))

    expect(h.runAutomationsForTrigger).toHaveBeenCalledTimes(2)
    expect(h.runAutomationsForTrigger).toHaveBeenCalledWith({
      accountId: 'acct-1',
      triggerType: 'time_based',
      automationId: 'a1',
      contactId: 'c1',
      context: {},
    })
    expect(h.runAutomationsForTrigger).toHaveBeenCalledWith({
      accountId: 'acct-1',
      triggerType: 'time_based',
      automationId: 'a2',
      contactId: 'c2',
      context: {},
    })
    expect(h.state.deletedIds.sort()).toEqual(['q1', 'q2'])
    expect(result.processed).toBe(2)
  })
})
