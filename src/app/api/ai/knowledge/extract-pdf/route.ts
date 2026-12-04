import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { extractPdfText } from '@/lib/ai/pdf'

/** 15 MB — generous for a knowledge-base document; bounds extraction
 *  CPU/memory on the single-instance VPS this app deploys to. */
const MAX_PDF_BYTES = 15 * 1024 * 1024

/** `%PDF-` — checked against the file's own bytes rather than trusting
 *  the browser-supplied `Content-Type`/filename. */
const PDF_MAGIC = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])

function isPdf(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC.length) return false
  return PDF_MAGIC.every((b, i) => bytes[i] === b)
}

function bad(code: string, error: string) {
  return NextResponse.json({ error, code }, { status: 400 })
}

/**
 * POST /api/ai/knowledge/extract-pdf  (admin+)
 *
 * Extracts text from an uploaded PDF and hands it back for the admin to
 * review/edit before saving — it never writes to the database. The
 * saved document goes through the normal POST /api/ai/knowledge, same
 * as a hand-typed one, so ingestion/indexing is unchanged.
 */
export async function POST(request: Request) {
  try {
    const { userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-extract:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    if (!file || !(file instanceof Blob)) {
      return bad('invalid_type', 'file is required')
    }
    if (file.size > MAX_PDF_BYTES) {
      return bad('too_large', 'PDF exceeds the 15 MB limit')
    }

    const buffer = new Uint8Array(await file.arrayBuffer())
    if (!isPdf(buffer)) {
      return bad('invalid_type', 'Uploaded file is not a PDF')
    }

    let text: string
    let truncated: boolean
    try {
      ;({ text, truncated } = await extractPdfText(buffer))
    } catch (err) {
      console.error('[ai/knowledge/extract-pdf] extraction error:', err)
      return bad('failed', 'Failed to process the PDF')
    }

    if (text.trim().length < 20) {
      return bad(
        'no_text',
        'Could not extract text from this PDF — it may be a scanned image with no text layer',
      )
    }

    const filename = 'name' in file && typeof file.name === 'string' ? file.name : 'document.pdf'
    const title = filename.replace(/\.pdf$/i, '').trim() || 'Untitled'

    return NextResponse.json({ title, content: text, truncated })
  } catch (err) {
    return toErrorResponse(err)
  }
}
