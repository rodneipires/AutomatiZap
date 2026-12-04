import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { generateReply } from '@/lib/ai/generate'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { latestUserMessage } from '@/lib/ai/query'
import { AiError, type ChatMessage } from '@/lib/ai/types'
import { buildCalendarInstructions, buildCalendarTools } from '@/lib/ai/calendar-tools'
import { loadCalendarConfig } from '@/lib/calendar/service'

// Keep the tested transcript bounded, mirroring the live context window.
const MAX_TURNS = 20

/**
 * POST /api/ai/playground  (agent+)
 *
 * Test-chat with the account's agent WITHOUT touching WhatsApp. Runs the
 * exact same path the auto-reply bot uses — knowledge-base retrieval +
 * `auto_reply` system prompt + the configured provider — so what you see
 * here is what a real customer would get. Reads the config even when the
 * master switch is off (requireActive:false) so you can try it before
 * going live. Stateless: the client sends the running transcript each turn.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-playground:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    // App-wide ceiling — one Gemini key for every account now.
    const globalLimit = checkRateLimit('ai-global', RATE_LIMITS.aiGlobal)
    if (!globalLimit.success) return rateLimitResponse(globalLimit)

    const body = await request.json().catch(() => null)
    const rawMessages = Array.isArray(body?.messages) ? body.messages : null
    if (!rawMessages) {
      return NextResponse.json({ error: 'messages is required' }, { status: 400 })
    }

    const messages: ChatMessage[] = rawMessages
      .filter(
        (m: unknown): m is ChatMessage =>
          !!m &&
          typeof m === 'object' &&
          ((m as ChatMessage).role === 'user' ||
            (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string' &&
          (m as ChatMessage).content.trim().length > 0,
      )
      // Strip any client-supplied `attachment` — this route was never asked
      // to support multimodal input; only auto-reply.ts's own internal
      // current-turn construction should ever set that field.
      .map((m: ChatMessage) => ({ role: m.role, content: m.content }))
      .slice(-MAX_TURNS)

    if (messages.length === 0) {
      return NextResponse.json(
        { error: 'Send a message to test the agent.' },
        { status: 400 },
      )
    }

    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/playground] loadAiConfig error:', err)
      throw new AiError('Could not load the agent configuration.', {
        code: 'config_load_failed',
        status: 500,
      })
    })
    if (!config) {
      return NextResponse.json(
        {
          error: 'No agent configured yet. Set it up in Setup.',
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    const knowledge = await retrieveKnowledge(
      supabase,
      accountId,
      latestUserMessage(messages),
    )
    // Same calendar tools as the real agent, in dry-run: reads the real
    // calendar (through the user's own RLS) but never writes.
    const calendar = await loadCalendarConfig(supabase, accountId)
    const tools = calendar.aiBookingEnabled
      ? buildCalendarTools({
          db: supabase,
          accountId,
          contactId: null,
          conversationId: null,
          contactLabel: 'Playground',
          config: calendar,
          dryRun: true,
        })
      : undefined
    const toolInstructions = calendar.aiBookingEnabled
      ? buildCalendarInstructions(calendar, new Date())
      : undefined

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
      toolInstructions,
    })

    const { text, handoff } = await generateReply({ config, systemPrompt, messages, tools })
    return NextResponse.json({ reply: text, handoff })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
