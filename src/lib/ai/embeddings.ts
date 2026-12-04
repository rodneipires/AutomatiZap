import { AiError } from './types'
import { aiRequestTimeoutMs } from './defaults'
import { providerHttpError, toNetworkError } from './providers/shared'

// ============================================================
// Embeddings (Gemini).
//
// Used for the knowledge base's semantic-search path: embed each chunk
// at ingest, and embed the query at retrieval. Runs on the same server
// key as chat (GEMINI_API_KEY) — there's no separate "embeddings key"
// concept anymore, so this always runs (see knowledge.ts).
//
// `output_dimensionality: 1536` is pinned deliberately, not left at
// gemini-embedding-001's 3072 default, so the existing `vector(1536)`
// column (originally sized for OpenAI's text-embedding-3-small) can be
// reused as-is — no schema change needed for the embedding column
// itself (old OpenAI-space vectors still get cleared/reindexed, since
// the two models' vector spaces aren't compatible even at the same
// dimension).
//
// No usage tracking: confirmed against the live API that
// batchEmbedContents doesn't return token counts, so there's nothing to
// report — logging it would only ever write zeros.
// ============================================================

const GEMINI_BATCH_EMBED_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents'

export const EMBEDDING_MODEL = 'gemini-embedding-001'
export const EMBEDDING_DIMENSIONS = 1536

// Conservative batch size — Gemini doesn't publish a hard request-count
// cap for batchEmbedContents, but chunks are capped at ~1200 chars each
// (chunk.ts), so even 96 of them keeps the payload tiny regardless.
const BATCH_SIZE = 96

interface BatchEmbedResponse {
  embeddings?: { values?: number[] }[]
}

/**
 * Format a vector for a pgvector column / RPC param: `[0.1,0.2,...]`.
 * PostgREST casts this text literal to `vector`; a raw JS array does
 * not cast reliably.
 */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/**
 * Embed a list of strings, preserving input order. Batched; throws
 * `AiError` on provider/network failure so callers can decide whether
 * to degrade (retrieval) or surface (ingest).
 */
export async function embedTexts(
  apiKey: string,
  inputs: string[],
): Promise<number[][]> {
  if (inputs.length === 0) return []
  const timeoutMs = aiRequestTimeoutMs()
  const out: number[][] = []

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const batch = inputs.slice(start, start + BATCH_SIZE)

    let res: Response
    try {
      res = await fetch(GEMINI_BATCH_EMBED_URL, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${EMBEDDING_MODEL}`,
            content: { parts: [{ text }] },
            output_dimensionality: EMBEDDING_DIMENSIONS,
          })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await providerHttpError('Gemini embeddings', res)
    }

    const data = (await res.json().catch(() => null)) as BatchEmbedResponse | null
    const rows = data?.embeddings
    if (!rows || rows.length !== batch.length) {
      throw new AiError('Embeddings response was malformed.', {
        code: 'embeddings_malformed',
      })
    }
    for (const r of rows) {
      if (!Array.isArray(r.values)) {
        throw new AiError('Embeddings response missing a vector.', {
          code: 'embeddings_malformed',
        })
      }
      out.push(r.values)
    }
  }

  return out
}
