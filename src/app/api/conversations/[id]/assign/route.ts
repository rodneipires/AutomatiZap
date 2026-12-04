import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { assignConversationAndDispatch } from '@/lib/conversations/assign'

type Params = { params: Promise<{ id: string }> }

/**
 * POST /api/conversations/[id]/assign  (agent+)
 *
 * Manual "Atribuir" picker in the inbox — previously a bare client-side
 * `.update()`, which meant assigning a conversation this way never fired
 * the `conversation_assigned` automation trigger (that needs a server
 * call: it can run WhatsApp sends / an LLM call, neither available in
 * the browser). Every other assignment site (AI takeover, AI handoff,
 * automations' own "Atribuir conversa" action, the Flows handoff node)
 * already goes through a server path — this route brings the manual
 * picker in line with them.
 *
 * Body: { agent_id: string | null } — null unassigns; only a non-null
 * assignment dispatches conversation_assigned (there's no "unassigned"
 * trigger to fire).
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`conversation-assign:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id: conversationId } = await params
    const body = await request.json().catch(() => null)
    if (!body || (body.agent_id !== null && typeof body.agent_id !== 'string')) {
      return NextResponse.json(
        { error: 'agent_id (string or null) is required' },
        { status: 400 },
      )
    }
    const agentId = body.agent_id as string | null

    // Confirm the conversation is in the caller's account before writing.
    const { data: conv, error: convErr } = await supabase
      .from('conversations')
      .select('id, contact_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (convErr) {
      console.error('[conversations/assign] conversation lookup error:', convErr)
      return NextResponse.json(
        { error: 'Failed to load conversation' },
        { status: 500 },
      )
    }
    if (!conv) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (agentId === null) {
      const { error: upErr } = await supabase
        .from('conversations')
        .update({ assigned_agent_id: null })
        .eq('id', conversationId)
        .eq('account_id', accountId)
      if (upErr) {
        console.error('[conversations/assign] update error:', upErr)
        return NextResponse.json(
          { error: 'Failed to update conversation' },
          { status: 500 },
        )
      }
      return NextResponse.json({ success: true, agent_id: null })
    }

    if (!conv.contact_id) {
      return NextResponse.json(
        { error: 'Conversation has no contact to assign against' },
        { status: 400 },
      )
    }

    await assignConversationAndDispatch({
      db: supabase,
      accountId,
      conversationId,
      contactId: conv.contact_id,
      agentId,
    })

    return NextResponse.json({ success: true, agent_id: agentId })
  } catch (err) {
    return toErrorResponse(err)
  }
}
