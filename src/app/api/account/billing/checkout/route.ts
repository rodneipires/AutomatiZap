// ============================================================
// POST /api/account/billing/checkout
//
// Owner only. Ensures a `billing_customers` row exists (validating
// the tax id/phone up front, before redirecting anywhere), then asks
// the active payment provider for a hosted checkout URL and hands it
// back for the browser to redirect to.
//
// Provider-agnostic: this route only talks to `getProvider()` from
// `@/lib/billing` — it never imports a concrete adapter. Swapping
// gateways later doesn't touch this file.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getProvider } from "@/lib/billing";
import { getPlan } from "@/lib/billing/plans";
import { billingAdminClient } from "@/lib/billing/admin-client";
import { getBaseUrl } from "@/lib/base-url";

interface CheckoutBody {
  planCode?: unknown;
  legalName?: unknown;
  taxId?: unknown;
  phone?: unknown;
  address?: unknown;
  addressNumber?: unknown;
  postalCode?: unknown;
  province?: unknown;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("owner");

    const limit = checkRateLimit(
      `billing:checkout:${ctx.userId}`,
      RATE_LIMITS.billingCheckout,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as CheckoutBody | null;

    const planCode = typeof body?.planCode === "string" ? body.planCode : "";
    const plan = getPlan(planCode);
    if (!plan) {
      return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
    }

    const legalName = typeof body?.legalName === "string" ? body.legalName.trim() : "";
    // Client sends masked strings ("(11) 96901-2799", "05203-140") for
    // display — Asaas expects plain digits for these fields.
    const phone = (typeof body?.phone === "string" ? body.phone : "").replace(/\D/g, "");
    const taxId = (typeof body?.taxId === "string" ? body.taxId : "").replace(/\D/g, "");
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    const addressNumber = (typeof body?.addressNumber === "string" ? body.addressNumber : "").replace(/\D/g, "");
    const postalCode = (typeof body?.postalCode === "string" ? body.postalCode : "").replace(/\D/g, "");
    const province = typeof body?.province === "string" ? body.province.trim() : "";

    if (
      !legalName ||
      !phone ||
      (taxId.length !== 11 && taxId.length !== 14) ||
      !address ||
      !addressNumber ||
      postalCode.length !== 8 ||
      !province
    ) {
      return NextResponse.json(
        {
          error:
            "legalName, phone, a valid CPF/CNPJ (taxId), and a full billing address (address, addressNumber, postalCode, province) are required",
        },
        { status: 400 },
      );
    }
    const billingAddress = { address, addressNumber, postalCode, province };

    const {
      data: { user },
    } = await ctx.supabase.auth.getUser();
    const email = user?.email;
    if (!email) {
      return NextResponse.json(
        { error: "No email on file for the current user" },
        { status: 400 },
      );
    }

    const provider = getProvider();

    const admin = billingAdminClient();
    // `metadata.pending_checkout` is how the webhook route learns which
    // plan/price this checkout was for once the resulting subscription
    // shows up — Asaas's subscription/payment webhook payloads don't
    // echo our plan catalog back to us, so we have to stash it
    // ourselves at checkout time rather than guess it later.
    // `provider_customer_id` is left null here — there is no
    // pre-created customer (see CreateCheckoutInput's doc comment);
    // the webhook fills it in once the real one is known.
    const { error: upsertError } = await admin.from("billing_customers").upsert(
      {
        account_id: ctx.accountId,
        provider: provider.name,
        legal_name: legalName,
        tax_id: taxId,
        phone,
        email,
        address,
        address_number: addressNumber,
        postal_code: postalCode,
        province,
        metadata: {
          pending_checkout: {
            plan_code: plan.code,
            cycle: plan.cycle,
            amount_cents: plan.amountCents,
            currency: plan.currency,
            created_at: new Date().toISOString(),
          },
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "account_id,provider" },
    );
    if (upsertError) throw upsertError;

    // Asaas rejects callback.successUrl/cancelUrl that resolve to
    // `localhost` — it requires a real public host, since it's the
    // CUSTOMER's browser that gets redirected there after paying on
    // Asaas's hosted page. `getBaseUrl` prefers `NEXT_PUBLIC_SITE_URL`
    // when set, so setting it locally is what makes it possible to
    // test checkout creation from `npm run dev` at all.
    const origin = getBaseUrl(request, "POST /api/account/billing/checkout");

    const { checkoutUrl, providerSessionId } = await provider.createCheckoutSession({
      accountId: ctx.accountId,
      legalName,
      taxId,
      phone,
      email,
      billingAddress,
      planCode: plan.code,
      planName: plan.name,
      cycle: plan.cycle,
      amountCents: plan.amountCents,
      successUrl: `${origin}/financeiro?checkout=success`,
      cancelUrl: `${origin}/financeiro?checkout=cancel`,
    });

    // Only known once the checkout session exists — a second, small
    // update rather than folding into the upsert above. This is the
    // key the webhook route matches on to resolve `accountId` for the
    // first payment (confirmed live that `externalReference` doesn't
    // propagate to it — see migration 049).
    const { error: sessionUpdateError } = await admin
      .from("billing_customers")
      .update({
        pending_checkout_session_id: providerSessionId,
        updated_at: new Date().toISOString(),
      })
      .eq("account_id", ctx.accountId)
      .eq("provider", provider.name);
    if (sessionUpdateError) throw sessionUpdateError;

    return NextResponse.json({ checkoutUrl });
  } catch (err) {
    return toErrorResponse(err);
  }
}
