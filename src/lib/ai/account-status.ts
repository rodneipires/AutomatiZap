// ------------------------------------------------------------
// Account AI status is the same for every conversation, so it's cached
// per account and reused across thread switches instead of hitting
// /api/ai/config every time an agent opens a chat in the inbox.
//
// The cache is a plain module-level Map, so it survives client-side
// navigation (e.g. Settings → Inbox) within the same tab — which is
// exactly why it must be explicitly invalidated whenever the AI config
// is saved or removed. Without that, an agent who enables the assistant
// in Settings and switches back to the Inbox in the same session would
// keep seeing the stale "off" status until a full page reload.
// ------------------------------------------------------------
export interface AiAccountStatus {
  autoReplyOn: boolean;
}

const statusCache = new Map<string, AiAccountStatus>();

/** Only *successful* fetches are cached — a transient failure returns a
 *  default without poisoning the cache, so it retries on the next
 *  thread open rather than hiding the banner for the whole session. */
export async function fetchAiAccountStatus(accountId: string): Promise<AiAccountStatus> {
  const cached = statusCache.get(accountId);
  if (cached) return cached;
  try {
    const res = await fetch("/api/ai/config", { cache: "no-store" });
    if (!res.ok) return { autoReplyOn: false }; // don't cache a transient failure
    const j = await res.json();
    const status = {
      // AI auto-reply is "live" only when configured, the master switch
      // is on, and the inbound bot is enabled.
      autoReplyOn: !!(j?.configured && j?.is_active && j?.auto_reply_enabled),
    };
    statusCache.set(accountId, status);
    return status;
  } catch {
    return { autoReplyOn: false }; // don't cache
  }
}

/** Call after saving or removing the account's AI config so the Inbox
 *  banner reflects the change without needing a full page reload. */
export function invalidateAiAccountStatus(accountId: string): void {
  statusCache.delete(accountId);
}
