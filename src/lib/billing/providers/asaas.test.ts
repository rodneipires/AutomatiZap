import { describe, expect, it, afterEach } from "vitest";
import { AsaasProvider } from "./asaas";

function paymentBody(
  event: string,
  status: string,
  overrides: Record<string, unknown> = {},
) {
  return JSON.stringify({
    id: "evt_1",
    event,
    dateCreated: "2026-08-08 10:00:00",
    account: { id: "acc_1", ownerId: null },
    payment: {
      id: "pay_1",
      customer: "cus_1",
      subscription: "sub_1",
      checkoutSession: "checkout_1",
      value: 100,
      status,
      billingType: "CREDIT_CARD",
      dueDate: "2026-08-08",
      paymentDate: null,
      invoiceUrl: "https://example.com/invoice",
      description: "desc",
      externalReference: "account-123",
      ...overrides,
    },
  });
}

function subscriptionBody(
  event: string,
  status: string,
  overrides: Record<string, unknown> = {},
) {
  return JSON.stringify({
    id: "evt_2",
    event,
    dateCreated: "2026-08-08 10:00:00",
    account: { id: "acc_1", ownerId: null },
    subscription: {
      id: "sub_1",
      customer: "cus_1",
      checkoutSession: "checkout_1",
      status,
      nextDueDate: "2026-09-08",
      externalReference: "account-123",
      ...overrides,
    },
  });
}

describe("AsaasProvider.parseWebhookEvent", () => {
  const provider = new AsaasProvider();

  it("returns null for malformed JSON", () => {
    expect(provider.parseWebhookEvent("not json")).toBeNull();
  });

  it("returns kind 'unknown' for a body with neither payment nor subscription", () => {
    const event = provider.parseWebhookEvent(JSON.stringify({ event: "SOMETHING_ELSE" }));
    expect(event?.kind).toBe("unknown");
  });

  it.each([
    ["PENDING", "pending"],
    ["AWAITING_RISK_ANALYSIS", "pending"],
    ["CONFIRMED", "paid"],
    ["RECEIVED", "paid"],
    ["RECEIVED_IN_CASH", "paid"],
    ["OVERDUE", "overdue"],
    ["DUNNING_REQUESTED", "overdue"],
    ["DUNNING_RECEIVED", "overdue"],
    ["REFUNDED", "refunded"],
    ["REFUND_REQUESTED", "refunded"],
    ["REFUND_IN_PROGRESS", "refunded"],
    ["CHARGEBACK_REQUESTED", "failed"],
    ["CHARGEBACK_DISPUTE", "failed"],
    ["AWAITING_CHARGEBACK_REVERSAL", "failed"],
  ])("maps Asaas payment status %s to canonical %s", (asaasStatus, canonical) => {
    const event = provider.parseWebhookEvent(paymentBody("PAYMENT_UPDATED", asaasStatus));
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") {
      expect(event.payment.status).toBe(canonical);
      expect(event.payment.providerPaymentId).toBe("pay_1");
      expect(event.payment.providerSubscriptionId).toBe("sub_1");
      expect(event.payment.providerCustomerId).toBe("cus_1");
      expect(event.payment.providerCheckoutSessionId).toBe("checkout_1");
      expect(event.accountId).toBe("account-123");
    }
  });

  it("prefers clientPaymentDate over paymentDate for paidAt (confirmed live: a CONFIRMED payment has paymentDate:null but clientPaymentDate set)", () => {
    const event = provider.parseWebhookEvent(
      paymentBody("PAYMENT_CONFIRMED", "CONFIRMED", {
        paymentDate: null,
        clientPaymentDate: "2026-08-11",
      }),
    );
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") expect(event.payment.paidAt).toBe("2026-08-11");
  });

  it("falls back to paymentDate when clientPaymentDate is absent", () => {
    const event = provider.parseWebhookEvent(
      paymentBody("PAYMENT_RECEIVED", "RECEIVED", {
        paymentDate: "2026-08-12",
        clientPaymentDate: null,
      }),
    );
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") expect(event.payment.paidAt).toBe("2026-08-12");
  });

  it("still extracts checkoutSession when externalReference is absent (confirmed live: Asaas doesn't propagate externalReference to the payment)", () => {
    const event = provider.parseWebhookEvent(
      paymentBody("PAYMENT_CONFIRMED", "CONFIRMED", { externalReference: null }),
    );
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") {
      expect(event.accountId).toBeNull();
      expect(event.payment.providerCheckoutSessionId).toBe("checkout_1");
      expect(event.payment.providerCustomerId).toBe("cus_1");
    }
  });

  it("defaults an unrecognized payment status to 'pending' rather than throwing", () => {
    const event = provider.parseWebhookEvent(paymentBody("PAYMENT_UPDATED", "SOME_NEW_STATUS"));
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") expect(event.payment.status).toBe("pending");
  });

  it("maps PAYMENT_DELETED to 'canceled' regardless of the status field", () => {
    const event = provider.parseWebhookEvent(paymentBody("PAYMENT_DELETED", "PENDING"));
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") expect(event.payment.status).toBe("canceled");
  });

  it("converts the payment value (reais) into amountCents", () => {
    const event = provider.parseWebhookEvent(
      paymentBody("PAYMENT_CREATED", "PENDING", { value: 199 }),
    );
    expect(event?.kind).toBe("payment");
    if (event?.kind === "payment") expect(event.payment.amountCents).toBe(19900);
  });

  it.each([
    ["ACTIVE", "active"],
    ["EXPIRED", "canceled"],
    ["INACTIVE", "canceled"],
  ])("maps Asaas subscription status %s to canonical %s", (asaasStatus, canonical) => {
    const event = provider.parseWebhookEvent(subscriptionBody("SUBSCRIPTION_UPDATED", asaasStatus));
    expect(event?.kind).toBe("subscription");
    if (event?.kind === "subscription") {
      expect(event.subscription.status).toBe(canonical);
      expect(event.subscription.providerSubscriptionId).toBe("sub_1");
      expect(event.subscription.providerCheckoutSessionId).toBe("checkout_1");
      expect(event.accountId).toBe("account-123");
    }
  });

  it("maps SUBSCRIPTION_DELETED to 'canceled' regardless of the status field", () => {
    const event = provider.parseWebhookEvent(subscriptionBody("SUBSCRIPTION_DELETED", "ACTIVE"));
    expect(event?.kind).toBe("subscription");
    if (event?.kind === "subscription") expect(event.subscription.status).toBe("canceled");
  });
});

describe("AsaasProvider.verifyWebhookRequest", () => {
  const provider = new AsaasProvider();
  const originalToken = process.env.ASAAS_WEBHOOK_TOKEN;

  afterEach(() => {
    if (originalToken === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
    else process.env.ASAAS_WEBHOOK_TOKEN = originalToken;
  });

  it("fails closed when ASAAS_WEBHOOK_TOKEN is not set", () => {
    delete process.env.ASAAS_WEBHOOK_TOKEN;
    const headers = new Headers({ "asaas-access-token": "anything" });
    expect(provider.verifyWebhookRequest(headers)).toBe(false);
  });

  it("rejects a missing header", () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "secret-token";
    expect(provider.verifyWebhookRequest(new Headers())).toBe(false);
  });

  it("rejects a mismatched token", () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "secret-token";
    const headers = new Headers({ "asaas-access-token": "wrong-token" });
    expect(provider.verifyWebhookRequest(headers)).toBe(false);
  });

  it("accepts a matching token", () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "secret-token";
    const headers = new Headers({ "asaas-access-token": "secret-token" });
    expect(provider.verifyWebhookRequest(headers)).toBe(true);
  });
});
