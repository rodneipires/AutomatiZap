import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { verifyPhoneNumber, unsubscribeWabaFromApp, getSubscribedApps } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { finishWhatsAppOnboarding, resolveAccountId, supabaseAdmin } from '@/lib/whatsapp/onboarding'

/**
 * GET /api/whatsapp/config
 *
 * Used by the "Test API Connection" button and by the page to check
 * whether the saved config is healthy. Returns 200 in all non-auth cases
 * so the UI can render an appropriate message rather than show a 500.
 *
 * Response shape:
 *   { connected: true,  phone_info: {...} }
 *   { connected: false, reason: 'no_config',        message: '...' }
 *   { connected: false, reason: 'token_corrupted',  message: '...', needs_reset: true }
 *   { connected: false, reason: 'meta_api_error',   message: '...' }
 */
export async function GET() {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_account',
          message: 'Your profile is not linked to an account.',
        },
        { status: 200 },
      )
    }

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, access_token, status')
      .eq('account_id', accountId)
      .maybeSingle()

    if (configError) {
      console.error('Error fetching whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: 'Failed to fetch configuration' },
        { status: 200 }
      )
    }

    if (!config) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_config',
          message: 'No WhatsApp configuration saved yet. Fill in the form and click Save Configuration.',
        },
        { status: 200 }
      )
    }

    // Try to decrypt the stored token with the current ENCRYPTION_KEY.
    // If this fails, the key changed (or was never consistent across envs).
    let accessToken: string
    try {
      accessToken = decrypt(config.access_token)
    } catch (err) {
      console.error('[whatsapp/config GET] Token decryption failed:', err)
      return NextResponse.json(
        {
          connected: false,
          reason: 'token_corrupted',
          needs_reset: true,
          message:
            'The stored access token cannot be decrypted with the current ENCRYPTION_KEY. This usually means the key changed, or it differs between environments (local vs Hostinger vs Vercel). Click "Reset Configuration" below, then re-save.',
        },
        { status: 200 }
      )
    }

    // Validate credentials against Meta
    try {
      const phoneInfo = await verifyPhoneNumber({
        phoneNumberId: config.phone_number_id,
        accessToken,
      })
      return NextResponse.json({ connected: true, phone_info: phoneInfo })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('[whatsapp/config GET] Meta API verification failed:', message)
      return NextResponse.json(
        {
          connected: false,
          reason: 'meta_api_error',
          message: `Meta API rejected the credentials: ${message}`,
        },
        { status: 200 }
      )
    }
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error)
    return NextResponse.json(
      { connected: false, reason: 'unknown', message: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/whatsapp/config
 *
 * Saves or updates the WhatsApp config for the authenticated user.
 * Verifies credentials with Meta first, then encrypts and stores.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    const body = await request.json()
    const { phone_number_id, waba_id, access_token, verify_token, pin } = body

    if (!access_token || !phone_number_id) {
      return NextResponse.json(
        { error: 'access_token and phone_number_id are required' },
        { status: 400 }
      )
    }

    if (pin !== undefined && pin !== null && pin !== '') {
      if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
        return NextResponse.json(
          { error: 'PIN must be exactly 6 digits.' },
          { status: 400 }
        )
      }
    }

    const result = await finishWhatsAppOnboarding({
      supabase,
      accountId,
      userId: user.id,
      phoneNumberId: phone_number_id,
      wabaId: waba_id || null,
      accessToken: access_token,
      verifyToken: verify_token || null,
      pin: pin || null,
      onboardingMethod: 'manual',
    })

    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    console.error('Error in WhatsApp config POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/whatsapp/config
 *
 * Disconnects WhatsApp for real, not just locally:
 *
 *   1. If no *other* account still uses the same WABA, unsubscribe the
 *      app from its webhooks on Meta's side
 *      (DELETE /{waba_id}/subscribed_apps) — otherwise Meta keeps
 *      routing that WABA's events to us even after we've deleted our
 *      own credentials, and the number stays claimed against this app
 *      for whoever reconnects it next. `waba_id` has no UNIQUE
 *      constraint (see whatsapp_config in 001_initial_schema.sql) —
 *      an agency can legitimately have several accounts/numbers under
 *      the same WABA, and unsubscribing would silently kill webhooks
 *      for all of them, not just the one disconnecting. The
 *      cross-account check needs the service-role client: RLS
 *      (whatsapp_config_select in 017_account_sharing.sql) only lets a
 *      session see its own account's rows, so the shared-WABA case
 *      would otherwise be invisible here — same reasoning as the
 *      phone_number_id conflict check in finishWhatsAppOnboarding.
 *   2. Delete the account's locally-saved message templates. They
 *      aren't scoped to a phone_number_id/waba_id in the schema — just
 *      account-scoped rows carrying a `meta_template_id` from
 *      whichever WABA approved them. If the account reconnects a
 *      *different* number afterwards, those rows would keep showing
 *      as "Approved" while no longer existing on the new WABA,
 *      silently failing every send that uses them.
 *   3. Delete the whatsapp_config row itself.
 *
 * Steps 1 and 2 are best-effort — a failed Meta unsubscribe or a
 * stale template row is a much smaller problem than being stuck
 * unable to disconnect locally, so neither blocks step 3.
 */
export async function DELETE() {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    // Need the WABA id + a working access token to tell Meta to stop
    // routing events here — fetch them before we delete the row that
    // holds them.
    const { data: existingConfig } = await supabase
      .from('whatsapp_config')
      .select('waba_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle()

    if (existingConfig?.waba_id) {
      const { count: sharedByOthers, error: sharedCheckError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('id', { count: 'exact', head: true })
        .eq('waba_id', existingConfig.waba_id)
        .neq('account_id', accountId)

      if (sharedCheckError) {
        // Can't confirm it's safe — err on the side of NOT unsubscribing
        // a WABA other accounts might depend on.
        console.warn(
          'Could not check for other accounts sharing this WABA — skipping unsubscribe:',
          sharedCheckError,
        )
      } else if (sharedByOthers && sharedByOthers > 0) {
        console.log(
          `Skipping Meta unsubscribe for WABA ${existingConfig.waba_id} — ${sharedByOthers} other account(s) still use it.`,
        )
      } else {
        try {
          const accessToken = decrypt(existingConfig.access_token)
          await unsubscribeWabaFromApp({ wabaId: existingConfig.waba_id, accessToken })

          // Don't just trust Meta's 200 — confirm the WABA actually shows
          // no subscribed apps afterwards, the same way verify-registration
          // confirms a *successful* subscribe. Read-only and best-effort:
          // its own failure (e.g. the token got revoked by the unsubscribe
          // itself) is expected and shouldn't be treated as a problem.
          try {
            const remaining = await getSubscribedApps({
              wabaId: existingConfig.waba_id,
              accessToken,
            })
            if (remaining.length > 0) {
              console.warn(
                `Unsubscribe call succeeded but WABA ${existingConfig.waba_id} still lists ${remaining.length} subscribed app(s):`,
                remaining,
              )
            } else {
              console.log(
                `Confirmed: WABA ${existingConfig.waba_id} has no subscribed apps after disconnect.`,
              )
            }
          } catch (verifyErr) {
            console.warn('Could not verify unsubscribe result:', verifyErr)
          }
        } catch (err) {
          // Covers both an undecryptable token (the corrupted-token reset
          // case) and Meta rejecting the call (token already revoked,
          // WABA no longer reachable, etc.) — none of these should block
          // clearing the local connection.
          console.warn('Failed to unsubscribe WABA from app on disconnect:', err)
        }
      }
    }

    // Best-effort: template cleanup shouldn't block disconnecting if it
    // fails for some reason (e.g. RLS edge case) — a stale template row
    // is a much smaller problem than being stuck unable to disconnect.
    const { error: templatesError } = await supabase
      .from('message_templates')
      .delete()
      .eq('account_id', accountId)

    if (templatesError) {
      console.warn('Failed to clear message_templates on disconnect:', templatesError)
    }

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('account_id', accountId)

    if (deleteError) {
      console.error('Error deleting whatsapp_config:', deleteError)
      return NextResponse.json(
        { error: 'Failed to delete configuration' },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in WhatsApp config DELETE:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
