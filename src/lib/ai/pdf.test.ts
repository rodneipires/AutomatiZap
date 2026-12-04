import { describe, it, expect, vi } from 'vitest'
import { normalizePdfText, extractPdfText, MAX_PDF_TEXT_CHARS } from './pdf'
import type { StructuredTextItem } from 'unpdf'

vi.mock('unpdf', () => ({
  getDocumentProxy: vi.fn(async (data: Uint8Array) => data),
  extractTextItems: vi.fn(),
}))

/** Minimal fake item — only the fields reconstructPageText reads. */
function item(
  str: string,
  y: number,
  hasEOL: boolean,
  height = 12,
): StructuredTextItem {
  return { str, x: 0, y, width: 0, height, fontSize: height, fontFamily: '', dir: 'ltr', hasEOL }
}

describe('normalizePdfText', () => {
  it('trims trailing spaces per line', () => {
    expect(normalizePdfText('one   \ntwo\t\n')).toBe('one\ntwo')
  })

  it('collapses 3+ blank lines down to a single blank line', () => {
    expect(normalizePdfText('one\n\n\n\n\ntwo')).toBe('one\n\ntwo')
  })

  it('trims leading/trailing whitespace', () => {
    expect(normalizePdfText('  \n hello \n  ')).toBe('hello')
  })
})

describe('extractPdfText', () => {
  it('joins consecutive lines with a normal gap as one paragraph', async () => {
    const { extractTextItems } = await import('unpdf')
    vi.mocked(extractTextItems).mockResolvedValue({
      totalPages: 1,
      items: [
        [
          item('Pergunta: A', 700, true),
          item('Resposta: B', 685, true), // gap 15 <= 12 * 1.6 → same paragraph
        ],
      ],
    } as never)

    const result = await extractPdfText(new Uint8Array())
    expect(result).toEqual({ text: 'Pergunta: A\nResposta: B', truncated: false })
  })

  it('inserts a blank line where the vertical gap is much bigger than a normal line', async () => {
    const { extractTextItems } = await import('unpdf')
    vi.mocked(extractTextItems).mockResolvedValue({
      totalPages: 1,
      items: [
        [
          item('Pergunta: A', 700, true),
          item('Resposta: B', 685, true), // gap 15 → same paragraph
          item('Pergunta: C', 650, true), // gap 35 > 12 * 1.6 → new paragraph
        ],
      ],
    } as never)

    const result = await extractPdfText(new Uint8Array())
    expect(result.text).toBe('Pergunta: A\nResposta: B\n\nPergunta: C')
  })

  it('concatenates multiple items into one line until hasEOL', async () => {
    const { extractTextItems } = await import('unpdf')
    vi.mocked(extractTextItems).mockResolvedValue({
      totalPages: 1,
      items: [[item('Per', 700, false), item('gunta: A', 700, true)]],
    } as never)

    const result = await extractPdfText(new Uint8Array())
    expect(result.text).toBe('Pergunta: A')
  })

  it('truncates and flags text beyond MAX_PDF_TEXT_CHARS', async () => {
    const { extractTextItems } = await import('unpdf')
    const huge = 'x'.repeat(MAX_PDF_TEXT_CHARS + 500)
    vi.mocked(extractTextItems).mockResolvedValue({
      totalPages: 1,
      items: [[item(huge, 700, true)]],
    } as never)

    const result = await extractPdfText(new Uint8Array())
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBe(MAX_PDF_TEXT_CHARS)
  })
})
