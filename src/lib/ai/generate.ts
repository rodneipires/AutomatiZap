import type { AiConfig, AiUsage, ChatMessage, GenerateResult } from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateGemini } from './providers/gemini'
import type { AiTool } from './tools'

const GEMINI_API_KEY = process.env.GEMINI_API_KEY!

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
  /** Function-calling tools the model may use (e.g. the calendar). */
  tools?: AiTool[]
}

/**
 * Generate the next reply for an account. Single-provider (Gemini, on
 * the server's own key — there's no more per-account BYOK), so this is
 * a thin wrapper: build the provider args, call the adapter, parse the
 * handoff sentinel out of the raw text. Throws `AiError` on any
 * provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages, tools } = args
  const result = await generateGemini({
    apiKey: GEMINI_API_KEY,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs: aiRequestTimeoutMs(),
    tools,
  })

  return parseGeneration(result.text, result.usage)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage }
}
