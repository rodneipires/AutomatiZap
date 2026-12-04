import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  embedTexts: vi.fn(),
  checkRateLimit: vi.fn(),
}))
vi.mock('./embeddings', () => ({
  embedTexts: h.embedTexts,
  toVectorLiteral: (v: number[]) => `[${v.join(',')}]`,
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: h.checkRateLimit,
  RATE_LIMITS: { aiGlobal: {} },
}))

import { retrieveKnowledge, retrieveKnowledgeForTopics, ingestDocument } from './knowledge'

interface FakeState {
  semantic: { id: string; content: string }[]
  fts: { id: string; content: string }[]
  chunkCount: number
  rpcCalls: string[]
  inserted: Record<string, unknown>[] | null
  deletedFor: string | null
}

function makeDb() {
  const state: FakeState = {
    semantic: [],
    fts: [],
    chunkCount: 5, // account has a non-empty KB by default
    rpcCalls: [],
    inserted: null,
    deletedFor: null,
  }
  const db = {
    rpc: (name: string) => {
      state.rpcCalls.push(name)
      if (name === 'match_ai_knowledge_semantic')
        return Promise.resolve({ data: state.semantic, error: null })
      if (name === 'match_ai_knowledge_fts')
        return Promise.resolve({ data: state.fts, error: null })
      return Promise.resolve({ data: null, error: null })
    },
    from: () => ({
      // retrieveKnowledge's empty-KB count guard.
      select: () => ({
        eq: () => Promise.resolve({ count: state.chunkCount, error: null }),
      }),
      delete: () => ({
        eq: (_col: string, val: string) => {
          state.deletedFor = val
          return Promise.resolve({ error: null })
        },
      }),
      insert: (rows: Record<string, unknown>[]) => {
        state.inserted = rows
        return Promise.resolve({ error: null })
      },
    }),
  }
  return { db: db as unknown as SupabaseClient, state }
}

beforeEach(() => {
  h.embedTexts.mockReset()
  h.embedTexts.mockImplementation(async (_key: string, inputs: string[]) =>
    inputs.map((_, i) => [i, i]),
  )
  h.checkRateLimit.mockReset()
  h.checkRateLimit.mockReturnValue({ success: true })
})

describe('retrieveKnowledge', () => {
  it('returns [] for an empty query without touching the DB', async () => {
    const { db, state } = makeDb()
    expect(await retrieveKnowledge(db, 'acct', '  ')).toEqual([])
    expect(state.rpcCalls).toEqual([])
  })

  it('short-circuits (no embed, no RPC) when the KB is empty', async () => {
    const { db, state } = makeDb()
    state.chunkCount = 0
    const out = await retrieveKnowledge(db, 'acct', 'q')
    expect(out).toEqual([])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('uses semantic search, topped up by nothing when it fills k', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
      { id: 's3', content: 'S3' },
    ]
    const out = await retrieveKnowledge(db, 'acct', 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'S3'])
    expect(h.embedTexts).toHaveBeenCalledTimes(1)
    // Enough semantic hits → no FTS top-up.
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_semantic'])
  })

  it('tops up with FTS and dedupes when semantic is short', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
    ]
    state.fts = [
      { id: 's2', content: 'S2-dup' }, // dedup by id
      { id: 'f1', content: 'F1' },
    ]
    const out = await retrieveKnowledge(db, 'acct', 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'F1'])
    expect(state.rpcCalls).toEqual([
      'match_ai_knowledge_semantic',
      'match_ai_knowledge_fts',
    ])
  })

  it('falls back to FTS when the embedding call fails', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockRejectedValueOnce(new Error('network'))
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(db, 'acct', 'q')
    expect(out).toEqual(['F1'])
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_fts'])
  })

  it('skips the embedding call under the global rate limit, falls back to FTS', async () => {
    const { db, state } = makeDb()
    h.checkRateLimit.mockReturnValue({ success: false })
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(db, 'acct', 'q')
    expect(out).toEqual(['F1'])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_fts'])
  })
})

describe('retrieveKnowledgeForTopics', () => {
  it('returns [] when given no topics', async () => {
    const { db, state } = makeDb()
    expect(await retrieveKnowledgeForTopics(db, 'acct', [])).toEqual([])
    expect(state.rpcCalls).toEqual([])
  })

  it('queries every topic and dedupes identical results across them', async () => {
    const { db, state } = makeDb()
    state.semantic = [{ id: 's1', content: 'Garantia: 7 dias' }]
    const out = await retrieveKnowledgeForTopics(
      db,
      'acct',
      ['tem garantia?', 'tem suporte?'],
      5,
    )
    // Both topic queries hit the same KB row — deduped to one entry. Each
    // topic's own semantic hit (1) is short of k (5), so each also tops
    // up with FTS, same as a standalone retrieveKnowledge call would.
    expect(out).toEqual(['Garantia: 7 dias'])
    expect(state.rpcCalls).toEqual([
      'match_ai_knowledge_semantic',
      'match_ai_knowledge_fts',
      'match_ai_knowledge_semantic',
      'match_ai_knowledge_fts',
    ])
  })

  it('stops querying further topics once k results are already collected', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'A' },
      { id: 's2', content: 'B' },
    ]
    const out = await retrieveKnowledgeForTopics(
      db,
      'acct',
      ['topic1', 'topic2', 'topic3'],
      2,
    )
    expect(out).toEqual(['A', 'B'])
    // Only the first topic's query ran — it alone already filled k=2.
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_semantic'])
  })
})

describe('ingestDocument', () => {
  it('embeds and stores chunks', async () => {
    const { db, state } = makeDb()
    await ingestDocument(db, 'acct', 'doc-1', 'hello world')
    expect(h.embedTexts).toHaveBeenCalledTimes(1)
    expect(state.deletedFor).toBe('doc-1')
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted![0].embedding).toBe('[0,0]') // literal from mocked embed
    expect(state.inserted![0].account_id).toBe('acct')
  })

  it('deletes existing chunks and inserts nothing for empty content', async () => {
    const { db, state } = makeDb()
    await ingestDocument(db, 'acct', 'doc-1', '   ')
    expect(state.deletedFor).toBe('doc-1')
    expect(state.inserted).toBeNull()
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('still stores lexical chunks when embedding fails, then rethrows', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockRejectedValueOnce(new Error('rate limited'))
    await expect(
      ingestDocument(db, 'acct', 'doc-1', 'hello world'),
    ).rejects.toThrow('rate limited')
    // Chunks were inserted (lexical search works) despite the embed failure.
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted![0].embedding).toBeNull()
  })

  it('stores lexical chunks and throws under the global rate limit, without calling embedTexts', async () => {
    const { db, state } = makeDb()
    h.checkRateLimit.mockReturnValue({ success: false })
    await expect(
      ingestDocument(db, 'acct', 'doc-1', 'hello world'),
    ).rejects.toThrow()
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted![0].embedding).toBeNull()
  })
})
