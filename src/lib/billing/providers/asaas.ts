import crypto from 'node:crypto';
import type {
  PaymentProvider,
  CreateCheckoutInput,
  CanonicalWebhookEvent,
  CanonicalPayment,
  CanonicalSubscription,
  CanonicalPaymentStatus,
  CanonicalSubscriptionStatus,
} from '../provider';

// ============================================================
// Asaas adapter — the ONLY file in this project that knows Asaas's
// field names, status enums, or URLs. Everything crossing back into
// `src/lib/billing/*` or the API routes is already canonical (see
// `../provider.ts`).
//
// API reference confirmed against docs.asaas.com:
//   - Auth: header `access_token: <key>` (not `Authorization`).
//   - Base path includes `/v3` (e.g. `${ASAAS_API_BASE_URL}/v3/checkouts`).
//   - Checkout Sessions have NO field to reference an existing
//     customer id — only inline `customerData`, and always spawn
//     their own customer record from it. There is deliberately no
//     `POST /customers` pre-creation step here — confirmed live that
//     doing so just produces a second, unused customer record and
//     broke webhook account-resolution (migration 049).
//   - Money fields are decimal reais, NOT cents (`value: 199.00`) —
//     our own tables store `amount_cents`, so every boundary crossing
//     divides/multiplies by 100.
// ============================================================

const ASAAS_PAYMENT_STATUS_MAP: Record<string, CanonicalPaymentStatus> = {
  PENDING: 'pending',
  AWAITING_RISK_ANALYSIS: 'pending',
  CONFIRMED: 'paid',
  RECEIVED: 'paid',
  RECEIVED_IN_CASH: 'paid',
  OVERDUE: 'overdue',
  DUNNING_REQUESTED: 'overdue',
  DUNNING_RECEIVED: 'overdue',
  REFUNDED: 'refunded',
  REFUND_REQUESTED: 'refunded',
  REFUND_IN_PROGRESS: 'refunded',
  CHARGEBACK_REQUESTED: 'failed',
  CHARGEBACK_DISPUTE: 'failed',
  AWAITING_CHARGEBACK_REVERSAL: 'failed',
};

/** `PAYMENT_DELETED` has no corresponding `payment.status` value — it's an event, not a status. */
function mapAsaasPaymentStatus(status: string, event?: string): CanonicalPaymentStatus {
  if (event === 'PAYMENT_DELETED') return 'canceled';
  const mapped = ASAAS_PAYMENT_STATUS_MAP[status];
  if (mapped) return mapped;
  console.warn(`[billing/asaas] unmapped payment status "${status}" — defaulting to pending`);
  return 'pending';
}

const ASAAS_SUBSCRIPTION_STATUS_MAP: Record<string, CanonicalSubscriptionStatus> = {
  ACTIVE: 'active',
  // Asaas has no "past due" subscription status — a late payment is
  // only visible via the payment's own OVERDUE status. EXPIRED
  // (end date reached) and INACTIVE (manually deactivated) both mean
  // "not billing anymore" for our purposes.
  EXPIRED: 'canceled',
  INACTIVE: 'canceled',
};

function mapAsaasSubscriptionStatus(status: string, event?: string): CanonicalSubscriptionStatus {
  if (event === 'SUBSCRIPTION_DELETED') return 'canceled';
  const mapped = ASAAS_SUBSCRIPTION_STATUS_MAP[status];
  if (mapped) return mapped;
  console.warn(`[billing/asaas] unmapped subscription status "${status}" — defaulting to incomplete`);
  return 'incomplete';
}

function baseUrl(): string {
  const url = process.env.ASAAS_API_BASE_URL;
  if (!url) {
    throw new Error('[billing/asaas] ASAAS_API_BASE_URL is not set');
  }
  return url.replace(/\/+$/, '');
}

function apiKey(): string {
  const key = process.env.ASAAS_API_KEY;
  if (!key) {
    throw new Error('[billing/asaas] ASAAS_API_KEY is not set');
  }
  return key;
}

async function asaasFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      access_token: apiKey(),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(
      `[billing/asaas] ${init?.method ?? 'GET'} ${path} failed with ${res.status}: ${body}`,
    );
  }
  return res.json() as Promise<T>;
}

interface AsaasCheckoutSessionResponse {
  id: string;
  link: string;
}

interface AsaasPaymentPayload {
  id: string;
  status: string;
  value: number;
  dueDate?: string | null;
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
  billingType?: string | null;
  invoiceUrl?: string | null;
  description?: string | null;
  subscription?: string | null;
  customer?: string | null;
  checkoutSession?: string | null;
  externalReference?: string | null;
}

interface AsaasSubscriptionPayload {
  id: string;
  status: string;
  nextDueDate?: string | null;
  customer?: string | null;
  checkoutSession?: string | null;
  externalReference?: string | null;
}

interface AsaasWebhookBody {
  event: string;
  payment?: AsaasPaymentPayload;
  subscription?: AsaasSubscriptionPayload;
}

function toCanonicalPayment(p: AsaasPaymentPayload, event: string): CanonicalPayment {
  return {
    providerPaymentId: p.id,
    providerSubscriptionId: p.subscription ?? null,
    providerCustomerId: p.customer ?? null,
    providerCheckoutSessionId: p.checkoutSession ?? null,
    status: mapAsaasPaymentStatus(p.status, event),
    amountCents: Math.round(p.value * 100),
    currency: 'BRL',
    billingType: p.billingType ?? null,
    dueDate: p.dueDate ?? null,
    // `paymentDate` is Asaas's settlement date — only set once status
    // reaches RECEIVED (funds actually available), not CONFIRMED
    // (card charge succeeded, funds not yet available). Confirmed
    // live: a CONFIRMED webhook has `paymentDate: null` but
    // `clientPaymentDate` already set — that's "when the customer
    // actually paid," which is what we want to show as paid_at
    // regardless of which of those two statuses this is.
    paidAt: p.clientPaymentDate ?? p.paymentDate ?? null,
    invoiceUrl: p.invoiceUrl ?? null,
    description: p.description ?? null,
  };
}

function toCanonicalSubscription(s: AsaasSubscriptionPayload, event: string): CanonicalSubscription {
  return {
    providerSubscriptionId: s.id,
    providerCustomerId: s.customer ?? null,
    providerCheckoutSessionId: s.checkoutSession ?? null,
    status: mapAsaasSubscriptionStatus(s.status, event),
    currentPeriodEnd: s.nextDueDate ?? null,
  };
}

export class AsaasProvider implements PaymentProvider {
  readonly name = 'asaas';

  async createCheckoutSession(
    input: CreateCheckoutInput,
  ): Promise<{ checkoutUrl: string; providerSessionId: string }> {
    // Confirmed live against the sandbox — three things the docs
    // didn't make clear:
    //   1. The endpoint is `/v3/checkouts`, NOT `/v3/checkoutSessions`
    //      (that name only shows up in the DTO/schema naming, not the
    //      actual path).
    //   2. Asaas rejects PIX for `chargeTypes: RECURRENT` — "O método
    //      de pagamento CREDIT_CARD é o único método de pagamento
    //      permitido para operações RECURRENT". Pix only works for
    //      DETACHED (one-off) charges, so a recurring AutomatiZap
    //      subscription can only be paid by card through this
    //      endpoint (a separate "Pix Automático" product exists on
    //      Asaas's side for recurring Pix debits, out of scope here).
    //   3. A full billing address AND `subscription.nextDueDate` are
    //      required for a card-based RECURRENT checkout, even though
    //      the reference docs list both as optional.
    const session = await asaasFetch<AsaasCheckoutSessionResponse>('/v3/checkouts', {
      method: 'POST',
      body: JSON.stringify({
        billingTypes: ['CREDIT_CARD'],
        chargeTypes: ['RECURRENT'],
        externalReference: input.accountId,
        callback: {
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
        },
        items: [
          {
            name: input.planName,
            quantity: 1,
            value: input.amountCents / 100,
          },
        ],
        customerData: {
          name: input.legalName,
          cpfCnpj: input.taxId,
          email: input.email,
          phone: input.phone,
          address: input.billingAddress.address,
          addressNumber: input.billingAddress.addressNumber,
          postalCode: input.billingAddress.postalCode,
          province: input.billingAddress.province,
        },
        subscription: {
          cycle: input.cycle === 'yearly' ? 'YEARLY' : 'MONTHLY',
          nextDueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        },
      }),
    });
    return { checkoutUrl: session.link, providerSessionId: session.id };
  }

  async cancelSubscription(providerSubscriptionId: string): Promise<void> {
    await asaasFetch<{ deleted: boolean }>(`/v3/subscriptions/${providerSubscriptionId}`, {
      method: 'DELETE',
    });
  }

  verifyWebhookRequest(headers: Headers): boolean {
    const token = process.env.ASAAS_WEBHOOK_TOKEN;
    if (!token) {
      console.error(
        '[billing/asaas] ASAAS_WEBHOOK_TOKEN is not set — rejecting request. ' +
          'Configure the same token both here and in the Asaas webhook settings ' +
          '(Integrações > Webhooks) to enable verification.',
      );
      return false;
    }

    const received = headers.get('asaas-access-token');
    if (!received) return false;

    const a = Buffer.from(received);
    const b = Buffer.from(token);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  parseWebhookEvent(rawBody: string): CanonicalWebhookEvent | null {
    let body: AsaasWebhookBody;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return null;
    }

    if (body.payment) {
      return {
        kind: 'payment',
        accountId: body.payment.externalReference ?? null,
        payment: toCanonicalPayment(body.payment, body.event),
        raw: body,
      };
    }

    if (body.subscription) {
      return {
        kind: 'subscription',
        accountId: body.subscription.externalReference ?? null,
        subscription: toCanonicalSubscription(body.subscription, body.event),
        raw: body,
      };
    }

    return { kind: 'unknown', accountId: null, raw: body };
  }
}
