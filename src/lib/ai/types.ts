// ============================================================
// Shared types for the AI reply assistant.
//
// Single-provider (Gemini, on the server's own key) — this is a small
// provider-agnostic surface mostly so the inbox draft route and the
// inbound auto-reply bot don't need to know provider details, and so a
// second provider could be added later without reshaping call sites.
// ============================================================

export type AiProvider = 'gemini'

/**
 * Account AI setup. Produced by `loadAiConfig`. No provider/API key
 * here anymore — there's one server-side key (`GEMINI_API_KEY`), not a
 * per-account BYO key.
 */
export interface AiConfig {
  model: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
}

/** A single conversation turn. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /**
   * Only ever set on the current (just-arrived) message — never on a
   * historical turn: media is never reprocessed on later replies.
   */
  attachment?: { mimeType: string; base64: string }
}

/**
 * Token counts for one provider call. Null when the provider didn't
 * return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
