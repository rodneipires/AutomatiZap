import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string
  content_text: string | null
  /** The AI's own transcript of a media message (`transcribeMedia`,
   *  `./transcribe.ts`) — never the inbox UI's caption/filename. */
  ai_transcript: string | null
}

/**
 * The text one row contributes to the AI's history: `content_text` for
 * a text message, or `ai_transcript` for a media message the
 * transcription pipeline already turned into text. Never `content_text`
 * for a media row — that field is what the inbox UI renders (caption /
 * file name), a different thing from what the AI should read as "what
 * the customer said".
 */
function messageText(m: DbMessage): string | null {
  return m.content_type === 'text' ? m.content_text : m.ai_transcript
}

/**
 * Fetch the last N messages of a conversation that have usable text —
 * plain text messages, plus media messages the AI has already
 * transcribed (`ai_transcript` set) — and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. A media message with no
 * transcript yet (never processed, or transcription failed) is still
 * excluded — it carries no text to model.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text, ai_transcript')
    .eq('conversation_id', conversationId)
    .or('content_type.eq.text,ai_transcript.not.is.null')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .map((m) => ({
      role: (m.sender_type === 'customer' ? 'user' : 'assistant') as ChatMessage['role'],
      text: messageText(m),
    }))
    .filter((m): m is { role: ChatMessage['role']; text: string } =>
      Boolean(m.text && m.text.trim()),
    )
    .map((m) => ({ role: m.role, content: m.text.trim() }))
}
