import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api'
import { buildMediaPath } from '@/lib/storage/upload-media'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { findExistingContact, findExistingContactByWaUserId, isUniqueViolation } from '@/lib/contacts/dedupe'
import { verifyMetaWebhookSignature, timingSafeEqualStrings } from '@/lib/whatsapp/webhook-signature'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook'

// The `after()` callback in POST runs within this route's max duration.
// Inbound processing can fan out to per-media Meta verification calls, so
// give it headroom beyond the platform default (Vercel clamps this to the
// plan's ceiling). Tune as needed.
export const maxDuration = 60

// Lazy-initialized to avoid build-time crash when env vars are missing
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!
    )
  }
  return _adminClient
}

interface WhatsAppMessage {
  id: string
  /** Absent when the sender adopted a WhatsApp username and their
   *  phone number isn't available to us — confirmed via Meta's own
   *  "Exemplo do campo messages" test tool ("Opted-in (phone
   *  unavailable)" scenario). `from_user_id` (below) remains present
   *  either way — migration 045 makes it a second, independent contact
   *  lookup key alongside phone. */
  from?: string
  /** Business-Scoped User ID (BSUID) — always present, per Meta. */
  from_user_id?: string
  /** Only present for Business Manager accounts managing multiple
   *  portfolios — captured (migration 045) but not yet used to unify
   *  a contact across portfolios (separate product decision). */
  from_parent_user_id?: string
  timestamp: string
  type: string
  /** Present when `type === 'unsupported'` (or another case Meta
   *  couldn't deliver) — explains why. */
  errors?: Array<{
    code?: number
    title?: string
    message?: string
    error_data?: { details?: string }
  }>
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  audio?: { id: string; mime_type: string }
  sticker?: { id: string; mime_type: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  /** Set when the customer taps a QUICK_REPLY button on a TEMPLATE we
   *  sent — distinct from `interactive.button_reply`, which is for
   *  our own non-template interactive (buttons/list) messages.
   *  `payload` is whatever we configured on the template's button (or
   *  its text, if no payload was set); `text` is the button's visible
   *  label. */
  button?: { payload: string; text: string }
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string }
  /** Customer deleted a message they sent — same shape confirmed for
   *  the Coexistence echo path (see SmbMessageEcho). */
  revoke?: { original_message_id: string }
  /** Customer edited a message they sent — same shape confirmed as the
   *  Coexistence echo path. */
  edit?: {
    original_message_id: string
    message: { type: string; text?: { body: string } }
  }
  /** Present when `type === 'contacts'` — a shared contact card.
   *  Confirmed via Meta's own "Exemplo do campo messages" test tool:
   *  when `origin === 'contact_request'`, this is specifically the
   *  customer sharing THEIR OWN phone number in response to a
   *  business request, for the exact case where their phone was
   *  otherwise hidden (username adopted, no recent interaction). Used
   *  to backfill `contacts.phone` for a BSUID-only contact — see
   *  `backfillContactPhoneFromSharedCard`. */
  contacts?: Array<{
    name?: { first_name?: string; last_name?: string; formatted_name?: string }
    phones?: Array<{ phone?: string; wa_id?: string; type?: string }>
    origin?: string
  }>
}

/**
 * One item of Meta's `smb_message_echoes` webhook field — fires when a
 * message is sent/received through the WhatsApp Business App on the
 * phone (Coexistence), not through this app's Cloud API integration.
 * Shape confirmed against Meta's `smb_message_echoes` webhook reference:
 * same per-`type` content objects as the regular `messages[]` payload
 * (`text`, `image`, `video`, `document`), plus two types that don't exist
 * on regular inbound messages — `revoke` and `edit` — which carry
 * `original_message_id` instead of content. Both are intentionally not
 * handled yet (see `processSingleEcho`).
 */
interface SmbMessageEcho {
  from: string
  to: string
  id: string
  timestamp: string
  type: string
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  /** Confirmed against a real payload — nested the same way as
   *  `text`/`image`/etc., NOT a bare top-level field as Meta's written
   *  reference implies. Identical shape regardless of the original
   *  message's type (text, image, video, audio, document) — a revoke
   *  only ever carries the id being revoked, never the content. */
  revoke?: { original_message_id: string }
  /** Confirmed against a real payload — same nested shape as `revoke`.
   *  Real captures only ever show `message.type === 'text'`: WhatsApp
   *  itself has no "edit" affordance for media captions, only plain
   *  text messages. */
  edit?: {
    original_message_id: string
    message: { type: string; text?: { body: string } }
  }
}

interface SmbMessageEchoesValue {
  metadata: { phone_number_id: string }
  message_echoes?: SmbMessageEcho[]
}

/** Confirmed against a real payload (Meta's own "Exemplo do campo" test
 *  tool, app v26.0) — identifies the number ONLY by
 *  `display_phone_number`, no `phone_number_id`. Only `event:
 *  "ONBOARDING"` has been observed so far; other event values (tier
 *  changes, quality flags) are expected but not yet confirmed. */
interface PhoneNumberQualityUpdateValue {
  display_phone_number?: string
  event?: string
  current_limit?: string
  old_limit?: string
  max_daily_conversations_per_business?: string
}

/** One entry of `user_preferences[]` — confirmed against a real payload
 *  (Meta's "Exemplo do campo" test tool). `value` is `"stop"` in every
 *  confirmed sample; the opt-back-in value isn't confirmed, so
 *  `applyUserPreference` treats anything other than `"stop"` as
 *  opted-in (safe default) and logs it for visibility. */
interface UserPreferenceEntry {
  wa_id: string
  category?: string
  value: string
  detail?: string
  timestamp?: number
}

interface UserPreferencesValue {
  metadata: { phone_number_id: string }
  user_preferences?: UserPreferenceEntry[]
}

interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product: string
      metadata: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: Array<{
        profile: { name: string; username?: string }
        /** Absent when the customer adopted a username and their
         *  phone isn't available — see WhatsAppMessage.from. */
        wa_id?: string
        user_id?: string
        parent_user_id?: string
      }>
      messages?: WhatsAppMessage[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        // Omitted by Meta when the message was sent to a BSUID.
        recipient_id?: string
        recipient_user_id?: string
      }>
    }
    field: string
  }>
}

// GET - Webhook verification
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const challenge = searchParams.get('hub.challenge')
    const verifyToken = searchParams.get('hub.verify_token')

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 }
      )
    }

    // App-level bootstrap token (env var). Checked FIRST and
    // independently of DB availability — this is what lets the team
    // (re)configure the single, App-level Meta webhook subscription
    // (Tech Provider model: one shared Meta App, not one per WABA/
    // account) even when whatsapp_config has zero rows (first-time
    // setup) or none with a verify_token at all (every Embedded
    // Signup account never sets one — see finishWhatsAppOnboarding).
    // Set in the deploy environment (Meta App Dashboard → WhatsApp →
    // Configuration → Webhooks: paste this same value as "Verify
    // Token").
    const bootstrapToken = process.env.META_WEBHOOK_VERIFY_TOKEN
    if (bootstrapToken && timingSafeEqualStrings(bootstrapToken, verifyToken)) {
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    // Per-account DB token — still needed for the manual "bring your
    // own Meta App" onboarding path (src/app/api/whatsapp/config
    // POST), where a user pastes their own verify_token.
    const { data: configs, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id, verify_token')

    if (configError || !configs) {
      console.error('Error fetching configs for verification:', configError)
      return NextResponse.json(
        { error: 'Verification failed' },
        { status: 403 }
      )
    }

    // Check if any config's verify_token matches. Also collect the
    // matching row so we can opportunistically upgrade its token to
    // GCM if it was still in the legacy CBC format.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let matchedConfig: any = null
    for (const config of configs) {
      if (!config.verify_token) continue
      try {
        const decrypted = decrypt(config.verify_token)
        if (timingSafeEqualStrings(decrypted, verifyToken)) {
          matchedConfig = config
          break
        }
      } catch {
        // Malformed / wrong-key token row — skip it and keep checking.
      }
    }

    if (matchedConfig) {
      // Fire-and-forget GCM upgrade. Safe to run on every subscribe
      // since it's a no-op once the column is already GCM.
      if (isLegacyFormat(matchedConfig.verify_token)) {
        void supabaseAdmin()
          .from('whatsapp_config')
          .update({ verify_token: encrypt(verifyToken) })
          .eq('id', matchedConfig.id)
          .then(({ error }: { error: unknown }) => {
            if (error) {
              console.warn(
                '[webhook] verify_token GCM upgrade failed:',
                (error as { message?: string })?.message ?? error,
              )
            }
          })
      }
      // Return challenge as plain text
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    return NextResponse.json(
      { error: 'Verification token mismatch' },
      { status: 403 }
    )
  } catch (error) {
    console.error('Error in webhook GET verification:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST - Receive messages
export async function POST(request: Request) {
  // Read raw body first so we can HMAC-verify the exact bytes Meta
  // signed. request.json() would re-encode and break the signature.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    // 401 (not 200) — we want Meta's delivery dashboard to show failures
    // loudly if a misconfiguration causes signatures to stop matching,
    // rather than silently eating events.
    console.warn('[webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { entry?: WhatsAppWebhookEntry[] }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Process AFTER the response so we ack Meta within their ~20s timeout
  // (a slow ack triggers Meta retries + duplicate inserts), while still
  // guaranteeing the work runs to completion.
  //
  // This MUST use `after()` rather than a detached `processWebhook(body)`
  // promise: on serverless platforms (we run on Vercel) the function can
  // be frozen or terminated the moment the response is sent, so a floating
  // promise's DB writes are not guaranteed to finish. That dropped a
  // non-deterministic *subset* of inbound messages — contacts/conversations
  // were created but the message insert never landed, leaving conversations
  // that show in the inbox with an empty thread, and no logs to explain it
  // (see issue #301). `after()` hands the callback to the runtime, which
  // keeps the function alive until it resolves (within the route's
  // maxDuration).
  after(async () => {
    try {
      await processWebhook(body)
    } catch (error) {
      console.error('Error processing webhook:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

async function processWebhook(body: { entry?: WhatsAppWebhookEntry[] }) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      // Template-lifecycle events (status / quality / components
      // updates from Meta) come in on a different change.field and
      // have a different value shape — route them through the
      // dedicated handler. Skip the messaging branches below so we
      // don't try to read message-shaped fields off a template event.
      if (isTemplateWebhookField(change.field)) {
        await handleTemplateWebhookChange(
          { field: change.field, value: change.value as unknown },
          supabaseAdmin(),
        )
        continue
      }

      // Coexistence echoes — a message sent/received via the WhatsApp
      // Business App on the phone, not this app's API. Different value
      // shape (`message_echoes[]`, not `messages[]`/`contacts[]`), so it
      // must be routed before the `value.messages` guard below, which
      // would otherwise just silently ignore it.
      if (change.field === 'smb_message_echoes') {
        await processMessageEcho(change.value as unknown as SmbMessageEchoesValue)
        continue
      }

      // Number health (messaging tier/limit) — account-level, not
      // conversation-level, so it's handled independently of the
      // `messages` guard below.
      if (change.field === 'phone_number_quality_update') {
        await processPhoneNumberQualityUpdate(
          change.value as unknown as PhoneNumberQualityUpdateValue,
        )
        continue
      }

      // Customer marketing opt-out/opt-in.
      if (change.field === 'user_preferences') {
        await processUserPreferencesUpdate(change.value as unknown as UserPreferencesValue)
        continue
      }

      const value = change.value

      // Handle status updates
      if (value.statuses) {
        for (const status of value.statuses) {
          await handleStatusUpdate(status)
        }
      }

      // Handle incoming messages
      if (!value.messages || !value.contacts) continue

      const phoneNumberId = value.metadata.phone_number_id

      // Find user's config by phone_number_id. `.single()` returns
      // PGRST116 for both 0 rows AND ≥2 rows — distinguish them so
      // operators see the real cause in logs. ≥2 rows shouldn't happen
      // post-migration 013 (UNIQUE constraint), but a row created
      // before the constraint, or a race, would still surface here.
      const { data: configRows, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('*')
        .eq('phone_number_id', phoneNumberId)

      if (configError) {
        console.error(
          'Error fetching whatsapp_config for phone_number_id:',
          phoneNumberId,
          configError
        )
        continue
      }

      if (!configRows || configRows.length === 0) {
        console.error('No config found for phone_number_id:', phoneNumberId)
        continue
      }

      if (configRows.length > 1) {
        console.error(
          `Multiple configs (${configRows.length}) found for phone_number_id:`,
          phoneNumberId,
          '— inbound message dropped. Resolve duplicates so each number maps to a single account.',
          'Account owners:',
          configRows.map((r: { account_id: string; user_id: string }) => `${r.account_id} (admin ${r.user_id})`)
        )
        continue
      }

      const config = configRows[0]

      const decryptedAccessToken = decrypt(config.access_token)

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = value.contacts[i] || value.contacts[0]

        await processMessage(
          message,
          contact,
          // Tenancy — drives every contact / conversation lookup
          // and the engines' active-row dispatch.
          config.account_id,
          // Audit / sender-of-record — used as the user_id on row
          // inserts that need it for NOT NULL FK compliance. Always
          // the admin who saved the WhatsApp config.
          config.user_id,
          decryptedAccessToken
        )
      }
    }
  }
}

// The happy-path status ladder — pending → sent → delivered → read →
// replied. Webhook replays must never regress a recipient back down
// this ladder.
//
// `failed` is NOT on this ladder. It's a terminal side branch that is
// only valid from the early states (pending / sent) — once Meta has
// delivered or the user has read or replied, a later "failed" status
// event is a bug in Meta's pipeline or a spoof attempt and must be
// ignored.
const RECIPIENT_STATUS_LADDER = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
] as const

function ladderLevel(s: string): number {
  const idx = (RECIPIENT_STATUS_LADDER as readonly string[]).indexOf(s)
  return idx < 0 ? -1 : idx
}

/**
 * Can a recipient transition from `current` to `incoming`?
 *   - Along the ladder, only forward moves are allowed.
 *   - `failed` is accepted only from `pending` or `sent`; it's refused
 *     once the recipient has reached any of the success states.
 */
function isValidStatusTransition(current: string, incoming: string): boolean {
  if (incoming === 'failed') {
    return current === 'pending' || current === 'sent'
  }
  if (current === 'failed') {
    return false // failed is terminal
  }
  const ci = ladderLevel(current)
  const ii = ladderLevel(incoming)
  if (ii < 0) return false // unknown incoming status
  if (ci < 0) return true // unknown current — accept anything on the ladder
  return ii > ci
}

async function handleStatusUpdate(status: {
  id: string
  status: string
  timestamp: string
  recipient_id?: string
  recipient_user_id?: string
}) {
  // 1) Mirror onto messages (legacy behavior) — Meta's status values
  //    already match the CHECK constraint on messages.status. No
  //    `.select()`: message_id is NOT unique (migration 009 — Meta ids
  //    repeat across numbers), so this updates 0..N rows and must not
  //    assume a single row.
  const { error: msgErr } = await supabaseAdmin()
    .from('messages')
    .update({ status: status.status })
    .eq('message_id', status.id)

  if (msgErr) {
    console.error('Error updating message status:', msgErr)
  }

  // Webhook fan-out for this status change happens at the END of this
  // handler (after the broadcast mirror below), so a slow subscriber
  // endpoint can't delay the broadcast_recipients update.

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003). The aggregate trigger on
  //    broadcast_recipients re-derives the parent broadcast's
  //    sent/delivered/read/failed counts automatically.
  const tsIso = new Date(parseInt(status.timestamp) * 1000).toISOString()

  const { data: recipient, error: recFetchErr } = await supabaseAdmin()
    .from('broadcast_recipients')
    .select('id, status')
    .eq('whatsapp_message_id', status.id)
    .maybeSingle()

  if (recFetchErr) {
    console.error('Error fetching broadcast recipient:', recFetchErr)
  } else if (
    recipient &&
    // Guard transitions — forward-only on the success ladder, and
    // `failed` only from pre-delivered states.
    isValidStatusTransition(recipient.status, status.status)
  ) {
    const update: Record<string, unknown> = { status: status.status }
    if (status.status === 'sent' && !('sent_at' in update)) update.sent_at = tsIso
    if (status.status === 'delivered') update.delivered_at = tsIso
    if (status.status === 'read') update.read_at = tsIso

    const { error: recUpdateErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update(update)
      .eq('id', recipient.id)

    if (recUpdateErr) {
      console.error('Error updating broadcast recipient status:', recUpdateErr)
    }
  }

  // 3) Webhook fan-out for messages we store (inbox / API sends).
  //    Runs last so a slow subscriber can't delay the mirrors above.
  //    Bounded to one row (message_id isn't unique) purely to resolve
  //    the owning account for delivery.
  const { data: msgRow } = await supabaseAdmin()
    .from('messages')
    .select('conversation_id, conversations(account_id)')
    .eq('message_id', status.id)
    .limit(1)
    .maybeSingle()

  if (msgRow) {
    const conv = msgRow.conversations as { account_id: string } | null
    const accountId = conv?.account_id
    if (accountId) {
      await dispatchWebhookEvent(
        supabaseAdmin(),
        accountId,
        'message.status_updated',
        {
          whatsapp_message_id: status.id,
          conversation_id: msgRow.conversation_id,
          status: status.status,
        }
      )
    }
  }
}

/**
 * If an inbound message's sender is on a still-unreplied
 * broadcast_recipients row, flip it to `replied` so the reply count
 * advances on the parent broadcast.
 *
 * Runs on a best-effort basis — failures here must not break the
 * main inbound-message flow, so errors are swallowed with a log.
 */
async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    // Most recent outbound broadcast in this account that hasn't
    // been replied to yet. Account-scoped so a shared inbox reply
    // marks the broadcast as replied regardless of which teammate
    // sent it.
    const { data: recs, error } = await supabaseAdmin()
      .from('broadcast_recipients')
      .select('id, status, broadcast_id, broadcasts!inner(account_id)')
      .eq('contact_id', contactId)
      .eq('broadcasts.account_id', accountId)
      .in('status', ['sent', 'delivered', 'read'])
      .order('created_at', { ascending: false })
      .limit(1)

    if (error || !recs || recs.length === 0) return

    const row = recs[0]
    const { error: updErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', row.id)

    if (updErr) {
      console.error('Error marking broadcast recipient replied:', updErr)
    }
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
  }
}

/**
 * Resolve a Meta-side message_id into the matching internal UUID, scoped
 * to one conversation. Returns null when we never received the parent
 * (e.g. a swipe-reply to a message older than this CRM install).
 */
async function lookupInternalIdByMetaId(
  metaId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * Best-effort: a missing parent (we never received it) is logged and
 * skipped so the webhook still acks 200 to Meta.
 */
async function handleReaction(
  message: WhatsAppMessage,
  conversationId: string,
  contactId: string
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    reaction.message_id,
    conversationId
  )
  if (!targetInternalId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id
    )
    return
  }

  // Empty emoji = removal (per Meta's Cloud API spec).
  if (!reaction.emoji) {
    const { error: delError } = await supabaseAdmin()
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
    }
    return
  }

  const { error: upsertError } = await supabaseAdmin()
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' }
    )
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
  }
}

async function processMessage(
  message: WhatsAppMessage,
  contact: { profile: { name: string; username?: string }; wa_id?: string; user_id?: string; parent_user_id?: string },
  // Tenancy. Resolved from the matched whatsapp_config row; every
  // contact / conversation / message row created downstream is
  // stamped with this so any member of the account can see it.
  accountId: string,
  // Sender-of-record for inserts that need a NOT NULL user_id FK
  // (contacts, conversations). Always the admin who saved the
  // WhatsApp config; the choice is arbitrary post-017 but stable.
  configOwnerUserId: string,
  accessToken: string
) {
  // Empty when the sender adopted a username and their phone isn't
  // available (message.from absent) — findOrCreateContact falls back
  // to matching/creating by BSUID in that case (migration 045).
  const senderPhone = normalizePhone(message.from ?? '')
  const senderWaUserId = message.from_user_id || contact?.user_id || undefined
  const senderWaParentUserId = message.from_parent_user_id || contact?.parent_user_id || undefined
  // Optional chaining: `revoke`/`edit` deliveries have been observed
  // arriving with an empty/missing `contacts[]` (unlike regular
  // messages), which crashed this line before `contact` was validated —
  // logged as "Cannot read properties of undefined (reading 'name')".
  // Falls back to '' so findOrCreateContact still works (it treats an
  // empty name as "no name provided" and defaults to the phone number).
  const contactName = contact?.profile?.name || contact?.profile?.username || ''

  // Find or create contact
  const contactOutcome = await findOrCreateContact(
    accountId,
    configOwnerUserId,
    senderPhone,
    contactName,
    senderWaUserId,
    senderWaParentUserId,
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const convResult = await findOrCreateConversation(
    accountId,
    configOwnerUserId,
    contactRecord.id
  )
  if (!convResult) return
  const conversation = convResult.conversation

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (convResult.created) {
    await dispatchWebhookEvent(supabaseAdmin(), accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    })
  }

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, conversation.id, contactRecord.id)
    return
  }

  // The customer deleting/editing a message they sent arrives on the
  // regular `messages[]` field too (not just the Coexistence echo path).
  // `revoke` confirmed against a real customer-side payload — same
  // nested shape as the echo path. Reuses the same DB-mutation helpers
  // (softDeleteMessage/editMessageText) the echo path uses, since by
  // this point `conversation` is already resolved the normal way.
  if (message.type === 'revoke') {
    if (message.revoke?.original_message_id) {
      await softDeleteMessage(conversation.id, message.revoke.original_message_id)
    } else {
      console.warn('[webhook] customer-side revoke missing original_message_id', message.id)
    }
    return
  }
  if (message.type === 'edit') {
    const originalId = message.edit?.original_message_id
    const editedMessage = message.edit?.message
    if (originalId && editedMessage?.type === 'text' && editedMessage.text?.body) {
      await editMessageText(conversation.id, originalId, message.id, editedMessage.text.body)
    } else {
      console.warn('[webhook] customer-side edit did not match expected shape, skipping', message.id)
    }
    return
  }

  // A shared contact card in response to our own request for the
  // customer's phone (see WhatsAppMessage.contacts) — backfill it onto
  // the BSUID-resolved contact before continuing with the normal
  // message-insert flow below (this still shows up in the thread like
  // any other message, via the 'contacts' case in parseMessageContent).
  if (message.type === 'contacts') {
    await backfillContactPhoneFromSharedCard(message, contactRecord)
  }

  // Parse message content based on type
  const { contentText, mediaUrl, mediaType, interactiveReplyId } =
    await parseMessageContent(message, accessToken, accountId)

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // Insert message — field names MUST match the messages table schema
  // (see supabase/migrations/001_initial_schema.sql, plus migration 052
  // for media_mime_type):
  //   conversation_id, sender_type, content_type, content_text,
  //   media_url, media_mime_type, template_name, message_id, status,
  //   created_at
  const contentType = resolveMessageContentType(message.type)

  // Determine whether this is the contact's very first inbound message
  // BEFORE we insert, so the count is accurate. Covers the case where
  // the contact row already exists (manual add / CSV import) but they've
  // never messaged us before — which new_contact_created wouldn't catch.
  const { count: priorCustomerMsgCount } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
  const isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0

  // ⚠️ media_mime_type requires migration 052 to be applied first — see
  // that migration's header comment. If it's missing, this insert (and
  // every inbound message) fails with PGRST204 until a human applies it.
  const { data: insertedMessage, error: msgError } = await supabaseAdmin()
    .from('messages')
    .insert({
      conversation_id: conversation.id,
      sender_type: 'customer',
      content_type: contentType,
      content_text: contentText,
      media_url: mediaUrl,
      media_mime_type: mediaType ? baseMimeType(mediaType) : null,
      message_id: message.id,
      status: 'delivered',
      created_at: new Date(parseInt(message.timestamp) * 1000).toISOString(),
      reply_to_message_id: replyToInternalId,
      // Only populated for content_type='interactive'. Migration 010 added
      // the column; null for every other content_type so existing inserts
      // behave identically.
      interactive_reply_id: interactiveReplyId,
    })
    .select('id')
    .single()

  if (msgError || !insertedMessage) {
    console.error('Error inserting message:', msgError)
    return
  }

  // Update conversation
  const { error: convError } = await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${message.type}]`,
      last_message_at: new Date().toISOString(),
      unread_count: (conversation.unread_count || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  // If this contact was a recent broadcast recipient, flag the reply
  // so the broadcast's `replied_count` advances (via the aggregate
  // trigger installed in migration 003).
  await flagBroadcastReplyIfAny(accountId, contactRecord.id)

  // ============================================================
  // Flow runner dispatch.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word
  // that should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those
  // are about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The
  // runner has its own try/catch and never throws. Accounts with
  // no active flows take the runner's early-exit "no_match" path
  // basically for free (one indexed SELECT for the active run).
  // ============================================================
  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message:
      interactiveReplyId
        ? {
            kind: 'interactive_reply',
            reply_id: interactiveReplyId,
            reply_title: contentText ?? '',
            meta_message_id: message.id,
          }
        : {
            kind: 'text',
            text: contentText ?? message.text?.body ?? '',
            meta_message_id: message.id,
          },
    isFirstInboundMessage,
  })
  const flowConsumed = flowResult.consumed

  // Fire any automations that react to this webhook event. All dispatches
  // run here (not earlier) so the contact, conversation, and inbound
  // message all exist before any step — including send_message — runs.
  // Awaited (not fire-and-forget) — same reason as dispatchInboundToAiReply
  // below: we're inside the route's `after()` block, which only keeps the
  // function alive for promises it can see. A detached promise here could
  // survive the response but get frozen mid-flight by the platform,
  // resuming only whenever (if ever) that execution context happens to be
  // reused — the exact bug issue #301 (see the after() comment above)
  // already fixed for the rest of this handler, just missed here. Never
  // throws (see runAutomationsForTrigger's docstring), so awaiting it in
  // sequence can't abort a later trigger in this same list.
  const inboundText = contentText ?? message.text?.body ?? ''
  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
  )[] = []
  // Content-level triggers are suppressed when a flow consumed the
  // message — see the comment block above.
  if (!flowConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
    // Interactive tap → fire the interactive_reply trigger too (only
    // meaningful when a button/list reply actually arrived). Enables
    // automation-only chained menus; when a Flow owns the menu it will
    // have consumed the reply and this is skipped.
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply')
    }
  }
  // new_contact_created fires only when the webhook just auto-created the
  // contact row. first_inbound_message fires whenever this is the contact's
  // first-ever customer-sent message — a superset that also catches
  // manually-imported contacts sending for the first time. We dispatch both
  // so users can pick whichever semantic they want; an automation that
  // listens to only one trigger runs only when that trigger matches.
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
  for (const triggerType of automationTriggers) {
    await runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err))
  }

  // AI auto-reply. Runs for any inbound the deterministic flow runner did
  // NOT consume (flows win over the LLM) — no longer gated on having text,
  // since `dispatchInboundToAiReply` (Task 6) now also understands image/
  // audio/PDF, and hands off to a human on its own when it can't. Awaited
  // inside `after()` (same reason as the webhook dispatch above);
  // `dispatchInboundToAiReply` owns its eligibility gates + try/catch and
  // never throws.
  if (!flowConsumed && !interactiveReplyId) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      messageId: insertedMessage.id,
    })
  }

  // message.received webhook (public API). Awaited — not fire-and-forget
  // — because we're inside the route's `after()` block, which only keeps
  // the function alive for promises it can see; a detached promise could
  // be frozen before it delivers. `dispatchWebhookEvent` early-exits
  // when the account has no matching endpoint and never throws.
  // (conversation.created is emitted earlier, right after the thread is
  // opened.)
  await dispatchWebhookEvent(supabaseAdmin(), accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: contentText,
  })
}

/**
 * Fills in a BSUID-only contact's phone number from a shared contact
 * card (`origin: 'contact_request'`) — the official Meta-provided way
 * for a username-adopted customer to reveal their phone when it's
 * otherwise hidden from the business. Never overwrites a phone the
 * contact already has. Best-effort: a collision with a different
 * existing contact's phone (migration 022's unique index) is logged
 * and swallowed rather than failing the whole webhook delivery.
 */
async function backfillContactPhoneFromSharedCard(
  message: WhatsAppMessage,
  contactRecord: ContactRow,
) {
  if (contactRecord.phone) return // already has one — never overwrite

  const shared = message.contacts?.find((c) => c.origin === 'contact_request')
  const sharedPhone = shared?.phones?.[0]?.phone || shared?.phones?.[0]?.wa_id
  if (!sharedPhone) return

  const normalized = normalizePhone(sharedPhone)
  if (!normalized) return

  const { error } = await supabaseAdmin()
    .from('contacts')
    .update({ phone: normalized, updated_at: new Date().toISOString() })
    .eq('id', contactRecord.id)

  if (error) {
    console.error('[webhook] contact_request: error backfilling phone:', error)
  }
}

// The messages.content_type CHECK constraint (widened in migration 010
// to add 'interactive' for button/list taps) allows:
//   text, image, document, audio, video, location, template, interactive
// Map incoming WhatsApp types that aren't in that list to the closest
// allowed value so the INSERT doesn't fail with a constraint error.
// Shared by regular inbound messages and Coexistence echoes below —
// both insert into the same `messages` table under the same constraint.
const ALLOWED_MESSAGE_CONTENT_TYPES = new Set([
  'text', 'image', 'document', 'audio', 'video',
  'location', 'template', 'interactive',
])
function resolveMessageContentType(type: string): string {
  if (ALLOWED_MESSAGE_CONTENT_TYPES.has(type)) return type
  if (type === 'sticker') return 'image' // stickers are images
  if (type === 'button') return 'interactive' // template quick-reply tap
  return 'text' // reaction, unknown → text fallback
}

/**
 * Entry point for the `smb_message_echoes` webhook field (Coexistence).
 * Resolves the owning account by `phone_number_id` — same lookup the
 * regular inbound flow does — then persists each echoed message as an
 * `agent`-sent message, so the inbox mirrors what the business sent
 * from the WhatsApp Business App on the phone.
 *
 * Payload shapes (text/image/video/audio/document/revoke/edit) were
 * verified against real test traffic during development.
 */
async function processMessageEcho(value: SmbMessageEchoesValue) {
  if (!value.message_echoes || value.message_echoes.length === 0) return

  const phoneNumberId = value.metadata?.phone_number_id
  if (!phoneNumberId) {
    console.error('[webhook] smb_message_echoes: missing metadata.phone_number_id')
    return
  }

  const { data: configRows, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('*')
    .eq('phone_number_id', phoneNumberId)

  if (configError) {
    console.error(
      '[webhook] smb_message_echoes: error fetching whatsapp_config for phone_number_id:',
      phoneNumberId,
      configError,
    )
    return
  }
  if (!configRows || configRows.length !== 1) {
    console.error(
      `[webhook] smb_message_echoes: expected exactly 1 whatsapp_config for phone_number_id ${phoneNumberId}, found ${configRows?.length ?? 0} — echo dropped.`,
    )
    return
  }

  const config = configRows[0]
  const decryptedAccessToken = decrypt(config.access_token)

  for (const echo of value.message_echoes) {
    await processSingleEcho(echo, config.account_id, config.user_id, decryptedAccessToken)
  }
}

/**
 * Persists one echoed message as `sender_type: 'agent'` — it's the
 * business's own message, just sent from the phone instead of this
 * app. Deliberately skips the automations/Flows/AI-reply dispatch that
 * `processMessage` runs for customer messages: nothing here should
 * behave as if the customer said something.
 */
async function processSingleEcho(
  echo: SmbMessageEcho,
  accountId: string,
  configOwnerUserId: string,
  accessToken: string,
) {
  if (echo.type === 'revoke') {
    await processEchoRevoke(echo, accountId, configOwnerUserId)
    return
  }

  if (echo.type === 'edit') {
    await processEchoEdit(echo, accountId, configOwnerUserId)
    return
  }

  const conversation = await resolveEchoConversation(echo, accountId, configOwnerUserId)
  if (!conversation) return

  // Reuses the exact same parser/media-persistence path as regular
  // inbound messages — the echo's per-type content objects (`text`,
  // `image`, `video`, `document`) are the same shape as `WhatsAppMessage`.
  const { contentText, mediaUrl } = await parseMessageContent(
    echo as unknown as WhatsAppMessage,
    accessToken,
    accountId,
  )

  const contentType = resolveMessageContentType(echo.type)

  const { error: msgError } = await supabaseAdmin().from('messages').insert({
    conversation_id: conversation.id,
    sender_type: 'agent',
    content_type: contentType,
    content_text: contentText,
    media_url: mediaUrl,
    message_id: echo.id,
    status: 'delivered',
    created_at: new Date(parseInt(echo.timestamp) * 1000).toISOString(),
  })

  if (msgError) {
    console.error('[webhook] smb_message_echoes: error inserting echoed message:', msgError)
    return
  }

  const { error: convError } = await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${echo.type}]`,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)

  if (convError) {
    console.error('[webhook] smb_message_echoes: error updating conversation:', convError)
  }
}

/**
 * Shared by every echo type — resolves the customer's contact +
 * conversation from `echo.to`, exactly like `processSingleEcho`'s
 * regular (non-revoke) path did before this was extracted, so a
 * `revoke` for a message resolves to the SAME conversation the
 * original message was inserted into.
 */
async function resolveEchoConversation(
  echo: SmbMessageEcho,
  accountId: string,
  configOwnerUserId: string,
) {
  const customerPhone = normalizePhone(echo.to)

  // No `contacts[].profile.name` on an echo payload (unlike regular
  // inbound messages) — pass an empty name so `findOrCreateContact`
  // neither overwrites an existing contact's real name nor needs one to
  // create a new row (it falls back to the phone number itself).
  const contactOutcome = await findOrCreateContact(
    accountId,
    configOwnerUserId,
    customerPhone,
    '',
  )
  if (!contactOutcome) return null

  const convResult = await findOrCreateConversation(accountId, configOwnerUserId, contactOutcome.contact.id)
  if (!convResult) return null
  return convResult.conversation
}

/**
 * Mirrors a WhatsApp "delete for everyone" — confirmed via real payload
 * to be type-agnostic (text/image/video/audio/document all revoke the
 * same way, referencing only the deleted message's id). Soft-deletes
 * the row (migration 040's `deleted_at`) rather than removing it, so
 * the thread keeps its place and shape, matching WhatsApp's own "This
 * message was deleted" behavior — and best-effort cleans up the
 * message's persisted Storage object, if it had one, so deleted media
 * doesn't linger in the bucket forever.
 */
async function processEchoRevoke(
  echo: SmbMessageEcho,
  accountId: string,
  configOwnerUserId: string,
) {
  const originalId = echo.revoke?.original_message_id
  if (!originalId) {
    console.warn('[webhook] smb_message_echoes: revoke missing original_message_id', echo.id)
    return
  }

  const conversation = await resolveEchoConversation(echo, accountId, configOwnerUserId)
  if (!conversation) return

  await softDeleteMessage(conversation.id, originalId)
}

/**
 * Shared by both revoke paths (Coexistence echo + the customer deleting
 * their own message via the regular `messages[]` field) — same DB
 * shape either way: soft-delete (migration 040's `deleted_at`) rather
 * than a row DELETE, so the thread keeps its place, matching WhatsApp's
 * own "This message was deleted" behavior. Best-effort cleans up the
 * message's persisted Storage object, if it had one.
 *
 * Scoped by conversation_id too — message_id is NOT unique across the
 * table (Meta ids repeat across numbers, per the comment on
 * lookupInternalIdByMetaId above), so a bare message_id match could hit
 * the wrong row.
 */
async function softDeleteMessage(conversationId: string, originalMessageId: string) {
  const { data: targetMessage, error: findError } = await supabaseAdmin()
    .from('messages')
    .select('id, media_url')
    .eq('conversation_id', conversationId)
    .eq('message_id', originalMessageId)
    .maybeSingle()

  if (findError) {
    console.error('[webhook] error looking up revoked message:', findError)
    return
  }
  if (!targetMessage) {
    console.warn('[webhook] revoked message not found (never persisted?):', originalMessageId)
    return
  }

  await deletePersistedMediaIfAny(targetMessage.media_url)

  const { error: updateError } = await supabaseAdmin()
    .from('messages')
    .update({
      deleted_at: new Date().toISOString(),
      content_text: null,
      media_url: null,
    })
    .eq('id', targetMessage.id)

  if (updateError) {
    console.error('[webhook] error marking message deleted:', updateError)
  }
}

/**
 * Mirrors a WhatsApp text edit. Real payloads only ever show
 * `message.type === 'text'` — WhatsApp has no edit affordance for media
 * captions — so anything else is logged and skipped rather than guessed
 * at. Updates `content_text` in place and stamps `edited_at` (migration
 * 041) so the bubble can show an "edited" tag.
 */
async function processEchoEdit(
  echo: SmbMessageEcho,
  accountId: string,
  configOwnerUserId: string,
) {
  const originalId = echo.edit?.original_message_id
  const editedMessage = echo.edit?.message
  if (!originalId || !editedMessage) {
    console.warn('[webhook] smb_message_echoes: edit missing original_message_id/message', echo.id)
    return
  }
  if (editedMessage.type !== 'text' || !editedMessage.text?.body) {
    console.warn(
      `[webhook] smb_message_echoes: edit of unsupported type '${editedMessage.type}', skipping`,
      echo.id,
    )
    return
  }

  const conversation = await resolveEchoConversation(echo, accountId, configOwnerUserId)
  if (!conversation) return

  await editMessageText(conversation.id, originalId, echo.id, editedMessage.text.body)
}

/**
 * Shared by both edit paths (Coexistence echo + the customer editing
 * their own message via the regular `messages[]` field). Same
 * conversation_id scoping caveat as `softDeleteMessage`.
 *
 * `newMessageId` (the edit event's own id) REPLACES the row's
 * `message_id` — confirmed via real logs that after an edit, Meta's
 * delivered/read status webhooks reference the edit event's id, not
 * the original message's id. Without this, status updates after an
 * edit silently match zero rows and the checkmark gets stuck at
 * "delivered" (or whatever it was) forever, never reaching "read".
 */
async function editMessageText(
  conversationId: string,
  originalMessageId: string,
  newMessageId: string,
  newBody: string,
) {
  const { data: targetMessage, error: findError } = await supabaseAdmin()
    .from('messages')
    .select('id, deleted_at')
    .eq('conversation_id', conversationId)
    .eq('message_id', originalMessageId)
    .maybeSingle()

  if (findError) {
    console.error('[webhook] error looking up edited message:', findError)
    return
  }
  if (!targetMessage) {
    console.warn('[webhook] edited message not found (never persisted?):', originalMessageId)
    return
  }
  // Edited after being deleted shouldn't happen — the deleted placeholder
  // wins, so don't resurrect content into it.
  if (targetMessage.deleted_at) return

  const { error: updateError } = await supabaseAdmin()
    .from('messages')
    .update({
      content_text: newBody,
      message_id: newMessageId,
      edited_at: new Date().toISOString(),
    })
    .eq('id', targetMessage.id)

  if (updateError) {
    console.error('[webhook] error updating edited message:', updateError)
  }
}

/**
 * Best-effort delete of a message's persisted media, recognized by its
 * own Supabase Storage public-URL shape. No-ops for anything else — the
 * live-proxy fallback (`/api/whatsapp/media/...`) or any other URL —
 * since there's nothing of ours to clean up in that case.
 */
async function deletePersistedMediaIfAny(mediaUrl: string | null): Promise<void> {
  if (!mediaUrl) return
  const match = mediaUrl.match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/)
  if (!match) return
  const [, bucket, path] = match
  const { error } = await supabaseAdmin().storage.from(bucket).remove([path])
  if (error) {
    console.error(`[webhook] smb_message_echoes: failed to delete storage object ${bucket}/${path}:`, error)
  }
}

/**
 * Mirrors the WhatsApp number's current messaging tier/limit into
 * `whatsapp_config` (migration 043) so Settings → WhatsApp can show it
 * without a live Meta call. Matched by `display_phone_number` — this
 * field doesn't carry `phone_number_id` — normalized on both sides
 * since Meta's dialable-number formatting isn't guaranteed byte-for-byte
 * identical to what's stored (itself from a different Meta API call).
 */
async function processPhoneNumberQualityUpdate(value: PhoneNumberQualityUpdateValue) {
  if (!value.display_phone_number) {
    console.warn('[webhook] phone_number_quality_update missing display_phone_number')
    return
  }
  const targetPhone = normalizePhone(value.display_phone_number)

  const { data: configs, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('id, display_phone_number')
    .not('display_phone_number', 'is', null)

  if (error) {
    console.error('[webhook] phone_number_quality_update: error fetching configs:', error)
    return
  }

  const match = (configs ?? []).find(
    (c: { display_phone_number: string }) => normalizePhone(c.display_phone_number) === targetPhone,
  )
  if (!match) {
    console.warn(
      '[webhook] phone_number_quality_update: no config matched display_phone_number',
      value.display_phone_number,
    )
    return
  }

  const { error: updateError } = await supabaseAdmin()
    .from('whatsapp_config')
    .update({
      quality_event: value.event ?? null,
      messaging_limit_tier: value.current_limit ?? null,
      quality_updated_at: new Date().toISOString(),
    })
    .eq('id', match.id)

  if (updateError) {
    console.error('[webhook] phone_number_quality_update: error updating config:', updateError)
  }
}

/**
 * Entry point for `user_preferences` — resolves the account by
 * `phone_number_id` (present on this field, unlike
 * phone_number_quality_update) then applies each preference entry.
 */
async function processUserPreferencesUpdate(value: UserPreferencesValue) {
  if (!value.user_preferences || value.user_preferences.length === 0) return

  const phoneNumberId = value.metadata?.phone_number_id
  if (!phoneNumberId) {
    console.warn('[webhook] user_preferences missing metadata.phone_number_id')
    return
  }

  const { data: configRows, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id')
    .eq('phone_number_id', phoneNumberId)

  if (configError || !configRows || configRows.length !== 1) {
    console.error(
      `[webhook] user_preferences: expected exactly 1 whatsapp_config for phone_number_id ${phoneNumberId}, found ${configRows?.length ?? 0}`,
      configError,
    )
    return
  }

  const accountId = configRows[0].account_id
  for (const pref of value.user_preferences) {
    await applyUserPreference(accountId, pref)
  }
}

/**
 * Only the `marketing_messages` category is modeled today (migration
 * 042's `contacts.marketing_opted_out`) — any other category is logged
 * and skipped rather than silently mapped to the wrong thing. `"stop"`
 * is the only confirmed `value`; anything else defaults to opted-IN
 * (the safe direction — never silently blocks a contact) and is logged
 * so the real opt-back-in value can be confirmed later.
 */
async function applyUserPreference(accountId: string, pref: UserPreferenceEntry) {
  if (pref.category !== 'marketing_messages') {
    console.warn(`[webhook] user_preferences: unhandled category '${pref.category}'`, pref.wa_id)
    return
  }
  if (pref.value !== 'stop' && pref.value !== 'resume') {
    console.warn(`[webhook] user_preferences: unexpected value '${pref.value}'`, pref.wa_id)
  }
  const optedOut = pref.value === 'stop'

  const phone = normalizePhone(pref.wa_id)
  const contact = await findExistingContact(supabaseAdmin(), accountId, phone)
  if (!contact) {
    console.warn('[webhook] user_preferences: no matching contact for wa_id', pref.wa_id)
    return
  }

  const { error } = await supabaseAdmin()
    .from('contacts')
    .update({
      marketing_opted_out: optedOut,
      marketing_opted_out_at: optedOut ? new Date().toISOString() : null,
    })
    .eq('id', contact.id)

  if (error) {
    console.error('[webhook] user_preferences: error updating contact:', error)
  }
}

// Bucket created by migration 023 for outbound composer attachments;
// reused here so inbound media lands in the same account-scoped storage
// instead of being re-fetched from Meta on every view (Meta media URLs
// are short-lived and the media ID itself eventually expires, so a live
// proxy alone can't serve conversation history indefinitely).
const CHAT_MEDIA_BUCKET = 'chat-media'

/** Strips codec parameters (e.g. `audio/ogg; codecs=opus`) so the value
 *  matches the bucket's `allowed_mime_types` exactly. */
function baseMimeType(mimeType: string): string {
  return mimeType.split(';')[0].trim()
}

function extensionFromMimeType(mimeType: string): string {
  const subtype = baseMimeType(mimeType).split('/')[1] || 'bin'
  const overrides: Record<string, string> = { jpeg: 'jpg', quicktime: 'mov' }
  return overrides[subtype] ?? (subtype.replace(/[^a-z0-9]/gi, '') || 'bin')
}

async function parseMessageContent(
  message: WhatsAppMessage,
  accessToken: string,
  accountId: string
): Promise<{
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  /**
   * For interactive button / list replies: the stable id of the tapped
   * option (whatever we put on the button when sending). Used by the
   * Flows engine to advance the per-contact run; persisted to
   * `messages.interactive_reply_id` so the inbox bubble can render the
   * tap with the right affordance. Null for everything else.
   */
  interactiveReplyId: string | null
}> {
  // getMediaUrl signature is (mediaId, accessToken) — earlier code had
  // the args swapped, so every verification hit an invalid Meta URL and
  // fell through to the catch block, leaving mediaUrl as null. That's
  // why images showed up as empty bubbles in the inbox.
  //
  // Downloads the media from Meta once and persists it to our own
  // `chat-media` bucket, so every later view (reopening the conversation,
  // a different browser, days later) is served from our own Storage
  // instead of hitting Meta again. If persistence fails — the bucket's
  // 16 MB cap or MIME allow-list rejects an unusually large/odd customer
  // file — fall back to the old live-proxy route rather than losing the
  // media outright.
  const verifyAndBuildUrl = async (
    mediaId: string
  ): Promise<string | null> => {
    try {
      const { url, mimeType } = await getMediaUrl({ mediaId, accessToken })
      const { buffer, contentType } = await downloadMedia({
        downloadUrl: url,
        accessToken,
      })
      const resolvedMimeType = baseMimeType(contentType || mimeType)
      const path = buildMediaPath(
        accountId,
        `${mediaId}.${extensionFromMimeType(resolvedMimeType)}`
      )
      const { error: uploadError } = await supabaseAdmin()
        .storage.from(CHAT_MEDIA_BUCKET)
        .upload(path, buffer, {
          contentType: resolvedMimeType,
          cacheControl: '31536000',
          upsert: false,
        })
      if (uploadError) throw new Error(uploadError.message)

      const {
        data: { publicUrl },
      } = supabaseAdmin().storage.from(CHAT_MEDIA_BUCKET).getPublicUrl(path)
      return publicUrl
    } catch (error) {
      console.error(
        `Failed to persist media ${mediaId} to storage, falling back to live proxy:`,
        error instanceof Error ? error.message : error
      )
      // Fallback: verify the media still exists on Meta's side before
      // handing back the proxy URL — same behavior as before this change.
      try {
        await getMediaUrl({ mediaId, accessToken })
        return `/api/whatsapp/media/${mediaId}`
      } catch (verifyError) {
        console.error(
          `Media ${mediaId} unavailable on Meta too:`,
          verifyError instanceof Error ? verifyError.message : verifyError
        )
        return null
      }
    }
  }

  // Default shape — each case overrides only the fields it cares about.
  // Keeps the new `interactiveReplyId` field DRY across every return site.
  const empty = {
    contentText: null,
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
  }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.image.id),
          mediaType: message.image.mime_type,
        }
      }
      return empty

    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.video.id),
          mediaType: message.video.mime_type,
        }
      }
      return empty

    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          mediaUrl: await verifyAndBuildUrl(message.document.id),
          mediaType: message.document.mime_type,
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.audio.id),
          mediaType: message.audio.mime_type,
        }
      }
      return empty

    case 'sticker':
      // Stickers are images under the hood. Treat them as such so the
      // MessageBubble renders the <img>. The caller maps the DB
      // content_type to 'image' for the CHECK constraint.
      if (message.sticker?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.sticker.id),
          mediaType: message.sticker.mime_type,
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'contacts': {
      const shared = message.contacts?.[0]
      const name =
        shared?.name?.formatted_name ||
        [shared?.name?.first_name, shared?.name?.last_name].filter(Boolean).join(' ') ||
        null
      const phone = shared?.phones?.[0]?.phone || shared?.phones?.[0]?.wa_id || null
      const label = [name, phone].filter(Boolean).join(', ')
      return { ...empty, contentText: label ? `[Shared contact: ${label}]` : '[Shared contact]' }
    }

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'interactive': {
      // The customer tapped a reply button or a list row on a message
      // we previously sent. Meta delivers `interactive.button_reply` for
      // 3-button messages and `interactive.list_reply` for list messages.
      // Use the human-readable title as contentText so the inbox bubble
      // renders the tap legibly ("Existing customer"), and stash the
      // stable id separately so the Flows engine can route on it.
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    case 'button':
      // Customer tapped a QUICK_REPLY button on a template we sent.
      // Reuses `interactiveReplyId` (→ messages.interactive_reply_id)
      // so the Flows engine can route on a template button tap too,
      // and so the bubble renders it with the same "↩ button reply"
      // affordance as an interactive-message tap (message-bubble.tsx,
      // case 'interactive').
      return {
        ...empty,
        contentText: message.button?.text || '[Button reply]',
        interactiveReplyId: message.button?.payload || null,
      }

    default: {
      // Raw dump — if Meta uses a field we haven't modeled yet, it still
      // shows up here instead of vanishing into a generic bracket.
      console.warn(
        `[webhook] unsupported inbound message type "${message.type}" (id=${message.id})`,
        JSON.stringify(message),
      )
      const detail = message.errors?.[0]?.error_data?.details ?? message.errors?.[0]?.title
      return {
        ...empty,
        contentText: detail
          ? `[Unsupported message type: ${message.type} (${detail})]`
          : `[Unsupported message type: ${message.type}]`,
      }
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

interface ContactOutcome {
  contact: ContactRow
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean
}

async function findOrCreateContact(
  accountId: string,
  configOwnerUserId: string,
  phone: string,
  name: string,
  waUserId?: string,
  waParentUserId?: string,
): Promise<ContactOutcome | null> {
  // Find an existing contact for this account by phone. The shared
  // helper pre-filters in SQL by the last-8-digit suffix (so we don't
  // pull every contact on every inbound message) then applies the
  // strict `phonesMatch` in JS on the small candidate set. The same
  // helper backs the manual contact form and CSV import, so all three
  // paths agree on what "same number" means (issue #212).
  //
  // Phone is tried first (backward-compatible priority); when absent
  // (customer adopted a WhatsApp username), fall back to the BSUID,
  // which Meta guarantees is always present.
  let existingContact = phone
    ? await findExistingContact(supabaseAdmin(), accountId, phone)
    : null
  const contactByBsuid = waUserId
    ? await findExistingContactByWaUserId(supabaseAdmin(), accountId, waUserId)
    : null

  if (existingContact && contactByBsuid && existingContact.id !== contactByBsuid.id) {
    // Same person split in two: a BSUID-only contact was created while
    // their number was hidden, and now the number matches an older
    // contact. Fold the BSUID one into the phone one (conversation,
    // deals, tags... all move; see public.merge_contacts).
    existingContact = await mergeSplitContact(existingContact, contactByBsuid)
  }
  if (!existingContact) existingContact = contactByBsuid

  if (existingContact) {
    // Backfill whatever we now know that the stored row doesn't —
    // never overwrites a real value with empty. Covers: a BSUID-only
    // contact whose phone later becomes available (or is shared via a
    // `contact_request` message), and a phone-only contact seen for the
    // first time with a username-derived BSUID.
    const patch: Record<string, string> = {}
    if (name && name !== existingContact.name) patch.name = name
    if (phone && !existingContact.phone) patch.phone = phone
    if (waUserId && !existingContact.wa_user_id) patch.wa_user_id = waUserId
    if (waParentUserId && !existingContact.wa_parent_user_id) patch.wa_parent_user_id = waParentUserId
    if (Object.keys(patch).length > 0) {
      await supabaseAdmin()
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
    }
    return { contact: existingContact, wasCreated: false }
  }

  // Create new contact. account_id is the tenancy column;
  // user_id is the NOT NULL FK audit column (no inbound message
  // has a single "user who created" it — we attribute to the
  // WhatsApp config owner as a stable default). `phone` stays NOT NULL
  // (schema unchanged) — '' when only a BSUID is known.
  const { data: newContact, error: createError } = await supabaseAdmin()
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      phone,
      wa_user_id: waUserId || null,
      wa_parent_user_id: waParentUserId || null,
      name: name || phone || null,
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery (or another path)
    // created this contact between our lookup and insert, and a unique
    // index (migration 022 for phone, 045 for wa_user_id) rejected the
    // duplicate. Re-resolve the existing row instead of dropping the
    // message.
    if (isUniqueViolation(createError)) {
      const raced = phone
        ? await findExistingContact(supabaseAdmin(), accountId, phone)
        : null
      const racedByBsuid =
        raced ?? (waUserId ? await findExistingContactByWaUserId(supabaseAdmin(), accountId, waUserId) : null)
      if (racedByBsuid) return { contact: racedByBsuid, wasCreated: false }
    }
    console.error('Error creating contact:', createError)
    return null
  }

  return { contact: newContact, wasCreated: true }
}

/**
 * Merge `duplicate` into `survivor` (same person, two contact rows) and
 * return the merged row. If the merge fails, keep using `survivor` so the
 * message is still delivered; the duplicate stays for a later attempt.
 */
async function mergeSplitContact(
  survivor: ContactRow,
  duplicate: ContactRow,
): Promise<ContactRow> {
  const { error } = await supabaseAdmin().rpc('merge_contacts', {
    p_survivor: survivor.id,
    p_loser: duplicate.id,
  })
  if (error) {
    console.error('[webhook] merge_contacts failed:', error.message, {
      survivor: survivor.id,
      duplicate: duplicate.id,
    })
    return survivor
  }
  const { data: merged } = await supabaseAdmin()
    .from('contacts')
    .select('*')
    .eq('id', survivor.id)
    .single()
  return merged ?? survivor
}

async function findOrCreateConversation(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
) {
  // Look for an existing conversation in this account, oldest-first.
  //
  // We deliberately do NOT use `.single()` here. `.single()` errors on
  // *both* 0 rows and ≥2 rows, and the old code treated any error as
  // "none found" and inserted a new row. So once two conversations
  // existed for a contact (from a race — Meta retries a delivery, or a
  // batch fans out to concurrent runs), every subsequent inbound
  // message errored on the lookup and created yet another conversation,
  // snowballing into a wall of duplicate chats (issue #363).
  //
  // Ordering oldest-first and taking one row makes the lookup resolve to
  // the same canonical survivor the dedup migration (036) keeps, so any
  // pre-existing duplicates converge instead of compounding.
  const { data: existingRows, error: findError } = await supabaseAdmin()
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)

  if (findError) {
    console.error('Error finding conversation:', findError)
    return null
  }

  if (existingRows && existingRows.length > 0) {
    return { conversation: existingRows[0], created: false }
  }

  // Create new conversation. Same tenancy + audit split as
  // findOrCreateContact above.
  const { data: newConv, error: createError } = await supabaseAdmin()
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery created the
    // conversation between our lookup and insert, and the unique index
    // (migration 036) rejected the duplicate. Re-resolve the winning
    // row instead of dropping the message — mirrors findOrCreateContact.
    if (isUniqueViolation(createError)) {
      const { data: raced } = await supabaseAdmin()
        .from('conversations')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)
      if (raced && raced.length > 0) {
        return { conversation: raced[0], created: false }
      }
    }
    console.error('Error creating conversation:', createError)
    return null
  }

  return { conversation: newConv, created: true }
}
