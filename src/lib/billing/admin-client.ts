import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Lazy, shared Secret-key client for billing work (checkout route,
// webhook handler). Mirrors the pattern used by the WhatsApp webhook
// handler and src/lib/automations/admin-client.ts — a single instance
// per process, created on first use so a missing env var doesn't
// crash the build.
let _adminClient: SupabaseClient | null = null

export function billingAdminClient(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
    )
  }
  return _adminClient
}
