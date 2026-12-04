import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { exchangeEmbeddedSignupCode } from '@/lib/whatsapp/meta-api'
import { finishWhatsAppOnboarding, resolveAccountId } from '@/lib/whatsapp/onboarding'

/**
 * POST /api/whatsapp/embedded-signup
 *
 * Completes Meta's Embedded Signup flow. The frontend's FB.login
 * callback plus the `message` event listener (see
 * whatsapp-embedded-signup.tsx) hand this route the `code` Meta
 * returned along with the waba_id/phone_number_id it selected. This
 * route trades the code for an access token server-side — the app
 * secret never touches the browser — then finishes onboarding through
 * the same shared helper the manual-paste path uses, so the two
 * onboarding methods can't silently drift apart.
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
    const { code, waba_id, phone_number_id, business_id, is_coexistence } = body

    if (!code || !waba_id || !phone_number_id) {
      return NextResponse.json(
        { error: 'code, waba_id and phone_number_id are required' },
        { status: 400 },
      )
    }

    const appId = process.env.META_APP_ID
    const appSecret = process.env.META_APP_SECRET
    if (!appId || !appSecret) {
      return NextResponse.json(
        { error: 'META_APP_ID / META_APP_SECRET are not configured on the server.' },
        { status: 500 },
      )
    }

    let accessToken: string
    try {
      const exchanged = await exchangeEmbeddedSignupCode({ code, appId, appSecret })
      accessToken = exchanged.accessToken
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('Embedded Signup code exchange failed:', message)
      return NextResponse.json(
        { error: `Meta rejected the signup code: ${message}` },
        { status: 400 },
      )
    }

    const result = await finishWhatsAppOnboarding({
      supabase,
      accountId,
      userId: user.id,
      phoneNumberId: phone_number_id,
      wabaId: waba_id,
      accessToken,
      verifyToken: null,
      pin: null,
      onboardingMethod: 'embedded_signup',
      businessId: business_id || null,
      isCoexistence: Boolean(is_coexistence),
    })

    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    console.error('Error in WhatsApp embedded-signup POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
