import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge, retrieveKnowledgeForTopics } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary } from './handoff'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import { engineSendText } from '@/lib/flows/meta-send'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { dispatchConversationAssigned } from '@/lib/conversations/assign'
import { fetchMediaAsBase64 } from './media'
import { transcribeMedia } from './transcribe'
import type { AiConfig, ChatMessage } from './types'
import type { AiTool } from './tools'
import { buildCalendarInstructions, buildCalendarTools } from './calendar-tools'
import { loadCalendarConfig } from '@/lib/calendar/service'

/**
 * Pause auto-reply on this thread and hand it to a human — used both
 * when the model itself bails (can't/shouldn't answer) and when the
 * per-conversation reply cap is reached. Without this, hitting the cap
 * looked identical to the bot just having nothing to say: the banner
 * kept claiming "AI is replying automatically" while the customer typed
 * into a thread nobody was watching (no pause flag, no summary, no
 * assignment).
 */
async function markHandoff(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  conversationId: string,
  contactId: string,
  config: AiConfig,
  currentAssigneeId: string | null,
  messages: ChatMessage[],
  replyCount: number,
  unsupportedReason?: string,
): Promise<void> {
  const summary = buildHandoffSummary({ messages, replyCount, unsupportedReason })
  const update: Record<string, unknown> = {
    ai_autoreply_disabled: true,
    ai_handoff_summary: summary,
  }
  // Only set the assignee when a target is configured AND the thread
  // isn't already owned — never stomp an existing human assignment.
  const willAssign = Boolean(config.handoffAgentId && !currentAssigneeId)
  if (willAssign) {
    update.assigned_agent_id = config.handoffAgentId
  }
  await db.from('conversations').update(update).eq('id', conversationId)

  // Fire conversation_assigned only when this call actually assigned
  // someone — not on every handoff (most are left in the shared queue).
  if (willAssign && config.handoffAgentId) {
    await dispatchConversationAssigned({
      accountId,
      contactId,
      agentId: config.handoffAgentId,
    })
  }
}

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** The just-inserted customer message this dispatch is reacting to.
   *  Used to fetch the exact triggering row (see `fetchMessageById`)
   *  instead of re-deriving "latest" by timestamp, which could race
   *  when messages arrive close together. */
  messageId: string
}

interface LatestCustomerMessage {
  content_type: string
  content_text: string | null
  media_url: string | null
  media_mime_type: string | null
}

/**
 * The exact message that triggered this dispatch, fetched by id (passed
 * in from the webhook, which just inserted it). Fetching by primary key
 * — not "latest by timestamp" — avoids a race when two messages from the
 * same conversation arrive close together and both dispatches would
 * otherwise see the same "latest" row (double-fetching/double-billing one
 * transcription, or missing the other entirely). `buildConversationContext`
 * can't be used for this — it only returns content_type='text' rows plus
 * any media rows that already have `ai_transcript` set, so THIS dispatch's
 * own media message (not yet transcribed) is invisible to it.
 */
async function fetchMessageById(
  db: ReturnType<typeof supabaseAdmin>,
  messageId: string,
): Promise<LatestCustomerMessage | null> {
  const { data, error } = await db
    .from('messages')
    .select('content_type, content_text, media_url, media_mime_type')
    .eq('id', messageId)
    .maybeSingle()
  if (error) {
    console.error('[ai auto-reply] fetchMessageById failed:', error)
    return null
  }
  return (data as LatestCustomerMessage | null) ?? null
}

/** PT reason shown on the internal handoff note — see buildHandoffSummary. */
function describeUnsupportedMessage(contentType: string): string {
  switch (contentType) {
    case 'video':
      return 'o cliente enviou um vídeo, que a IA ainda não consegue entender'
    case 'document':
      return 'o cliente enviou um documento que não é PDF, que a IA ainda não consegue entender'
    case 'location':
      return 'o cliente compartilhou uma localização'
    case 'interactive':
      return 'o cliente enviou uma resposta interativa sem texto'
    case 'template':
      return 'o cliente enviou uma mensagem de modelo'
    default:
      return 'o cliente enviou um tipo de mensagem que a IA ainda não consegue entender'
  }
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const { accountId, conversationId, contactId, configOwnerUserId, messageId } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    if (conv.assigned_agent_id) return // a human owns this thread
    if (conv.ai_autoreply_disabled) return // handed off / turned off here
    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound). Reaching the cap
    // is a handoff, not a silent stop — otherwise the bot goes quiet
    // while the banner still claims it's active and no human is ever
    // notified.
    if (conv.ai_reply_count >= config.autoReplyMaxPerConversation) {
      // At/over cap → always hand off, even with zero text history:
      // buildHandoffSummary degrades gracefully to just the base note.
      // Going silent here left the "AI is replying" banner stuck on
      // forever with nobody ever notified.
      const messages = await buildConversationContext(db, conversationId)
      await markHandoff(
        db,
        accountId,
        conversationId,
        contactId,
        config,
        conv.assigned_agent_id,
        messages,
        conv.ai_reply_count,
      )
      return
    }

    const history = await buildConversationContext(db, conversationId)
    const latest = await fetchMessageById(db, messageId)

    let messages = history
    let unsupportedReason: string | undefined
    // Set only when the current turn glues together distinct topics (a
    // caption plus separately transcribed media content) — see the
    // knowledge-base query below, which needs one focused search per
    // topic instead of a single diluted one.
    let ragTopics: string[] | undefined

    if (latest && latest.content_type !== 'text') {
      // Not in `history` (buildConversationContext is text-only, plus any
      // already-transcribed media) — this branch is what turns THIS
      // dispatch's media into text for the first time.
      const isPdf = latest.content_type === 'document' && latest.media_mime_type === 'application/pdf'
      const understandable = latest.content_type === 'image' || latest.content_type === 'audio' || isPdf

      if (understandable) {
        if (!latest.media_url) {
          // Both Storage persistence and the Meta-proxy fallback failed
          // upstream — the AI *would* understand this type, the file just
          // isn't retrievable. Distinct from describeUnsupportedMessage,
          // whose copy would falsely claim the type itself isn't understood.
          unsupportedReason = 'não foi possível baixar o arquivo enviado pelo cliente'
        } else {
          const media = await fetchMediaAsBase64(latest.media_url)
          if (media) {
            // Account-wide throttle on the shared Gemini key, gated right
            // here — only reached once media is confirmed downloadable —
            // so it never blocks the deterministic handoff paths above
            // (unsupported type, missing url, oversized file), which cost
            // zero Gemini calls and must always hand off even when the
            // account is rate-limited. Over the limit → skip silently,
            // same as the reply-generation call below.
            const acctLimit = checkRateLimit(
              `ai-autoreply:${accountId}`,
              RATE_LIMITS.aiAutoReplyAccount,
            )
            if (!acctLimit.success) {
              console.warn(
                `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
              )
              return
            }
            // App-wide ceiling — one Gemini key for every account now, so
            // no per-account limit alone bounds the real shared quota.
            const globalLimit = checkRateLimit('ai-global', RATE_LIMITS.aiGlobal)
            if (!globalLimit.success) {
              console.warn('[ai auto-reply] global rate limit hit — skipping this inbound.')
              return
            }

            const contentType = isPdf ? 'document' : (latest.content_type as 'image' | 'audio')
            // For a PDF, `content_text` is either a real caption the
            // customer typed, or — when they didn't type one — WhatsApp's
            // own filename (the webhook already collapses
            // `document.caption || document.filename` before this point,
            // see route.ts). A bare filename always ends in the file's own
            // extension, which a typed caption essentially never does, so
            // that's the signal used to tell them apart without needing a
            // new column just for this. A filename isn't something the
            // customer said — folding it in would just add noise to the
            // transcript and dilute the knowledge-base search.
            const rawCaption = latest.content_text?.trim()
            const isBareFilename =
              contentType === 'document' && !!rawCaption && /\.pdf$/i.test(rawCaption)
            const caption = isBareFilename ? undefined : rawCaption
            const transcribed = await transcribeMedia({
              config,
              contentType,
              mimeType: latest.media_mime_type ?? 'application/octet-stream',
              base64: media.base64,
              caption: caption ?? null,
            })
            if (transcribed) {
              // Best-effort: log the token spend now, persist the result
              // for future history next. Neither failing should stop this
              // dispatch from replying to THIS message — the transcribed
              // text below already has what's needed for that.
              void logAiUsage(db, {
                accountId,
                conversationId,
                mode: 'auto_reply',
                provider: 'gemini',
                model: config.model,
                usage: transcribed.usage,
              })
              // Fold the customer's own caption back in deterministically —
              // transcribeMedia only sees it as prompt context, not a
              // guaranteed part of its output, so without this the
              // customer's actual question (e.g. a caption asking about
              // color) could be silently lost from the whole pipeline.
              const turnText = caption ? `${caption}\n\n${transcribed.text}` : transcribed.text
              // A caption and the media's own content are independently
              // authored — querying the knowledge base with them glued
              // together dilutes both the lexical AND-match and the
              // semantic embedding. Search each on its own instead.
              if (caption) ragTopics = [caption, transcribed.text]
              const { error: transcriptErr } = await db
                .from('messages')
                .update({ ai_transcript: turnText })
                .eq('id', messageId)
              if (transcriptErr) {
                console.error('[ai auto-reply] persisting ai_transcript failed:', transcriptErr)
              }
              // Plain text turn — like the customer had typed this. No
              // `.attachment`: the raw media only ever reaches Gemini
              // inside `transcribeMedia`, never here.
              messages = [...history, { role: 'user', content: turnText }]
            } else {
              unsupportedReason = 'não foi possível processar o conteúdo do arquivo enviado'
            }
          } else {
            unsupportedReason = 'o arquivo enviado é grande demais para a IA processar agora'
          }
        }
      } else {
        unsupportedReason = describeUnsupportedMessage(latest.content_type)
      }
    }

    // Nothing usable at all (no text history AND no transcribable current
    // message), or the current message is a type/size the AI can't
    // understand — hand off instead of the old silent no-op.
    if (unsupportedReason || messages.length === 0) {
      // For an unsupported/failed current message, quote ITS text (e.g. a
      // filename) in the handoff note rather than some older, unrelated
      // customer message. Never fall back to `history`: it can (and in
      // production did) hold real, unrelated text from earlier in the
      // conversation, which would misreport why this handoff happened.
      const currentText = latest?.content_text?.trim()
      const handoffMessages: ChatMessage[] =
        unsupportedReason && currentText
          ? [{ role: 'user', content: currentText }]
          : []
      await markHandoff(
        db,
        accountId,
        conversationId,
        contactId,
        config,
        conv.assigned_agent_id,
        handoffMessages,
        conv.ai_reply_count ?? 0,
        unsupportedReason,
      )
      return
    }

    // Account-wide throttle on the shared Gemini key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      // A transcription already spent real money on this dispatch — going
      // silent here would waste it with nothing to show, and reintroduce the
      // silent-no-op class of bug this feature exists to eliminate. A
      // rate-limited plain-text message (messages === history, nothing
      // transcribed) keeps its existing silent-skip behavior — pre-existing,
      // unrelated to this feature.
      if (messages !== history) {
        await markHandoff(
          db,
          accountId,
          conversationId,
          contactId,
          config,
          conv.assigned_agent_id,
          messages,
          conv.ai_reply_count ?? 0,
        )
      }
      return
    }
    // App-wide ceiling — one Gemini key for every account now, so no
    // per-account limit alone bounds the real shared quota.
    const globalLimit = checkRateLimit('ai-global', RATE_LIMITS.aiGlobal)
    if (!globalLimit.success) {
      console.warn('[ai auto-reply] global rate limit hit — skipping this inbound.')
      if (messages !== history) {
        await markHandoff(
          db,
          accountId,
          conversationId,
          contactId,
          config,
          conv.assigned_agent_id,
          messages,
          conv.ai_reply_count ?? 0,
        )
      }
      return
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const knowledge = ragTopics
      ? await retrieveKnowledgeForTopics(db, accountId, ragTopics)
      : await retrieveKnowledge(db, accountId, latestUserMessage(messages))

    // Calendar tools, when the account lets the AI manage appointments.
    const calendar = await loadCalendarConfig(db, accountId)
    let tools: AiTool[] | undefined
    let toolInstructions: string | undefined
    if (calendar.aiBookingEnabled) {
      const { data: contactRow } = await db
        .from('contacts')
        .select('name, phone')
        .eq('id', contactId)
        .maybeSingle()
      tools = buildCalendarTools({
        db,
        accountId,
        contactId,
        conversationId,
        contactLabel: contactRow?.name || contactRow?.phone || 'WhatsApp',
        config: calendar,
      })
      toolInstructions = buildCalendarInstructions(calendar, new Date())
    }

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
      toolInstructions,
    })

    const { text, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
      tools,
    })

    // Record token spend on the shared Gemini key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: 'gemini',
      model: config.model,
      usage,
    })

    if (handoff || !text) {
      // The model can't (or shouldn't) answer — stop auto-replying on
      // this thread and hand it to a human. Assigning fires the
      // `on_conversation_assigned` trigger, which notifies the agent.
      await markHandoff(
        db,
        accountId,
        conversationId,
        contactId,
        config,
        conv.assigned_agent_id,
        messages,
        conv.ai_reply_count ?? 0,
      )
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) {
      // Lost the per-conversation cap race — another concurrent inbound
      // took the last slot. The generated `text` is discarded, and this
      // thread is now at/over the cap, so hand off same as the cheap
      // early-out above (don't leave it silently stuck until the next
      // inbound message happens to trigger that path).
      await markHandoff(
        db,
        accountId,
        conversationId,
        contactId,
        config,
        conv.assigned_agent_id,
        messages,
        conv.ai_reply_count ?? 0,
      )
      return
    }

    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text,
      aiGenerated: true,
    })
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}
