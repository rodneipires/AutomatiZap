import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchMediaAsBase64 } from './media'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('fetchMediaAsBase64', () => {
  it('downloads and base64-encodes a small file', async () => {
    const bytes = Buffer.from('hello world')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null } as unknown as Headers,
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      } as unknown as Response),
    )

    const result = await fetchMediaAsBase64('https://example.com/file.jpg')
    expect(result).toEqual({ base64: bytes.toString('base64') })
  })

  it('returns null when the file exceeds the byte cap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null } as unknown as Headers,
        arrayBuffer: async () => new ArrayBuffer(2000),
      } as unknown as Response),
    )
    const result = await fetchMediaAsBase64('https://example.com/big.pdf', 1000)
    expect(result).toBeNull()
  })

  it('returns null on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: { get: () => null } as unknown as Headers,
        arrayBuffer: async () => new ArrayBuffer(10),
      } as unknown as Response),
    )
    const result = await fetchMediaAsBase64('https://example.com/missing.jpg')
    expect(result).toBeNull()
  })

  it('returns null on a network error instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const result = await fetchMediaAsBase64('https://example.com/file.jpg')
    expect(result).toBeNull()
  })

  it('returns null via the content-length pre-check without reading the body', async () => {
    const arrayBufferSpy = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (name: string) => (name === 'content-length' ? '999999999' : null) },
        arrayBuffer: arrayBufferSpy,
      } as unknown as Response),
    )
    const result = await fetchMediaAsBase64('https://example.com/huge.mp3', 1000)
    expect(result).toBeNull()
    expect(arrayBufferSpy).not.toHaveBeenCalled()
  })
})
