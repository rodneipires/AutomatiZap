import type { SupabaseClient } from '@supabase/supabase-js'
import { chunkText } from './chunk'
import { embedTexts, toVectorLiteral } from './embeddings'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'

// ============================================================
// Knowledge base: ingest (chunk + embed) and hybrid retrieve (semantic,
// topped up with lexical full-text search).
//
// Embedding is unconditional now — there's one server-side Gemini key,
// not a per-account "embeddings key" a customer might or might not have
// set, so semantic search is always available.
//
// No usage logging here: Gemini's embeddings endpoint doesn't report
// token usage (confirmed against the live API), so there's nothing to
// record — `mode: 'embeddings'` rows would only ever be zeros.
// ============================================================

const GEMINI_API_KEY = process.env.GEMINI_API_KEY!

interface MatchRow {
  id: string
  content: string
}

/**
 * (Re)build the chunks for one document. Deletes the document's
 * existing chunks, re-chunks the content, and embeds each chunk. Runs
 * under whatever client the caller passes (service-role for ingest
 * routes).
 *
 * Throws on embedding failure so the ingest route can report it; the
 * chunks are only written once embedding succeeds, so a failed embed
 * never leaves half-indexed rows.
 */
export async function ingestDocument(
  db: SupabaseClient,
  accountId: string,
  documentId: string,
  content: string,
): Promise<void> {
  const chunks = chunkText(content)

  // Replace, don't append — re-ingest must be idempotent.
  const { error: delErr } = await db
    .from('ai_knowledge_chunks')
    .delete()
    .eq('document_id', documentId)
  if (delErr) throw delErr

  if (chunks.length === 0) return

  // DON'T let an embedding failure stop the chunks from being stored: a
  // failed embed must still leave the document searchable lexically. We
  // record the error and rethrow it AFTER inserting (embedding-less)
  // rows, so the route can warn "semantic indexing failed" — which is
  // truthful, because lexical search really does still work.
  let embeddings: number[][] | null = null
  let embedError: unknown = null
  // App-wide ceiling — one Gemini key for every account now.
  if (!checkRateLimit('ai-global', RATE_LIMITS.aiGlobal).success) {
    embedError = new Error('Global AI rate limit reached — try reindexing later.')
  } else {
    try {
      embeddings = await embedTexts(GEMINI_API_KEY, chunks)
    } catch (err) {
      embedError = err
    }
  }

  const rows = chunks.map((content, i) => ({
    document_id: documentId,
    account_id: accountId,
    chunk_index: i,
    content,
    embedding: embeddings ? toVectorLiteral(embeddings[i]) : null,
  }))

  const { error: insErr } = await db.from('ai_knowledge_chunks').insert(rows)
  if (insErr) throw insErr

  if (embedError) throw embedError
}

/**
 * Retrieve up to `k` knowledge excerpts relevant to `queryText`.
 *
 * Semantic-primary (embed the query → cosine-nearest chunks), topped up
 * with lexical full-text matches to fill `k`. Best-effort: any failure
 * (no KB, embedding error, RPC error) degrades to fewer or zero results
 * and never throws into the draft / auto-reply path.
 */
export async function retrieveKnowledge(
  db: SupabaseClient,
  accountId: string,
  queryText: string,
  k = 5,
): Promise<string[]> {
  const query = queryText.trim()
  if (!query || k <= 0) return []

  // Skip everything when the account has no knowledge base — otherwise
  // every draft / auto-reply would pay for a query embedding + two RPCs
  // just to get []. One cheap indexed COUNT (head, no rows) instead of a
  // paid embeddings call on the hot path.
  try {
    const { count, error } = await db
      .from('ai_knowledge_chunks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if (error || !count) return []
  } catch {
    return []
  }

  const picked = new Map<string, string>() // id → content, preserves order

  // Semantic path — skipped under the app-wide rate ceiling (one Gemini
  // key for every account); falls through to lexical, same as any other
  // embedding failure.
  if (checkRateLimit('ai-global', RATE_LIMITS.aiGlobal).success) {
    try {
      const [queryEmbedding] = await embedTexts(GEMINI_API_KEY, [query])
      if (queryEmbedding) {
        const { data, error } = await db.rpc('match_ai_knowledge_semantic', {
          p_account_id: accountId,
          p_query_embedding: toVectorLiteral(queryEmbedding),
          p_match_count: k,
        })
        if (!error && Array.isArray(data)) {
          for (const row of data as MatchRow[]) picked.set(row.id, row.content)
        }
      }
    } catch (err) {
      console.error('[ai knowledge] semantic retrieval failed, falling back to FTS:', err)
    }
  }

  // Lexical top-up.
  if (picked.size < k) {
    try {
      const { data, error } = await db.rpc('match_ai_knowledge_fts', {
        p_account_id: accountId,
        p_query: query,
        p_match_count: k,
      })
      if (!error && Array.isArray(data)) {
        for (const row of data as MatchRow[]) {
          if (picked.size >= k) break
          if (!picked.has(row.id)) picked.set(row.id, row.content)
        }
      }
    } catch (err) {
      console.error('[ai knowledge] lexical retrieval failed:', err)
    }
  }

  return Array.from(picked.values()).slice(0, k)
}

/**
 * Like `retrieveKnowledge`, but for a turn that glues together several
 * distinct topics (e.g. a customer's own caption plus separately
 * transcribed media content) — a single combined query dilutes both the
 * lexical match (`plainto_tsquery` ANDs every term, so a chunk would need
 * to contain words from every topic at once) and the semantic embedding
 * (it lands somewhere between the topics, not close to either). Querying
 * each topic on its own and merging keeps each one at full strength.
 *
 * Stops issuing further queries once `k` results are already collected.
 */
export async function retrieveKnowledgeForTopics(
  db: SupabaseClient,
  accountId: string,
  topics: string[],
  k = 5,
): Promise<string[]> {
  const seen = new Set<string>()
  const out: string[] = []
  for (const topic of topics) {
    if (out.length >= k) break
    const results = await retrieveKnowledge(db, accountId, topic, k)
    for (const r of results) {
      if (out.length >= k) break
      if (!seen.has(r)) {
        seen.add(r)
        out.push(r)
      }
    }
  }
  return out
}
