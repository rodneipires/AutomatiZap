// ============================================================
// Provider-agnostic billing types + contract.
//
// This file is the ONLY thing the rest of the app (API routes, UI)
// is allowed to depend on for billing behavior. It never mentions
// Asaas (or any other gateway) by name — a concrete adapter lives
// under `./providers/*.ts` and implements `PaymentProvider`.
// Switching providers means writing a new adapter + pointing
// `BILLING_PROVIDER` (see `./index.ts`) at it — this file, and the
// DB schema (migration 046), never change.
// ============================================================

/** Our own small, closed status set — never a provider's raw enum. */
export type CanonicalSubscriptionStatus =
  | 'incomplete'
  | 'active'
  | 'past_due'
  | 'canceled';

export type CanonicalPaymentStatus =
  | 'pending'
  | 'paid'
  | 'overdue'
  | 'refunded'
  | 'failed'
  | 'canceled';

export interface CanonicalSubscription {
  providerSubscriptionId: string;
  /** The provider's own customer id for the payer — one of the ways
   *  the webhook route resolves `accountId` for subscription-kind
   *  events (confirmed live that `externalReference` does not
   *  propagate to these), via `billing_customers.
   *  provider_customer_id`. Only populated once some event —
   *  a payment or this subscription's own `providerCheckoutSessionId`
   *  — has resolved and "learned" it. */
  providerCustomerId: string | null;
  /** Confirmed live present on `SUBSCRIPTION_CREATED` at least (Asaas's
   *  docs don't mention it on this object, only on `payment`) — same
   *  role as `CanonicalPayment.providerCheckoutSessionId`: lets a
   *  subscription-kind event resolve `accountId` even if it arrives
   *  before any payment ever has. */
  providerCheckoutSessionId: string | null;
  status: CanonicalSubscriptionStatus;
  currentPeriodEnd: string | null;
}

export interface CanonicalPayment {
  providerPaymentId: string;
  providerSubscriptionId: string | null;
  providerCustomerId: string | null;
  /** The checkout session that produced this payment, if any (only
   *  ever set on the FIRST payment of a subscription — later
   *  recurring charges aren't tied to a checkout session). This is
   *  the reliable link back to `accountId` for that first payment:
   *  confirmed live that `externalReference` does NOT propagate from
   *  the checkout session to the resulting payment, so the webhook
   *  route resolves the account by matching this against
   *  `billing_customers.pending_checkout_session_id` instead. */
  providerCheckoutSessionId: string | null;
  status: CanonicalPaymentStatus;
  amountCents: number;
  currency: string;
  billingType: string | null;
  dueDate: string | null;
  paidAt: string | null;
  invoiceUrl: string | null;
  description: string | null;
}

/**
 * Result of parsing one inbound webhook POST. `accountId` is resolved
 * from the provider's `externalReference` echo — see each adapter's
 * `parseWebhookEvent` for how. `kind: 'unknown'` means "a real event
 * we don't recognize yet" — the webhook route logs and 200s these
 * rather than treating them as errors, per Asaas's own guidance that
 * new event types can appear over time.
 */
export type CanonicalWebhookEvent =
  | { kind: 'payment'; accountId: string | null; payment: CanonicalPayment; raw: unknown }
  | { kind: 'subscription'; accountId: string | null; subscription: CanonicalSubscription; raw: unknown }
  | { kind: 'unknown'; accountId: null; raw: unknown };

/**
 * Billing address — required by Asaas for credit-card charges
 * (confirmed live: a checkout without these fields is rejected with
 * "O campo address deve ser informado." etc.). Kept as its own type
 * since a future provider might need the same shape.
 */
export interface BillingAddress {
  address: string;
  addressNumber: string;
  postalCode: string;
  province: string;
}

/**
 * This carries the customer's raw details (not a pre-created
 * `providerCustomerId`) because Asaas's hosted Checkout Session API
 * has no field to reference an existing customer — it only accepts
 * inline `customerData`, and always spawns its own customer record
 * from it. There is deliberately no "create the customer first" step
 * in this flow: it produced a customer the checkout never actually
 * used, which was the root cause of a real bug (see migration 049).
 * A future provider whose checkout DOES accept an existing customer
 * id can simply ignore the extra fields here and pre-create one
 * itself inside `createCheckoutSession`.
 */
export interface CreateCheckoutInput {
  accountId: string;
  legalName: string;
  taxId: string;
  phone: string;
  email: string;
  billingAddress: BillingAddress;
  planCode: string;
  planName: string;
  cycle: 'monthly' | 'yearly';
  amountCents: number;
  successUrl: string;
  cancelUrl: string;
}

/**
 * The contract every payment gateway adapter must implement. Nothing
 * outside `./providers/*.ts` should know the shape of a provider's
 * raw request/response bodies — everything crossing this boundary is
 * already canonical.
 */
export interface PaymentProvider {
  readonly name: string;

  createCheckoutSession(
    input: CreateCheckoutInput,
  ): Promise<{ checkoutUrl: string; providerSessionId: string }>;

  cancelSubscription(providerSubscriptionId: string): Promise<void>;

  /** Fail-closed: must return `false` if the expected secret/token env var is unset. */
  verifyWebhookRequest(headers: Headers): boolean;

  /** `null` return means malformed JSON, not "unknown event" — those are `kind: 'unknown'`. */
  parseWebhookEvent(rawBody: string): CanonicalWebhookEvent | null;
}
