import type { AiConfig, AiUsage } from './types'
import { aiRequestTimeoutMs } from './defaults'
import { generateGemini } from './providers/gemini'

const GEMINI_API_KEY = process.env.GEMINI_API_KEY!

/**
 * Fixed, per-type instruction for turning one media message into plain
 * text. English, like every other system prompt in this app
 * (`./defaults.ts`) — only the handoff note (read by a human agent) is
 * PT. Deliberately literal/faithful, never an interpretation: this text
 * stands in for the customer's own words, and understanding-in-context
 * (references to earlier turns, etc.) happens later, in the reply
 * generation call that sees the full history — the same place it
 * already happens for plain text.
 */
const INSTRUCTIONS: Record<'image' | 'audio' | 'document', string> = {
  audio:
    'Transcribe literally what is said in this audio clip. If there is no intelligible speech, briefly describe what is heard instead. Reply with only the resulting text — no commentary, no quotes.',
  image:
    "Describe this image's content objectively, including any visible text. Reply with only the resulting text — no commentary, no quotes.",
  document:
    'Extract the relevant text content from this PDF. Reply with only the resulting text — no commentary, no quotes.',
}

export interface TranscribeMediaArgs {
  /** Reuses the account's already-configured model and the shared
   *  request timeout — same pair `generateReply` uses, no new model
   *  configuration surface. */
  config: AiConfig
  contentType: 'image' | 'audio' | 'document'
  mimeType: string
  base64: string
  /** The customer's own caption sent alongside the media, if any. */
  caption: string | null
}

export interface TranscribeMediaResult {
  text: string
  usage: AiUsage | null
}

/**
 * Turn one media message into plain text, faithfully — no conversation
 * history, no interpretation. The result stands in for the customer's
 * own text message from here on, so the rest of the AI pipeline
 * (knowledge search, history, handoff notes) needs no media-specific
 * logic.
 *
 * Never throws: any provider failure (network, timeout, empty response)
 * returns `null` — same contract as `fetchMediaAsBase64` (`./media.ts`)
 * — so the caller has one signal to branch on, not an exception to
 * catch inside an already-defensive dispatch path.
 */
export async function transcribeMedia(
  args: TranscribeMediaArgs,
): Promise<TranscribeMediaResult | null> {
  const { config, contentType, mimeType, base64, caption } = args
  const systemPrompt = caption
    ? `${INSTRUCTIONS[contentType]} The customer included this caption: "${caption}"`
    : INSTRUCTIONS[contentType]

  try {
    const result = await generateGemini({
      apiKey: GEMINI_API_KEY,
      model: config.model,
      systemPrompt,
      messages: [{ role: 'user', content: '', attachment: { mimeType, base64 } }],
      timeoutMs: aiRequestTimeoutMs(),
    })
    return { text: result.text, usage: result.usage }
  } catch (err) {
    console.error('[ai transcribe] transcribeMedia failed:', err)
    return null
  }
}
