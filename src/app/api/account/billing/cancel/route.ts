// ============================================================
// POST /api/account/billing/cancel
//
// Owner only. Asks the provider to cancel the account's open
// subscription. Deliberately does NOT flip `subscriptions.status`
// locally — the webhook is the source of truth for that. This route
// only stamps `metadata.cancel_requested_at` so the UI can show a
// "cancelling…" state while it waits for the webhook to land.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getProvider } from "@/lib/billing";
import { billingAdminClient } from "@/lib/billing/admin-client";

export async function POST() {
  try {
    const ctx = await requireRole("owner");

    const limit = checkRateLimit(
      `billing:cancel:${ctx.userId}`,
      RATE_LIMITS.billingCheckout,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { data: subscription, error } = await ctx.supabase
      .from("subscriptions")
      .select("id, provider_subscription_id, metadata")
      .eq("account_id", ctx.accountId)
      .in("status", ["incomplete", "active", "past_due"])
      .maybeSingle();
    if (error) throw error;
    if (!subscription) {
      return NextResponse.json({ error: "No active subscription" }, { status: 404 });
    }

    const provider = getProvider();
    await provider.cancelSubscription(subscription.provider_subscription_id);

    const admin = billingAdminClient();
    const existingMetadata = (subscription.metadata as Record<string, unknown> | null) ?? {};
    const { error: updateError } = await admin
      .from("subscriptions")
      .update({
        metadata: { ...existingMetadata, cancel_requested_at: new Date().toISOString() },
        updated_at: new Date().toISOString(),
      })
      .eq("id", subscription.id);
    if (updateError) throw updateError;

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
