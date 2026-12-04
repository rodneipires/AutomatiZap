import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'

const h = vi.hoisted(() => ({ generateGemini: vi.fn() }))
vi.mock('./providers/gemini', () => ({ generateGemini: h.generateGemini }))

import { transcribeMedia } from './transcribe'

function aiConfig(): AiConfig {
  return {
    model: 'gemini-3.5-flash-lite',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
  }
}

beforeEach(() => {
  h.generateGemini.mockReset()
})

describe('transcribeMedia', () => {
  it('transcribes audio with the audio-specific instruction', async () => {
    h.generateGemini.mockResolvedValue({ text: 'quanto custa o produto', usage: null })
    const result = await transcribeMedia({
      config: aiConfig(),
      contentType: 'audio',
      mimeType: 'audio/ogg',
      base64: 'ZmFrZQ==',
      caption: null,
    })
    expect(result).toEqual({ text: 'quanto custa o produto', usage: null })
    const call = h.generateGemini.mock.calls[0][0]
    expect(call.systemPrompt).toContain('Transcribe literally')
    expect(call.messages).toEqual([
      { role: 'user', content: '', attachment: { mimeType: 'audio/ogg', base64: 'ZmFrZQ==' } },
    ])
    expect(call.model).toBe('gemini-3.5-flash-lite')
    expect(call.apiKey).toBe(process.env.GEMINI_API_KEY)
  })

  it('describes images with the image-specific instruction', async () => {
    h.generateGemini.mockResolvedValue({ text: 'a red sneaker', usage: null })
    const result = await transcribeMedia({
      config: aiConfig(),
      contentType: 'image',
      mimeType: 'image/jpeg',
      base64: 'ZmFrZQ==',
      caption: null,
    })
    expect(result?.text).toBe('a red sneaker')
    expect(h.generateGemini.mock.calls[0][0].systemPrompt).toContain('Describe this image')
  })

  it('extracts text from PDFs with the document-specific instruction', async () => {
    h.generateGemini.mockResolvedValue({ text: 'contract terms...', usage: null })
    const result = await transcribeMedia({
      config: aiConfig(),
      contentType: 'document',
      mimeType: 'application/pdf',
      base64: 'ZmFrZQ==',
      caption: null,
    })
    expect(result?.text).toBe('contract terms...')
    expect(h.generateGemini.mock.calls[0][0].systemPrompt).toContain('Extract the relevant text')
  })

  it('folds the customer caption into the system prompt', async () => {
    h.generateGemini.mockResolvedValue({ text: 'a red sneaker, is it available in blue', usage: null })
    await transcribeMedia({
      config: aiConfig(),
      contentType: 'image',
      mimeType: 'image/jpeg',
      base64: 'ZmFrZQ==',
      caption: 'tem em azul?',
    })
    expect(h.generateGemini.mock.calls[0][0].systemPrompt).toContain('tem em azul?')
  })

  it('passes usage through when the provider reports it', async () => {
    h.generateGemini.mockResolvedValue({
      text: 'ok',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    })
    const result = await transcribeMedia({
      config: aiConfig(),
      contentType: 'audio',
      mimeType: 'audio/ogg',
      base64: 'ZmFrZQ==',
      caption: null,
    })
    expect(result?.usage).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 })
  })

  it('returns null instead of throwing when the provider call fails', async () => {
    h.generateGemini.mockRejectedValue(new Error('network down'))
    const result = await transcribeMedia({
      config: aiConfig(),
      contentType: 'audio',
      mimeType: 'audio/ogg',
      base64: 'ZmFrZQ==',
      caption: null,
    })
    expect(result).toBeNull()
  })
})
