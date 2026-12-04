import { NextResponse, after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getProvider } from '@/lib/billing'
import { billingAdminClient } from '@/lib/billing/admin-client'
import type {
  CanonicalWebhookEvent,
  CanonicalPayment,
  CanonicalSubscription,
  PaymentProvider,
} from '@/lib/billing/provider'

// Mirrors src/app/api/whatsapp/webhook/route.ts's shape: verify BEFORE
// parsing, defer the actual DB work to `after()` so we ack fast and
// the runtime keeps the function alive until the callback resolves
// (a detached floating promise can be frozen the instant the
// response is sent on Vercel).
export const maxDuration = 60

export async function POST(request: Request) {
  // Read raw body first — matches the Meta webhook's own convention,
  // even though Asaas's own verification here is a plain header
  // token compare rather than an HMAC over the raw bytes.
  const rawBody = await request.text()

  const provider = getProvider()

  if (!provider.verifyWebhookRequest(request.headers)) {
    // 401 (not 200) — so a misconfigured token shows up as a loud
    // failure in Asaas's own delivery dashboard instead of being
    // silently swallowed.
    console.warn('[billing webhook] rejected request with invalid/missing token')
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 })
  }

  const event = provider.parseWebhookEvent(rawBody)
  if (!event) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  after(async () => {
    try {
      await processBillingWebhook(provider, event)
    } catch (error) {
      console.error('[billing webhook] error processing event:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

/**
 * Resolves which account this event belongs to, trying in order:
 *   1. `externalReference` (set to the account's UUID on every
 *      checkout-session call) — kept first in case Asaas ever starts
 *      propagating it, at zero cost if not.
 *   2. `checkoutSessionId` against `billing_customers.
 *      pending_checkout_session_id` — the reliable link for a
 *      payment's FIRST event: confirmed live that `externalReference`
 *      does NOT propagate from the checkout session to the resulting
 *      payment, so this is what actually resolves it in practice.
 *   3. `providerCustomerId` against `billing_customers.
 *      provider_customer_id` — only ever populated by this function
 *      once path 2 has resolved once (see `learnCustomerId` below);
 *      covers every later event (further payments, SUBSCRIPTION_*),
 *      none of which carry a checkout session id.
 *
 * `shouldLearnCustomerId` tells the caller to persist
 * `providerCustomerId` onto the resolved account's `billing_customers`
 * row — there's nothing to correct (no customer was pre-created
 * anymore, see migration 049), just a value to fill in the first time
 * it's known.
 */
async function resolveAccountId(
  admin: SupabaseClient,
  providerName: string,
  externalReferenceAccountId: string | null,
  checkoutSessionId: string | null,
  providerCustomerId: string | null,
): Promise<{ accountId: string | null; shouldLearnCustomerId: boolean }> {
  if (externalReferenceAccountId) {
    return { accountId: externalReferenceAccountId, shouldLearnCustomerId: false }
  }

  if (checkoutSessionId) {
    const { data } = await admin
      .from('billing_customers')
      .select('account_id')
      .eq('provider', providerName)
      .eq('pending_checkout_session_id', checkoutSessionId)
      .maybeSingle()
    if (data) {
      return { accountId: data.account_id as string, shouldLearnCustomerId: true }
    }
  }

  if (providerCustomerId) {
    const { data } = await admin
      .from('billing_customers')
      .select('account_id')
      .eq('provider', providerName)
      .eq('provider_customer_id', providerCustomerId)
      .maybeSingle()
    if (data) {
      return { accountId: data.account_id as string, shouldLearnCustomerId: false }
    }
  }

  return { accountId: null, shouldLearnCustomerId: false }
}

/**
 * Creates the `subscriptions` row the first time this
 * `provider_subscription_id` is seen — using the plan/price stashed
 * in `billing_customers.metadata.pending_checkout` at checkout time,
 * since Asaas's own webhook payloads never echo our plan catalog
 * back to us — or otherwise only patches `status`/`current_period_end`
 * on the existing row. Never overwrites `plan_code`/`cycle`/
 * `amount_cents` once set, so a later event can't clobber them with
 * placeholder values.
 */
async function ensureSubscriptionRow(
  admin: SupabaseClient,
  providerName: string,
  accountId: string,
  providerSubscriptionId: string,
  status: CanonicalSubscription['status'] | null,
  currentPeriodEnd: string | null,
): Promise<string | null> {
  const { data: existing, error: selectError } = await admin
    .from('subscriptions')
    .select('id')
    .eq('provider', providerName)
    .eq('provider_subscription_id', providerSubscriptionId)
    .maybeSingle()

  if (selectError) {
    console.error('[billing webhook] failed to look up subscription:', selectError)
    return null
  }

  if (existing) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (status) patch.status = status
    if (currentPeriodEnd) patch.current_period_end = currentPeriodEnd
    if (status === 'canceled') patch.canceled_at = new Date().toISOString()

    if (Object.keys(patch).length > 1) {
      const { error } = await admin.from('subscriptions').update(patch).eq('id', existing.id)
      if (error) console.error('[billing webhook] failed to update subscription:', error)
    }
    return existing.id as string
  }

  const { data: customerRow } = await admin
    .from('billing_customers')
    .select('metadata')
    .eq('account_id', accountId)
    .eq('provider', providerName)
    .maybeSingle()

  const pending = (customerRow?.metadata as Record<string, unknown> | null)?.pending_checkout as
    | { plan_code?: string; cycle?: string; amount_cents?: number; currency?: string }
    | undefined

  if (!pending) {
    console.error(
      `[billing webhook] no pending_checkout metadata for account ${accountId} — ` +
        `creating subscription ${providerSubscriptionId} with placeholder plan info`,
    )
  }

  const { data: inserted, error: insertError } = await admin
    .from('subscriptions')
    .insert({
      account_id: accountId,
      provider: providerName,
      provider_subscription_id: providerSubscriptionId,
      status: status ?? 'incomplete',
      plan_code: pending?.plan_code ?? 'unknown',
      cycle: pending?.cycle ?? 'monthly',
      amount_cents: pending?.amount_cents ?? 0,
      currency: pending?.currency ?? 'BRL',
      current_period_end: currentPeriodEnd,
    })
    .select('id')
    .single()

  if (insertError) {
    // Concurrent event for the same brand-new subscription raced us —
    // the partial unique index (one open subscription per account)
    // or the plain unique(provider, provider_subscription_id) index
    // would reject a second insert. Re-select rather than fail.
    const { data: raceWinner } = await admin
      .from('subscriptions')
      .select('id')
      .eq('provider', providerName)
      .eq('provider_subscription_id', providerSubscriptionId)
      .maybeSingle()
    if (raceWinner) return raceWinner.id as string

    console.error('[billing webhook] failed to insert subscription:', insertError)
    return null
  }

  return inserted.id as string
}

async function processPaymentEvent(
  admin: SupabaseClient,
  provider: PaymentProvider,
  accountId: string,
  payment: CanonicalPayment,
) {
  let subscriptionId: string | null = null
  if (payment.providerSubscriptionId) {
    // A confirmed/received payment recovers a past_due subscription;
    // an overdue payment demotes an active one. Any other payment
    // status (pending, refunded, failed, canceled) says nothing
    // conclusive about subscription health on its own, so we leave
    // the subscription's status alone in that case (`null`).
    const impliedStatus =
      payment.status === 'paid' ? 'active' : payment.status === 'overdue' ? 'past_due' : null
    subscriptionId = await ensureSubscriptionRow(
      admin,
      provider.name,
      accountId,
      payment.providerSubscriptionId,
      impliedStatus,
      null,
    )
  }

  const { error } = await admin.from('payments').upsert(
    {
      account_id: accountId,
      subscription_id: subscriptionId,
      provider: provider.name,
      provider_payment_id: payment.providerPaymentId,
      status: payment.status,
      amount_cents: payment.amountCents,
      currency: payment.currency,
      billing_type: payment.billingType,
      due_date: payment.dueDate,
      paid_at: payment.paidAt,
      invoice_url: payment.invoiceUrl,
      description: payment.description,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'provider,provider_payment_id' },
  )
  if (error) console.error('[billing webhook] failed to upsert payment:', error)
}

async function processSubscriptionEvent(
  admin: SupabaseClient,
  provider: PaymentProvider,
  accountId: string,
  subscription: CanonicalSubscription,
) {
  await ensureSubscriptionRow(
    admin,
    provider.name,
    accountId,
    subscription.providerSubscriptionId,
    subscription.status,
    subscription.currentPeriodEnd,
  )
}

async function processBillingWebhook(provider: PaymentProvider, event: CanonicalWebhookEvent) {
  if (event.kind === 'unknown') {
    console.warn('[billing webhook] unrecognized event shape, ignoring:', event.raw)
    return
  }

  const admin = billingAdminClient()

  const providerCustomerId =
    event.kind === 'payment' ? event.payment.providerCustomerId : event.subscription.providerCustomerId
  const checkoutSessionId =
    event.kind === 'payment' ? event.payment.providerCheckoutSessionId : event.subscription.providerCheckoutSessionId

  const { accountId, shouldLearnCustomerId } = await resolveAccountId(
    admin,
    provider.name,
    event.accountId,
    checkoutSessionId,
    providerCustomerId,
  )
  if (!accountId) {
    console.error(`[billing webhook] could not resolve account_id for ${event.kind} event`, event.raw)
    return
  }

  if (shouldLearnCustomerId && providerCustomerId) {
    const { error } = await admin
      .from('billing_customers')
      .update({ provider_customer_id: providerCustomerId, updated_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('provider', provider.name)
    if (error) console.error('[billing webhook] failed to save learned provider_customer_id:', error)
  }

  if (event.kind === 'payment') {
    await processPaymentEvent(admin, provider, accountId, event.payment)
  } else {
    await processSubscriptionEvent(admin, provider, accountId, event.subscription)
  }
}
