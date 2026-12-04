import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConversationContext } from './context'

/** Minimal fake matching the query chain in buildConversationContext:
 *  from().select().eq().or().order().limit() → { data, error }. */
function fakeDb(rows: unknown[]): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    or: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: rows, error: null }),
  }
  return chain as unknown as SupabaseClient
}

describe('buildConversationContext', () => {
  it('maps sender_type to role and returns chronological order', async () => {
    // DB returns newest-first (created_at DESC); the fn reverses it.
    const rows = [
      { sender_type: 'customer', content_type: 'text', content_text: 'third', ai_transcript: null },
      { sender_type: 'agent', content_type: 'text', content_text: 'second', ai_transcript: null },
      { sender_type: 'customer', content_type: 'text', content_text: 'first', ai_transcript: null },
    ]
    const out = await buildConversationContext(fakeDb(rows), 'conv-1')
    expect(out).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ])
  })

  it('treats bot messages as assistant', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'bot', content_type: 'text', content_text: 'auto reply', ai_transcript: null },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'assistant', content: 'auto reply' }])
  })

  it('drops empty / whitespace-only messages', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_type: 'text', content_text: '   ', ai_transcript: null },
        { sender_type: 'customer', content_type: 'text', content_text: null, ai_transcript: null },
        { sender_type: 'customer', content_type: 'text', content_text: 'real', ai_transcript: null },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'user', content: 'real' }])
  })

  it('includes a transcribed media message, using the transcript as its text', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_type: 'image', content_text: null, ai_transcript: 'a red sneaker' },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'user', content: 'a red sneaker' }])
  })

  it('excludes a media message with no transcript (never processed, or transcription failed)', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_type: 'image', content_text: null, ai_transcript: null },
      ]),
      'conv-1',
    )
    expect(out).toEqual([])
  })

  it('ignores content_text on a media row even when present — that field is the inbox UI caption, not the AI transcript', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_type: 'image', content_text: 'legenda da foto', ai_transcript: null },
      ]),
      'conv-1',
    )
    expect(out).toEqual([])
  })
})
