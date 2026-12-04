// ============================================================
// GET /api/account/billing/status
//
// Any member (viewer+) can see the account's plan status and
// payment history. Reads ONLY from our own `subscriptions`/`payments`
// tables via the caller's RLS-scoped client — never calls the
// provider live. The webhook (src/app/api/billing/webhook/asaas)
// is what keeps these tables in sync; this route just reflects them.
//
// `billingCustomer` (legal name, tax id, phone, address) is ONLY
// included for the owner — it's the same PII collected on the
// subscribe form, saved so a canceled subscription can be reactivated
// without retyping everything, but there's no reason a non-owner
// member needs to see another person's CPF/address just from loading
// this status. `billing_customers` has no RLS SELECT policy at all
// (by design — see migration 046), so it's read via the admin client,
// gated by the `role === 'owner'` check right here instead.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getProvider } from "@/lib/billing";
import { billingAdminClient } from "@/lib/billing/admin-client";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");

    const [subscriptionRes, paymentsRes] = await Promise.all([
      ctx.supabase
        .from("subscriptions")
        .select("*")
        .eq("account_id", ctx.accountId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      ctx.supabase
        .from("payments")
        .select("*")
        .eq("account_id", ctx.accountId)
        .order("due_date", { ascending: false })
        .limit(24),
    ]);

    if (subscriptionRes.error) throw subscriptionRes.error;
    if (paymentsRes.error) throw paymentsRes.error;

    let billingCustomer = null;
    if (ctx.role === "owner") {
      const provider = getProvider();
      const { data } = await billingAdminClient()
        .from("billing_customers")
        .select("legal_name, tax_id, phone, address, address_number, postal_code, province")
        .eq("account_id", ctx.accountId)
        .eq("provider", provider.name)
        .maybeSingle();
      billingCustomer = data ?? null;
    }

    return NextResponse.json({
      subscription: subscriptionRes.data ?? null,
      payments: paymentsRes.data ?? [],
      billingCustomer,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
