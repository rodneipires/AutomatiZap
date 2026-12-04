// Plan catalog — versioned in code, not a DB table. Plans change
// rarely enough that a migration per price change would be overkill;
// promote to a table later if that assumption stops holding.
//
// `subscriptions.plan_code` only ever stores `code` below. The
// amount actually charged is snapshotted onto each `subscriptions`/
// `payments` row at webhook-ingestion time, so editing `amountCents`
// here later never rewrites billing history — it only affects new
// checkouts.

export interface Plan {
  code: string;
  name: string;
  cycle: 'monthly' | 'yearly';
  amountCents: number;
  currency: string;
}

export const PLANS: readonly Plan[] = [
  {
    code: 'pro_monthly',
    name: 'Pro',
    cycle: 'monthly',
    amountCents: 19900,
    currency: 'BRL',
  },
] as const;

export function getPlan(code: string): Plan | undefined {
  return PLANS.find((plan) => plan.code === code);
}
