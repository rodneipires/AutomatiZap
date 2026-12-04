import type { ChatMessage } from './types'

/** Longest the quoted customer message runs before we ellipsize it —
 *  keeps the internal note to a glanceable one-liner. */
const MAX_QUOTE_LEN = 160

/**
 * Build the short internal note the auto-reply bot leaves on a
 * conversation when it hands off to a human. Deterministic — composed
 * from context we already have (no extra LLM call / token spend), so it
 * can't fail or add latency to the handoff.
 *
 * Reads as, e.g.:
 *   "🤖 A IA transferiu a conversa após 2 respostas. Última mensagem do
 *    cliente: “posso falar com um atendente sobre meu reembolso?”
 *
 * Hardcoded in Portuguese (not through next-intl): this runs from the
 * WhatsApp webhook's `after()` block, with no request-scoped locale to
 * read, and it's an internal note for the agent, not customer-facing.
 *
 * `replyCount` is the bot's auto-reply tally for the thread (0 when it
 * bailed on the very first inbound without answering).
 */
export function buildHandoffSummary(args: {
  messages: ChatMessage[]
  replyCount: number
  /** Set when the handoff happened because the current message is a type
   *  the AI can't understand (video, non-PDF document) or an oversized
   *  file — spelled out here so the note isn't a mystery to the agent. */
  unsupportedReason?: string
}): string {
  const { messages, replyCount, unsupportedReason } = args

  const lastCustomer = [...messages]
    .reverse()
    .find((m) => m.role === 'user' && m.content.trim())

  const replies =
    replyCount === 0
      ? 'sem responder'
      : `após ${replyCount} ${replyCount === 1 ? 'resposta' : 'respostas'}`

  const reasonSuffix = unsupportedReason ? ` Motivo: ${unsupportedReason}.` : ''
  const base = `🤖 A IA transferiu a conversa ${replies}.${reasonSuffix}`

  if (!lastCustomer) return base

  const quote = truncate(lastCustomer.content.trim(), MAX_QUOTE_LEN)
  return `${base} Última mensagem do cliente: “${quote}”`
}

function truncate(text: string, max: number): string {
  const collapsed = text.replace(/\s+/g, ' ')
  if (collapsed.length <= max) return collapsed
  return `${collapsed.slice(0, max - 1).trimEnd()}…`
}
