import { extractTextItems, getDocumentProxy, type StructuredTextItem } from 'unpdf'

// ============================================================
// PDF text extraction for the knowledge-base "upload a PDF" flow.
//
// Runs server-side, once, at upload time — the extracted text then
// flows through the exact same ingestDocument()/chunkText() pipeline as
// hand-typed knowledge docs (see knowledge.ts). The PDF itself is never
// stored; only the text survives.
//
// pdf.js (which unpdf wraps) only tracks *line* breaks (`hasEOL`), not
// paragraph breaks — a blank line between two paragraphs in the source
// PDF leaves no trace in the extracted text, it just reads as one more
// line. Left alone, an entire page (or the whole document) collapses
// into a single paragraph, which is exactly what chunkText (chunk.ts)
// uses to decide chunk boundaries — so every FAQ/topic in a PDF would
// land in the same chunk regardless of how the source document was
// formatted. reconstructPageText() below re-derives paragraph breaks
// from each line's vertical position instead: a gap noticeably bigger
// than the surrounding line height means there was blank space in the
// original layout, so we re-insert it as a blank line.
// ============================================================

/** Generous cap on stored/chunked text — bounds chunk/embedding cost on
 *  an accidental multi-hundred-page upload. ~300k chars is well beyond
 *  any realistic FAQ/policy/product doc. */
export const MAX_PDF_TEXT_CHARS = 300_000

/** How much bigger than the surrounding line height a vertical gap must
 *  be to count as a paragraph break rather than a normal line break.
 *  Tuned for single-column body text (the FAQ/policy/product-doc case
 *  this feature targets) — tables or multi-column layouts can throw
 *  this off, same as they'd throw off the raw extraction anyway. */
const PARAGRAPH_GAP_RATIO = 1.6

/**
 * Collapses the irregular whitespace PDF extraction tends to produce
 * (repeated blank lines, trailing spaces per line) before the text
 * becomes a knowledge-base document.
 */
export function normalizePdfText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

interface Line {
  text: string
  /** PDF-space y (origin bottom-left) of the line's first glyph. */
  y: number
  /** Line height, used as the "one normal line" yardstick for the gap
   *  check — falls back to fontSize when PDF.js doesn't report height. */
  size: number
}

/** Groups a page's text items (runs of text, not full lines) into
 *  visual lines using `hasEOL`, then re-inserts blank lines wherever
 *  the vertical gap between two lines exceeds a normal line's height. */
function reconstructPageText(items: StructuredTextItem[]): string {
  const lines: Line[] = []
  let buf = ''
  let y = 0
  let size = 0
  for (const item of items) {
    if (buf === '') {
      y = item.y
      size = item.height || item.fontSize || 0
    }
    buf += item.str
    if (item.hasEOL) {
      lines.push({ text: buf, y, size })
      buf = ''
    }
  }
  if (buf) lines.push({ text: buf, y, size })

  let out = ''
  let prev: Line | null = null
  for (const line of lines) {
    const text = line.text.trim()
    if (!text) continue
    if (prev) {
      const lineHeight = Math.max(prev.size, line.size, 1)
      const gap = Math.abs(prev.y - line.y)
      out += gap > lineHeight * PARAGRAPH_GAP_RATIO ? '\n\n' : '\n'
    }
    out += text
    prev = line
  }
  return out
}

export interface ExtractPdfResult {
  text: string
  truncated: boolean
}

/**
 * Extracts, reconstructs paragraph breaks for, and normalizes text from
 * a PDF buffer.
 */
export async function extractPdfText(data: Uint8Array): Promise<ExtractPdfResult> {
  const pdf = await getDocumentProxy(data)
  const { items: pages } = await extractTextItems(pdf)
  const normalized = normalizePdfText(pages.map(reconstructPageText).join('\n\n'))

  if (normalized.length <= MAX_PDF_TEXT_CHARS) {
    return { text: normalized, truncated: false }
  }
  return { text: normalized.slice(0, MAX_PDF_TEXT_CHARS).trim(), truncated: true }
}
