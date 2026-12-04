/**
 * Real safe margin under Gemini's inline-request payload limit: base64
 * adds ~33% overhead on top of the raw file (~7MB raw → ~9.3MB encoded),
 * and the whole request — prompt + conversation history + file — still
 * has to fit in one call on top of that. Anything bigger is treated the
 * same as an unsupported message type: the caller hands off to a human
 * instead of trying (and failing) to inline it.
 */
export const MULTIMODAL_MAX_BYTES = 7 * 1024 * 1024

/**
 * Download a media file (already hosted on our own Supabase Storage —
 * see the webhook's `verifyAndBuildUrl`) and base64-encode it for a
 * Gemini `inlineData` part. Returns `null` on any failure — non-ok
 * response, over the size cap, a network error, or a timeout — so the
 * caller has one signal ("couldn't do it") to branch on, never a thrown
 * error to catch inside an already-defensive dispatch path.
 *
 * A 15s timeout bounds a hung Storage response so it can't stall the
 * webhook's background processing indefinitely (mirrors the timeout
 * pattern already used for every outbound call in providers/gemini.ts).
 * The content-length pre-check avoids buffering an oversized body into
 * memory just to reject it a moment later — it's a best-effort guard
 * only (a server can omit or lie about content-length), so the byte
 * check after `arrayBuffer()` still stands as the real enforcement.
 */
export async function fetchMediaAsBase64(
  url: string,
  maxBytes: number = MULTIMODAL_MAX_BYTES,
): Promise<{ base64: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const contentLength = res.headers.get('content-length')
    if (contentLength && Number(contentLength) > maxBytes) return null
    const buf = await res.arrayBuffer()
    if (buf.byteLength > maxBytes) return null
    return { base64: Buffer.from(buf).toString('base64') }
  } catch (err) {
    console.error('[ai media] fetchMediaAsBase64 failed:', err)
    return null
  }
}
