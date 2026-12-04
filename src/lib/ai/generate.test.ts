import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateReply, parseGeneration } from './generate'
import { AiError, type AiConfig } from './types'

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    model: 'gemini-3.5-flash-lite',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    ...overrides,
  }
}

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('parseGeneration', () => {
  it('returns text with no handoff', () => {
    expect(parseGeneration('Hello there')).toEqual({
      text: 'Hello there',
      handoff: false,
      usage: null,
    })
  })

  it('detects + strips the handoff sentinel', () => {
    expect(parseGeneration('[[HANDOFF]]')).toEqual({
      text: '',
      handoff: true,
      usage: null,
    })
    expect(parseGeneration('Let me get a human [[HANDOFF]]')).toEqual({
      text: 'Let me get a human',
      handoff: true,
      usage: null,
    })
  })

  it('passes usage straight through', () => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    expect(parseGeneration('Hi', usage)).toEqual({
      text: 'Hi',
      handoff: false,
      usage,
    })
  })
})

describe('generateReply — Gemini', () => {
  it('calls the generateContent endpoint and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        candidates: [{ content: { parts: [{ text: 'Sure — happy to help!' }] } }],
        usageMetadata: {
          promptTokenCount: 42,
          candidatesTokenCount: 8,
          totalTokenCount: 50,
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res).toEqual({
      text: 'Sure — happy to help!',
      handoff: false,
      usage: { promptTokens: 42, completionTokens: 8, totalTokens: 50 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('generativelanguage.googleapis.com')
    expect(url).toContain('gemini-3.5-flash-lite')
    expect(opts.headers['x-goog-api-key']).toBe('test-gemini-api-key')
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'API key not valid' } }),
      ),
    )

    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_key', status: 401 })
  })

  it('throws on an empty completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ candidates: [{ content: { parts: [{ text: '' }] } }] }),
      ),
    )
    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(AiError)
  })

  it('detects handoff in the model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({
          candidates: [{ content: { parts: [{ text: '[[HANDOFF]]' }] } }],
        }),
      ),
    )
    const res = await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'I want to speak to a person' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('remaps assistant → model and drops a leading model turn', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.contents).toHaveLength(1)
    expect(body.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Hi' }] })
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'sys' }] })
  })

  it('includes an inlineData part when the current turn carries an attachment', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [
        {
          role: 'user',
          content: '',
          attachment: { mimeType: 'image/jpeg', base64: 'ZmFrZS1pbWFnZQ==' },
        },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/jpeg', data: 'ZmFrZS1pbWFnZQ==' } },
    ])
  })

  it('keeps both the text part and the inlineData part when there is a caption', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [
        {
          role: 'user',
          content: 'olha essa foto',
          attachment: { mimeType: 'image/png', base64: 'YWJj' },
        },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.contents[0].parts).toEqual([
      { text: 'olha essa foto' },
      { inlineData: { mimeType: 'image/png', data: 'YWJj' } },
    ])
  })

  it('does not drop the attachment when merged with a preceding same-role turn', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    // Two consecutive customer turns (no bot reply between them yet) —
    // mergeConsecutive collapses these into one turn. The attachment,
    // which only ever sits on the last (current) turn, must survive.
    await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'oi' },
        {
          role: 'user',
          content: '',
          attachment: { mimeType: 'audio/ogg', base64: 'YXVkaW8=' },
        },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.contents).toHaveLength(1)
    expect(body.contents[0].parts).toContainEqual({
      inlineData: { mimeType: 'audio/ogg', data: 'YXVkaW8=' },
    })
  })
})
