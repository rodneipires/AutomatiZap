import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  retrieveKnowledgeForTopics: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  dispatchConversationAssigned: vi.fn(),
  fetchMediaAsBase64: vi.fn(),
  transcribeMedia: vi.fn(),
  checkRateLimit: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    updatePayload: null as Record<string, unknown> | null,
    transcriptUpdatePayload: null as Record<string, unknown> | null,
    rpcCalls: [] as { name: string; args: unknown }[],
    latestMessage: [] as Record<string, unknown>[],
  },
}))

vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./knowledge', () => ({
  retrieveKnowledge: h.retrieveKnowledge,
  retrieveKnowledgeForTopics: h.retrieveKnowledgeForTopics,
}))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.engineSendText }))
vi.mock('@/lib/conversations/assign', () => ({
  dispatchConversationAssigned: h.dispatchConversationAssigned,
}))
vi.mock('./media', () => ({ fetchMediaAsBase64: h.fetchMediaAsBase64 }))
vi.mock('./transcribe', () => ({ transcribeMedia: h.transcribeMedia }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: h.checkRateLimit,
  RATE_LIMITS: {
    aiAutoReplyAccount: { limit: 30, windowMs: 60_000 },
    aiGlobal: { limit: 300, windowMs: 60_000 },
  },
}))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      if (table === 'messages') {
        // .select().eq('id', messageId).maybeSingle() → the triggering message
        // .update({ ai_transcript }).eq('id', messageId) → persisting the transcript
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: () =>
            Promise.resolve({ data: h.state.latestMessage[0] ?? null, error: null }),
          update: (payload: Record<string, unknown>) => {
            h.state.transcriptUpdatePayload = payload
            return { eq: () => Promise.resolve({ error: null }) }
          },
        }
        return chain
      }
      // conversations
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: h.state.conv, error: null }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = payload
          return { eq: () => Promise.resolve({ error: null }) }
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  messageId: 'msg-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    model: 'gemini-3.5-flash-lite',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    ...overrides,
  }
}

beforeEach(() => {
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.autoResponders = []
  h.state.claim = true
  h.state.updatePayload = null
  h.state.transcriptUpdatePayload = null
  h.state.rpcCalls = []
  h.dispatchConversationAssigned.mockClear()
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.retrieveKnowledge.mockResolvedValue([])
  h.retrieveKnowledgeForTopics.mockResolvedValue([])
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
  h.state.latestMessage = [{ content_type: 'text', content_text: 'hi', media_url: null, media_mime_type: null }]
  h.fetchMediaAsBase64.mockResolvedValue({ base64: 'ZmFrZQ==' })
  h.transcribeMedia.mockResolvedValue({ text: 'default transcribed text', usage: null })
  h.checkRateLimit.mockReturnValue({ success: true })
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot',
        args: { conversation_id: 'conv-1', max_replies: 3 },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveKnowledge.mockResolvedValue(['Returns accepted within 30 days.'])
    await dispatchInboundToAiReply(ARGS)
    expect(h.retrieveKnowledge).toHaveBeenCalled()
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('does not send when the atomic slot claim loses the race, and hands off instead of going silent', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('hands off instead of silently stopping when the per-conversation cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled() // no LLM call wasted once capped
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'A IA transferiu a conversa',
    )
  })

  it('hands off (does not silently skip) when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    h.state.latestMessage = []
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'A IA transferiu a conversa',
    )
    // No handoff target configured → conversation left unassigned.
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
    // Nobody was assigned, so nothing to dispatch conversation_assigned for.
    expect(h.dispatchConversationAssigned).not.toHaveBeenCalled()
  })

  it('routes to the configured handoff agent on handoff and dispatches conversation_assigned', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.dispatchConversationAssigned).toHaveBeenCalledWith({
      accountId: 'acct-1',
      contactId: 'contact-1',
      agentId: 'agent-7',
    })
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
  })
})

describe('dispatchInboundToAiReply — media transcription', () => {
  it('transcribes a captionless photo and replies off the transcribed text', async () => {
    h.state.latestMessage = [
      { content_type: 'image', content_text: null, media_url: 'https://x/img.jpg', media_mime_type: 'image/jpeg' },
    ]
    h.buildConversationContext.mockResolvedValue([]) // media isn't in text history yet
    h.transcribeMedia.mockResolvedValue({ text: 'a red sneaker', usage: null })
    await dispatchInboundToAiReply(ARGS)

    expect(h.fetchMediaAsBase64).toHaveBeenCalledWith('https://x/img.jpg')
    expect(h.transcribeMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        contentType: 'image',
        mimeType: 'image/jpeg',
        base64: 'ZmFrZQ==',
        caption: null,
      }),
    )
    expect(h.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ role: 'user', content: 'a red sneaker' }] }),
    )
    expect(h.state.transcriptUpdatePayload).toEqual({ ai_transcript: 'a red sneaker' })
    expect(h.engineSendText).toHaveBeenCalled()
    // No caption to dilute the query — the ordinary single-query path.
    expect(h.retrieveKnowledgeForTopics).not.toHaveBeenCalled()
    expect(h.retrieveKnowledge).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'a red sneaker',
    )
  })

  it('transcribes audio the same way', async () => {
    h.state.latestMessage = [
      { content_type: 'audio', content_text: null, media_url: 'https://x/voice.ogg', media_mime_type: 'audio/ogg' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    h.transcribeMedia.mockResolvedValue({ text: 'qual o valor do produto', usage: null })
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: 'audio', mimeType: 'audio/ogg' }),
    )
    expect(h.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ role: 'user', content: 'qual o valor do produto' }] }),
    )
    expect(h.engineSendText).toHaveBeenCalled()
  })

  it('transcribes a PDF document, folding a real caption in', async () => {
    h.state.latestMessage = [
      { content_type: 'document', content_text: 'e tem em outra cor?', media_url: 'https://x/doc.pdf', media_mime_type: 'application/pdf' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    h.transcribeMedia.mockResolvedValue({ text: 'contrato de prestação de serviço...', usage: null })
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: 'document', mimeType: 'application/pdf', caption: 'e tem em outra cor?' }),
    )
    expect(h.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: 'user', content: 'e tem em outra cor?\n\ncontrato de prestação de serviço...' }],
      }),
    )
    // Captioned media: query the caption and the transcribed content as
    // two separate topics, not one glued-together blob (see below for
    // why — a combined query dilutes both the lexical AND-match and the
    // semantic embedding badly enough to miss an answer either half
    // would have found on its own).
    expect(h.retrieveKnowledge).not.toHaveBeenCalled()
    expect(h.retrieveKnowledgeForTopics).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      ['e tem em outra cor?', 'contrato de prestação de serviço...'],
    )
  })

  it('transcribes a PDF sent with only its filename (no real caption) — never folds the filename in', async () => {
    // WhatsApp always sends *something* as a document's content_text —
    // the customer's own typed caption if there is one, else the file's
    // own name. The webhook already collapses `caption || filename`
    // before this point, so a bare filename (ending in .pdf, since a
    // typed caption essentially never does) is the only signal left to
    // tell the two apart. Confirmed live: without this, the filename was
    // getting folded into the transcript and diluting the knowledge-base
    // search exactly like a real caption would.
    h.state.latestMessage = [
      { content_type: 'document', content_text: 'pergunta.pdf', media_url: 'https://x/doc.pdf', media_mime_type: 'application/pdf' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    h.transcribeMedia.mockResolvedValue({ text: 'vocês tem suporte?', usage: null })
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: 'document', mimeType: 'application/pdf', caption: null }),
    )
    expect(h.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ role: 'user', content: 'vocês tem suporte?' }] }),
    )
    expect(h.state.transcriptUpdatePayload).toEqual({ ai_transcript: 'vocês tem suporte?' })
    // No real caption → the ordinary single-query path, not the per-topic one.
    expect(h.retrieveKnowledgeForTopics).not.toHaveBeenCalled()
    expect(h.retrieveKnowledge).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'vocês tem suporte?',
    )
  })

  it('queries the knowledge base once per topic (not one diluted combined query) when captioned media covers two distinct questions', async () => {
    // Reproduces a bug seen live: a photo whose own content asks "vocês
    // tem garantia?" (answered correctly when sent without a caption)
    // stopped being answered at all once a caption asking something else
    // ("tem suporte também?") was glued onto the same query text — the
    // combined query matched neither knowledge-base entry, even though
    // both existed individually.
    h.state.latestMessage = [
      { content_type: 'image', content_text: 'tem suporte também?', media_url: 'https://x/img.jpg', media_mime_type: 'image/jpeg' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    h.transcribeMedia.mockResolvedValue({ text: 'vocês tem garantia?', usage: null })
    h.retrieveKnowledgeForTopics.mockResolvedValue(['Garantia: sim, de 7 dias.'])
    await dispatchInboundToAiReply(ARGS)

    expect(h.retrieveKnowledge).not.toHaveBeenCalled()
    expect(h.retrieveKnowledgeForTopics).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      ['tem suporte também?', 'vocês tem garantia?'],
    )
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Garantia: sim, de 7 dias.')
  })

  it('does NOT transcribe a non-PDF document — hands off instead', async () => {
    h.state.latestMessage = [
      { content_type: 'document', content_text: 'planilha.xlsx', media_url: 'https://x/doc.xlsx', media_mime_type: 'application/vnd.ms-excel' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)

    expect(h.fetchMediaAsBase64).not.toHaveBeenCalled()
    expect(h.transcribeMedia).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain('Motivo:')
  })

  it('hands off on video instead of going silent', async () => {
    h.state.latestMessage = [
      { content_type: 'video', content_text: null, media_url: 'https://x/clip.mp4', media_mime_type: 'video/mp4' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain('vídeo')
  })

  it('still hands off on an unsupported message type even when the account is rate-limited', async () => {
    // The unsupported-type handoff path costs zero Gemini calls, so it
    // must never be blocked by the rate limiter — only the two real
    // Gemini calls (transcribeMedia, generateReply) are gated. Before the
    // fix, a single shared rate-limit check ran ahead of this branch and
    // turned a rate-limited account's video message into a silent no-op.
    h.checkRateLimit.mockReturnValue({ success: false })
    h.state.latestMessage = [
      { content_type: 'video', content_text: null, media_url: 'https://x/clip.mp4', media_mime_type: 'video/mp4' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })

  it('hands off with a size-specific reason when the file is too large to fetch', async () => {
    h.state.latestMessage = [
      { content_type: 'image', content_text: null, media_url: 'https://x/huge.jpg', media_mime_type: 'image/jpeg' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    h.fetchMediaAsBase64.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)

    expect(h.transcribeMedia).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.state.updatePayload?.ai_handoff_summary).toContain('grande demais')
  })

  it('hands off, without quoting stale history, when transcription itself fails', async () => {
    h.state.latestMessage = [
      { content_type: 'audio', content_text: null, media_url: 'https://x/voice.ogg', media_mime_type: 'audio/ogg' },
    ]
    // Old, unrelated text still sitting in history — must never be quoted
    // in the handoff note (this is the production bug the redesign fixes).
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'Show!' }])
    h.transcribeMedia.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)

    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.state.transcriptUpdatePayload).toBeNull()
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'não foi possível processar o conteúdo',
    )
    expect(h.state.updatePayload?.ai_handoff_summary).not.toContain('Show!')
  })

  it('hands off (does not silently return) when there is neither text history nor an understandable current message', async () => {
    h.state.latestMessage = [
      { content_type: 'video', content_text: null, media_url: 'https://x/clip.mp4', media_mime_type: 'video/mp4' },
    ]
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)

    // Previously this whole scenario (no text messages at all) returned
    // silently. It must now hand off instead.
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })

  it('replies normally off plain text history when the latest message is text (unchanged behavior)', async () => {
    h.state.latestMessage = [
      { content_type: 'text', content_text: 'oi tudo bem?', media_url: null, media_mime_type: null },
    ]
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'oi tudo bem?' }])
    await dispatchInboundToAiReply(ARGS)

    expect(h.fetchMediaAsBase64).not.toHaveBeenCalled()
    expect(h.transcribeMedia).not.toHaveBeenCalled()
    expect(h.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ role: 'user', content: 'oi tudo bem?' }] }),
    )
  })

  it('quotes the transcript, not stale history, when the model hands off on a transcribed message', async () => {
    h.state.latestMessage = [
      { content_type: 'audio', content_text: null, media_url: 'https://x/v.ogg', media_mime_type: 'audio/ogg' },
    ]
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'Show!' }])
    h.transcribeMedia.mockResolvedValue({ text: 'qual o valor do produto', usage: null })
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)

    expect(h.state.updatePayload?.ai_handoff_summary).toContain('qual o valor do produto')
    expect(h.state.updatePayload?.ai_handoff_summary).not.toContain('Show!')
  })
})
