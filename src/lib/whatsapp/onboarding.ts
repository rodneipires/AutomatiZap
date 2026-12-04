import { randomInt } from 'crypto'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import {
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
  type MetaPhoneInfo,
} from '@/lib/whatsapp/meta-api'
import { encrypt } from '@/lib/whatsapp/encryption'

/**
 * Resolve the caller's account_id from their profile. Shared by every
 * whatsapp/* route (config, embedded-signup, verify-registration) so
 * the account resolution rule lives in exactly one place.
 *
 * Returns null if the user has no profile or no account; callers
 * should treat that the same as "not connected".
 */
export async function resolveAccountId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data?.account_id) return null
  return data.account_id as string
}

// Lazy-initialised service-role client. We need it to detect a
// phone_number_id already claimed by a *different* account — under
// RLS, the caller's own session can't see other accounts' rows, so
// the conflict would be invisible without the service role. Exported
// for the same reason elsewhere: the DELETE /api/whatsapp/config route
// needs it to check whether a waba_id is still in use by another
// account before unsubscribing the app from it on disconnect.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
export function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
    )
  }
  return _adminClient
}

export interface FinishWhatsAppOnboardingArgs {
  supabase: Awaited<ReturnType<typeof createClient>>
  accountId: string
  userId: string
  phoneNumberId: string
  wabaId: string | null
  accessToken: string
  verifyToken: string | null
  /** 6-digit 2FA PIN. Ignored entirely when isCoexistence is true. */
  pin: string | null
  onboardingMethod: 'manual' | 'embedded_signup'
  /** Meta Business Manager ID the WABA was shared under (Embedded Signup only). */
  businessId?: string | null
  isCoexistence?: boolean
}

export interface FinishWhatsAppOnboardingResult {
  status: number
  body: Record<string, unknown>
}

/**
 * Decide which PIN (if any) to use for the /register call.
 *
 * - An explicitly supplied PIN always wins (manual re-registration with a
 *   rotated 2FA PIN).
 * - Embedded Signup never collects a PIN from its UI, but per Meta's docs a
 *   number with no 2FA configured yet — the normal state right after
 *   Embedded Signup creates a brand-new number — accepts ANY 6-digit PIN on
 *   /register, and that value simply becomes the number's 2FA PIN going
 *   forward. So instead of skipping registration, generate one.
 * - The manual/paste path (no UI today) keeps skipping when no PIN is
 *   given: some Meta Developer Console TEST numbers don't expose a 2FA PIN
 *   to set at all, and requiring one made them impossible to connect
 *   (issue #242).
 */
export function resolveRegistrationPin(
  pin: string | null,
  onboardingMethod: 'manual' | 'embedded_signup',
): string | null {
  if (typeof pin === 'string' && pin.length > 0) return pin
  if (onboardingMethod === 'embedded_signup') {
    return randomInt(100000, 1000000).toString()
  }
  return null
}

/**
 * Everything that has to happen after we have a verified
 * phone_number_id + access_token, regardless of how they were
 * obtained (manual paste or Embedded Signup): conflict check, Meta
 * verification, encryption, /register, /subscribed_apps, and the
 * upsert into whatsapp_config. Both `POST /api/whatsapp/config` and
 * `POST /api/whatsapp/embedded-signup` call this so the two onboarding
 * paths can never silently drift apart.
 */
export async function finishWhatsAppOnboarding(
  args: FinishWhatsAppOnboardingArgs,
): Promise<FinishWhatsAppOnboardingResult> {
  const {
    supabase,
    accountId,
    userId,
    phoneNumberId,
    wabaId,
    accessToken,
    verifyToken,
    pin,
    onboardingMethod,
    businessId,
    isCoexistence,
  } = args

  // Reject if another account has already claimed this phone_number_id.
  // crmrod is single-tenant-per-WhatsApp-number — letting two accounts
  // bind the same number causes the webhook's `.single()` lookup to
  // throw PGRST116 ("multiple rows"), silently dropping every inbound
  // message. See issue #136.
  const { data: claimed, error: claimedError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id')
    .eq('phone_number_id', phoneNumberId)
    .neq('account_id', accountId)
    .maybeSingle()

  if (claimedError) {
    console.error('Error checking phone_number_id ownership:', claimedError)
    return { status: 500, body: { error: 'Failed to validate configuration' } }
  }

  if (claimed) {
    return {
      status: 409,
      body: {
        error:
          'This WhatsApp phone number is already linked to another account on this instance. Each phone number can only be connected to one crmrod user.',
      },
    }
  }

  // Verify credentials with Meta BEFORE saving
  let phoneInfo: MetaPhoneInfo
  try {
    phoneInfo = await verifyPhoneNumber({ phoneNumberId, accessToken })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown Meta API error'
    console.error('Meta API verification failed during save:', message)
    return { status: 400, body: { error: `Meta API error: ${message}` } }
  }

  // Encrypt sensitive tokens before storing
  let encryptedAccessToken: string
  let encryptedVerifyToken: string | null
  try {
    encryptedAccessToken = encrypt(accessToken)
    encryptedVerifyToken = verifyToken ? encrypt(verifyToken) : null
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown encryption error'
    console.error('Encryption failed:', message)
    return {
      status: 500,
      body: {
        error:
          'Failed to encrypt token. Check that ENCRYPTION_KEY is a valid 64-character hex string in your environment variables.',
      },
    }
  }

  // Look up any pre-existing row for this account so we know whether
  // this number is already registered with Meta — if so we can skip
  // /register when the caller didn't provide a PIN this time around.
  const { data: existing } = await supabase
    .from('whatsapp_config')
    .select('id, registered_at, phone_number_id')
    .eq('account_id', accountId)
    .maybeSingle()

  const sameNumber =
    existing?.phone_number_id === phoneNumberId && existing?.registered_at != null

  let registeredAt: string | null = existing?.registered_at ?? null
  let registrationError: string | null = null
  // True when registration was deliberately not attempted — either no
  // PIN was supplied, or this is a coexistence number. Distinct from
  // registrationError — not a failure, just an incomplete-but-valid save.
  let registrationSkipped = false

  if (isCoexistence) {
    // Coexistence numbers stay live on the consumer WhatsApp Business
    // app — the PIN-based /register call is for claiming a number
    // exclusively for the Cloud API and does not apply here. Meta
    // wires delivery through a different sync mechanism instead.
    // Confirmed working end-to-end via a real Coexistence connection +
    // extensive message/echo/status testing — skipping /register here
    // does not block webhook delivery.
    registrationSkipped = true
  } else {
    // Attempted on first save AND whenever a fresh PIN is supplied
    // (e.g. rotated 2FA PIN in Meta Manager). Skipped when the same
    // number is already registered and no PIN was supplied — re-
    // registering an already-active number with a stale PIN would
    // actually fail and undo the active subscription.
    const needsRegistration = !sameNumber || (typeof pin === 'string' && pin.length > 0)
    if (needsRegistration) {
      const effectivePin = resolveRegistrationPin(pin, onboardingMethod)
      if (!effectivePin) {
        // No PIN available and this isn't Embedded Signup (see
        // resolveRegistrationPin's manual/TEST-number carve-out, issue
        // #242). Treat as best-effort: skip it, save the (already
        // Meta-verified) credentials as connected, and leave
        // registered_at null.
        registrationSkipped = true
      } else {
        try {
          await registerPhoneNumber({ phoneNumberId, accessToken, pin: effectivePin })
          registeredAt = new Date().toISOString()
        } catch (err) {
          registrationError =
            err instanceof Error ? err.message : 'Unknown Meta API error'
          console.error('Phone number /register failed:', registrationError)
          // Deliberately fall through and still save the row so the
          // caller can retry without re-entering everything.
        }
      }
    }
  }

  // Subscribe the WABA to this app. Idempotent on Meta's side, so we
  // call on every save and persist the timestamp. Skipped only when
  // there's no waba_id.
  let subscribedAppsAt: string | null = null
  if (wabaId) {
    try {
      await subscribeWabaToApp({ wabaId, accessToken })
      subscribedAppsAt = new Date().toISOString()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('WABA subscribed_apps failed (non-fatal):', message)
    }
  }

  // Persist everything in one shot. If /register failed we still
  // store the credentials and the error so the caller can guide the
  // user through a retry.
  const baseRow = {
    phone_number_id: phoneNumberId,
    waba_id: wabaId || null,
    access_token: encryptedAccessToken,
    verify_token: encryptedVerifyToken,
    status: registrationError ? 'disconnected' : 'connected',
    connected_at: registrationError ? null : new Date().toISOString(),
    registered_at: registrationError ? null : registeredAt,
    subscribed_apps_at: subscribedAppsAt ?? null,
    last_registration_error: registrationError,
    onboarding_method: onboardingMethod,
    business_id: businessId || null,
    is_coexistence: Boolean(isCoexistence),
    // Human-readable number + WhatsApp Business display name, straight
    // from the verifyPhoneNumber() call above — free to persist since
    // we already fetched it to validate the credentials. Applies to
    // both onboarding paths (manual + Embedded Signup) and to
    // coexistence numbers alike, since verifyPhoneNumber runs
    // unconditionally before this point.
    display_phone_number: phoneInfo.display_phone_number ?? null,
    verified_name: phoneInfo.verified_name ?? null,
    // GREEN/YELLOW/RED — same free-to-persist reasoning as the two
    // fields above (migration 044).
    quality_rating: phoneInfo.quality_rating ?? null,
    updated_at: new Date().toISOString(),
  }

  if (existing) {
    const { error: updateError } = await supabase
      .from('whatsapp_config')
      .update(baseRow)
      .eq('account_id', accountId)

    if (updateError) {
      console.error('Error updating whatsapp_config:', updateError)
      return { status: 500, body: { error: 'Failed to update configuration' } }
    }
  } else {
    // Insert with both columns: `account_id` is the tenancy key
    // (NOT NULL post-017, UNIQUE so duplicates trip the constraint
    // up-front), `user_id` is the audit column identifying which
    // member of the account completed onboarding.
    const { error: insertError } = await supabase
      .from('whatsapp_config')
      .insert({ account_id: accountId, user_id: userId, ...baseRow })

    if (insertError) {
      console.error('Error inserting whatsapp_config:', insertError)
      return { status: 500, body: { error: 'Failed to save configuration' } }
    }
  }

  if (registrationError) {
    // Save succeeded but the number isn't actually live. Return a
    // structured error so the caller can show the specific
    // remediation step instead of a generic toast.
    return {
      status: 200,
      body: {
        success: false,
        saved: true,
        registered: false,
        registration_error: registrationError,
        phone_info: phoneInfo,
      },
    }
  }

  return {
    status: 200,
    body: {
      success: true,
      saved: true,
      registered: registeredAt != null,
      registration_skipped: registrationSkipped,
      phone_info: phoneInfo,
    },
  }
}
