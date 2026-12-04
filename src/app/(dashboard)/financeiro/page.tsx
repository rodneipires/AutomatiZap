"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, XCircle } from "lucide-react";

import { RequireRole } from "@/components/auth/require-role";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { maskCep, maskCpfCnpj, maskDigitsOnly, maskPhone } from "@/lib/masks";
import { lookupCep } from "@/lib/viacep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface SubscriptionRow {
  id: string;
  status: "incomplete" | "active" | "past_due" | "canceled";
  plan_code: string;
  cycle: string;
  amount_cents: number;
  currency: string;
  current_period_end: string | null;
  canceled_at: string | null;
  metadata: { cancel_requested_at?: string } | null;
}

interface BillingCustomerRow {
  legal_name: string | null;
  tax_id: string | null;
  phone: string | null;
  address: string | null;
  address_number: string | null;
  postal_code: string | null;
  province: string | null;
}

interface PaymentRow {
  id: string;
  status: "pending" | "paid" | "overdue" | "refunded" | "failed" | "canceled";
  amount_cents: number;
  currency: string;
  due_date: string | null;
  paid_at: string | null;
  invoice_url: string | null;
  description: string | null;
}

// `due_date`/`current_period_end`/`canceled_at` are calendar dates
// (due on the 12th, next charge on the 12th), not "this exact moment
// for you" timestamps — rendering them in the browser's local
// timezone via a plain `toLocaleDateString()` shifts the displayed
// day back by one for anyone west of UTC (e.g. Brazil, UTC-3: UTC
// midnight on the 12th is 9pm local on the 11th). Pinning the
// timezone to UTC for display keeps the calendar date stable
// regardless of where the browser is.
function formatDateUTC(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { timeZone: "UTC" });
}

// `useSearchParams` (for the `?checkout=success|cancel` return param)
// opts this page out of static prerendering unless wrapped in a
// Suspense boundary — same reason src/app/(dashboard)/settings/page.tsx
// does the same split.
export default function FinanceiroPage() {
  return (
    <Suspense fallback={null}>
      <FinanceiroPageInner />
    </Suspense>
  );
}

const STATUS_COLOR: Record<SubscriptionRow["status"], string> = {
  incomplete: "text-muted-foreground",
  active: "text-primary",
  past_due: "text-amber-500",
  canceled: "text-red-400",
};

const PAYMENT_STATUS_COLOR: Record<PaymentRow["status"], string> = {
  pending: "text-muted-foreground",
  paid: "text-primary",
  overdue: "text-amber-500",
  refunded: "text-muted-foreground",
  failed: "text-red-400",
  canceled: "text-muted-foreground",
};

function FinanceiroPageInner() {
  const t = useTranslations("Financeiro.page");
  const { canManageBilling } = useAuth();
  const searchParams = useSearchParams();
  const checkoutParam = searchParams.get("checkout");

  const [loading, setLoading] = useState(true);
  const [subscription, setSubscription] = useState<SubscriptionRow | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);

  const [legalName, setLegalName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [province, setProvince] = useState("");
  const [subscribing, setSubscribing] = useState(false);

  // Resolved city/state, shown read-only under the CEP field once a
  // lookup succeeds — informational only, not sent to Asaas, which
  // already resolves the city itself server-side from postalCode
  // (confirmed: its own checkout page shows the same city/state).
  const [resolvedCity, setResolvedCity] = useState("");
  const [cepLoading, setCepLoading] = useState(false);

  const [canceling, setCanceling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    const digits = postalCode.replace(/\D/g, "");
    if (digits.length !== 8) {
      setResolvedCity("");
      return;
    }
    let cancelled = false;
    setCepLoading(true);
    lookupCep(digits)
      .then((result) => {
        if (cancelled) return;
        if (!result) {
          setResolvedCity("");
          toast.error(t("toastCepNotFound"));
          return;
        }
        // Only fill in what the user hasn't already typed — the CEP
        // lookup is a convenience, not a correction of what they wrote.
        if (!address.trim()) setAddress(result.logradouro);
        if (!province.trim()) setProvince(result.bairro);
        setResolvedCity(result.localidade && result.uf ? `${result.localidade} - ${result.uf}` : "");
      })
      .finally(() => {
        if (!cancelled) setCepLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Only re-run when the CEP itself changes — `address`/`province`
    // are read inside but intentionally excluded so typing in them
    // doesn't re-trigger a lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postalCode]);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/account/billing/status");
      if (res.ok) {
        const data = await res.json();
        setSubscription(data.subscription ?? null);
        setPayments(data.payments ?? []);

        // Pre-fill the subscribe/reactivate form from what's already
        // on file — lets a canceled subscription be reactivated (or a
        // failed first attempt retried) without retyping everything.
        // Only fills fields still empty, so it never clobbers whatever
        // the person is already mid-typing.
        const bc: BillingCustomerRow | null = data.billingCustomer ?? null;
        if (bc) {
          setLegalName((prev) => prev || bc.legal_name || "");
          setTaxId((prev) => prev || (bc.tax_id ? maskCpfCnpj(bc.tax_id) : ""));
          setPhone((prev) => prev || (bc.phone ? maskPhone(bc.phone) : ""));
          setAddress((prev) => prev || bc.address || "");
          setAddressNumber((prev) => prev || bc.address_number || "");
          setPostalCode((prev) => prev || (bc.postal_code ? maskCep(bc.postal_code) : ""));
          setProvince((prev) => prev || bc.province || "");
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  async function handleSubscribe() {
    if (
      !legalName.trim() ||
      !taxId.trim() ||
      !phone.trim() ||
      !address.trim() ||
      !addressNumber.trim() ||
      !postalCode.trim() ||
      !province.trim()
    ) {
      toast.error(t("toastFormRequired"));
      return;
    }
    setSubscribing(true);
    try {
      const res = await fetch("/api/account/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planCode: "pro_monthly",
          legalName: legalName.trim(),
          taxId: taxId.trim(),
          phone: phone.trim(),
          address: address.trim(),
          addressNumber: addressNumber.trim(),
          postalCode: postalCode.trim(),
          province: province.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}) as { error?: string; checkoutUrl?: string });
      if (!res.ok || !payload.checkoutUrl) {
        toast.error(payload?.error || t("toastCheckoutFailed"));
        return;
      }
      window.location.href = payload.checkoutUrl;
    } catch {
      toast.error(t("toastCheckoutFailed"));
    } finally {
      setSubscribing(false);
    }
  }

  async function handleCancel() {
    setCanceling(true);
    try {
      const res = await fetch("/api/account/billing/cancel", { method: "POST" });
      const payload = await res.json().catch(() => ({}) as { error?: string });
      if (!res.ok) {
        toast.error(payload?.error || t("toastCancelFailed"));
        return;
      }
      toast.success(t("toastCancelRequested"));
      setConfirmCancel(false);
      fetchStatus();
    } catch {
      toast.error(t("toastCancelFailed"));
    } finally {
      setCanceling(false);
    }
  }

  const hasOpenSubscription =
    subscription && subscription.status !== "canceled";
  const isCanceled = subscription?.status === "canceled";

  return (
    <RequireRole
      min="owner"
      fallback={<p className="text-sm text-muted-foreground">{t("noAccess")}</p>}
    >
      <div className="space-y-6">
        {checkoutParam === "success" && (
          <div className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary">
            {t("checkoutSuccessBanner")}
          </div>
        )}
        {checkoutParam === "cancel" && (
          <div className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            {t("checkoutCancelBanner")}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-border bg-card p-5">
              <h2 className="text-sm font-medium text-muted-foreground">
                {t("planCardTitle")}
              </h2>

              {hasOpenSubscription && subscription ? (
                <div className="mt-3 space-y-2">
                  <p className={`text-lg font-semibold ${STATUS_COLOR[subscription.status]}`}>
                    {t(`status.${subscription.status}`)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {formatCurrency(subscription.amount_cents / 100, subscription.currency)}
                    {" · "}
                    {t(`cycle.${subscription.cycle}`)}
                  </p>
                  {subscription.current_period_end && (
                    <p className="text-xs text-muted-foreground">
                      {t("nextChargeAt", {
                        date: formatDateUTC(subscription.current_period_end),
                      })}
                    </p>
                  )}
                  {subscription.metadata?.cancel_requested_at && (
                    <p className="text-xs text-amber-500">{t("cancelPending")}</p>
                  )}

                  {canManageBilling && !subscription.metadata?.cancel_requested_at && (
                    <div className="pt-2">
                      {confirmCancel ? (
                        <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                          <span className="text-red-300">{t("cancelConfirmPrompt")}</span>
                          <button
                            type="button"
                            onClick={() => setConfirmCancel(false)}
                            disabled={canceling}
                            className="rounded px-2 py-1 text-muted-foreground hover:bg-muted"
                          >
                            {t("cancelConfirmNo")}
                          </button>
                          <button
                            type="button"
                            onClick={handleCancel}
                            disabled={canceling}
                            className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            {canceling ? t("canceling") : t("cancelConfirmYes")}
                          </button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmCancel(true)}
                          className="border-border bg-transparent text-red-400 hover:bg-red-500/10"
                        >
                          {t("cancelBtn")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {isCanceled && subscription?.canceled_at ? (
                    <p className="flex items-center gap-1.5 text-sm text-red-400">
                      <XCircle className="size-4 shrink-0" />
                      {t("canceledAt", {
                        date: formatDateUTC(subscription.canceled_at),
                      })}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("noSubscription")}</p>
                  )}

                  {canManageBilling && (
                    <div className="max-w-sm space-y-3">
                      <div className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs">
                          {t("form.legalNameLabel")}
                        </Label>
                        <Input
                          value={legalName}
                          onChange={(e) => setLegalName(e.target.value)}
                          placeholder={t("form.legalNamePlaceholder")}
                          className="bg-muted border-border text-foreground h-9 text-sm"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs">
                          {t("form.taxIdLabel")}
                        </Label>
                        <Input
                          value={taxId}
                          onChange={(e) => setTaxId(maskCpfCnpj(e.target.value))}
                          placeholder={t("form.taxIdPlaceholder")}
                          inputMode="numeric"
                          className="bg-muted border-border text-foreground h-9 text-sm"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs">
                          {t("form.phoneLabel")}
                        </Label>
                        <Input
                          value={phone}
                          onChange={(e) => setPhone(maskPhone(e.target.value))}
                          placeholder={t("form.phonePlaceholder")}
                          inputMode="numeric"
                          className="bg-muted border-border text-foreground h-9 text-sm"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs">
                          {t("form.postalCodeLabel")}
                        </Label>
                        <Input
                          value={postalCode}
                          onChange={(e) => setPostalCode(maskCep(e.target.value))}
                          placeholder={t("form.postalCodePlaceholder")}
                          inputMode="numeric"
                          className="bg-muted border-border text-foreground h-9 text-sm"
                        />
                        {cepLoading && (
                          <p className="text-xs text-muted-foreground">{t("form.cepLoading")}</p>
                        )}
                        {!cepLoading && resolvedCity && (
                          <p className="text-xs text-muted-foreground">{resolvedCity}</p>
                        )}
                      </div>
                      <div className="grid grid-cols-[1fr_110px] gap-3">
                        <div className="space-y-1.5">
                          <Label className="text-muted-foreground text-xs">
                            {t("form.addressLabel")}
                          </Label>
                          <Input
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            placeholder={t("form.addressPlaceholder")}
                            className="bg-muted border-border text-foreground h-9 text-sm"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-muted-foreground text-xs">
                            {t("form.addressNumberLabel")}
                          </Label>
                          <Input
                            value={addressNumber}
                            onChange={(e) => setAddressNumber(maskDigitsOnly(e.target.value, 7))}
                            placeholder={t("form.addressNumberPlaceholder")}
                            inputMode="numeric"
                            maxLength={7}
                            className="bg-muted border-border text-foreground h-9 text-sm"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs">
                          {t("form.provinceLabel")}
                        </Label>
                        <Input
                          value={province}
                          onChange={(e) => setProvince(e.target.value)}
                          placeholder={t("form.provincePlaceholder")}
                          className="bg-muted border-border text-foreground h-9 text-sm"
                        />
                      </div>
                      <Button
                        onClick={handleSubscribe}
                        disabled={subscribing}
                        className="bg-primary hover:bg-primary/90 text-primary-foreground"
                      >
                        {subscribing ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : null}
                        {t(isCanceled ? "reactivateBtn" : "subscribeBtn")}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-border bg-card p-5">
              <h2 className="text-sm font-medium text-muted-foreground">
                {t("historyTitle")}
              </h2>

              {payments.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">{t("noPayments")}</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">{t("table.dueDate")}</th>
                        <th className="py-2 pr-4 font-medium">{t("table.amount")}</th>
                        <th className="py-2 pr-4 font-medium">{t("table.status")}</th>
                        <th className="py-2 font-medium">{t("table.invoice")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((payment) => (
                        <tr key={payment.id} className="border-b border-border/50">
                          <td className="py-2 pr-4 text-foreground">
                            {payment.due_date ? formatDateUTC(payment.due_date) : "—"}
                          </td>
                          <td className="py-2 pr-4 text-foreground">
                            {formatCurrency(payment.amount_cents / 100, payment.currency)}
                          </td>
                          <td className={`py-2 pr-4 ${PAYMENT_STATUS_COLOR[payment.status]}`}>
                            {t(`paymentStatus.${payment.status}`)}
                          </td>
                          <td className="py-2">
                            {payment.invoice_url ? (
                              <a
                                href={payment.invoice_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary hover:underline"
                              >
                                {t("table.viewInvoice")}
                              </a>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </RequireRole>
  );
}
