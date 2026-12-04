import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { embedTexts, toVectorLiteral } from './embeddings'
import { AiError } from './types'

function okEmbeddings(count: number): Response {
  const embeddings = Array.from({ length: count }, (_, i) => ({ values: [i, i + 0.5] }))
  return {
    ok: true,
    status: 200,
    json: async () => ({ embeddings }),
  } as unknown as Response
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
afterEach(() => vi.unstubAllGlobals())

describe('toVectorLiteral', () => {
  it('formats a pgvector literal', () => {
    expect(toVectorLiteral([0.1, 0.2, 0.3])).toBe('[0.1,0.2,0.3]')
  })
})

describe('embedTexts', () => {
  it('returns [] and makes no request for empty input', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await embedTexts('gm-x', [])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('embeds a single batch and sends the key', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).requests.length
      return okEmbeddings(n)
    })
    vi.stubGlobal('fetch', fetchMock)

    const out = await embedTexts('gm-x', ['a', 'b', 'c'])
    expect(out).toHaveLength(3)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('generativelanguage.googleapis.com')
    expect(url).toContain('batchEmbedContents')
    expect(
      (opts as unknown as { headers: Record<string, string> }).headers['x-goog-api-key'],
    ).toBe('gm-x')
    const body = JSON.parse((opts as unknown as { body: string }).body)
    expect(body.requests[0].output_dimensionality).toBe(1536)
  })

  it('splits large inputs into multiple batches', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).requests.length
      return okEmbeddings(n)
    })
    vi.stubGlobal('fetch', fetchMock)

    const inputs = Array.from({ length: 100 }, (_, i) => `t${i}`)
    const out = await embedTexts('gm-x', inputs)
    expect(out).toHaveLength(100)
    expect(fetchMock).toHaveBeenCalledTimes(2) // 96 + 4
  })

  it('preserves input order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: { body: string }) => {
        const n = JSON.parse(opts.body).requests.length
        return okEmbeddings(n)
      }),
    )
    const out = await embedTexts('gm-x', ['a', 'b', 'c'])
    expect(out[0]).toEqual([0, 0.5])
    expect(out[2]).toEqual([2, 2.5])
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: 'API key not valid' } }),
      } as unknown as Response),
    )
    await expect(embedTexts('gm-x', ['a'])).rejects.toMatchObject({
      code: 'invalid_key',
    })
  })

  it('throws on a malformed response (count mismatch)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ embeddings: [] }),
      } as unknown as Response),
    )
    await expect(embedTexts('gm-x', ['a', 'b'])).rejects.toBeInstanceOf(AiError)
  })

  it('throws when a result is missing its vector', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ embeddings: [{ values: [0.1] }, {}] }),
      } as unknown as Response),
    )
    await expect(embedTexts('gm-x', ['a', 'b'])).rejects.toBeInstanceOf(AiError)
  })
})
