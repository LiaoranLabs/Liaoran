import {
  resolvePlanAction,
  type BillingCheckoutRequest,
  type BillingInterval,
  type BillingPortalRequest,
  type BillingRedirectResponse,
  type PaidBillingPlan,
  type PlanActionContext,
  type PlanActionKind,
  type TranslationKey,
} from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  billingUsageQueryKey,
  syncStripeBilling,
  useKeepBillingPlan,
  useOpenBillingPortal,
  useStartBillingCheckout,
} from "@/hooks/use-billing-usage";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import type { BillingPlanId, PlanAction } from "./plan-sections";

const stripeReturnKey = "liaoran:stripe-return";

function leaveForStripe(url: string) {
  try {
    sessionStorage.setItem(stripeReturnKey, "1");
  } catch {}
  window.location.assign(url);
}

function returnedFromStripe(): boolean {
  try {
    const pending = sessionStorage.getItem(stripeReturnKey) !== null;
    sessionStorage.removeItem(stripeReturnKey);
    return pending;
  } catch {
    return false;
  }
}

export function useStripeReturnSync() {
  const client = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const paid = searchParams.get("checkout") === "success";
  useEffect(() => {
    const returned = returnedFromStripe();
    if (!returned && !paid) return;
    void syncStripeBilling()
      .catch(() => undefined)
      .then(() => client.invalidateQueries({ queryKey: billingUsageQueryKey }));
    if (paid)
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          next.delete("checkout");
          return next;
        },
        { replace: true },
      );
  }, [client, paid, setSearchParams]);
}

const plansParam = "plans";

export const billingPlansPath = `/settings/billing?${plansParam}=open`;

export function usePlansOpen(): [boolean, (open: boolean) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const setOpen = (open: boolean) =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        if (open) next.set(plansParam, "open");
        else next.delete(plansParam);
        return next;
      },
      { replace: true },
    );
  return [searchParams.get(plansParam) === "open", setOpen];
}

export function useBillingRedirect() {
  const { t } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();

  async function redirect(
    start: () => Promise<BillingRedirectResponse>,
    failedKey: TranslationKey,
  ) {
    try {
      leaveForStripe((await start()).url);
    } catch (error) {
      toast.error(formatApiError(error, t(failedKey)));
    }
  }

  return {
    pending: checkout.isPending || portal.isPending,
    checkout: (input: BillingCheckoutRequest) =>
      redirect(() => checkout.mutateAsync(input), "billing.checkoutFailed"),
    portal: (request?: BillingPortalRequest) =>
      redirect(() => portal.mutateAsync(request), "billing.portalFailed"),
  };
}

export function useKeepPlan() {
  const { t } = useI18n();
  const keep = useKeepBillingPlan();
  return {
    pending: keep.isPending,
    run: () =>
      keep.mutate(undefined, {
        onError: (error) =>
          toast.error(formatApiError(error, t("billing.keepPlanFailed"))),
      }),
  };
}

export function planCatalogActions(
  context: PlanActionContext,
  interval: BillingInterval,
  redirect: ReturnType<typeof useBillingRedirect>,
): Record<BillingPlanId, PlanAction> {
  const currentPlan = context.usage.entitlement.plan;

  const planActionFor = (plan: PaidBillingPlan): PlanAction => {
    const action = resolvePlanAction(context, plan, interval);
    const run: Partial<Record<PlanActionKind, () => void>> = {
      checkout: () => void redirect.checkout({ plan, interval }),
      portalUpdate: () =>
        void redirect.portal({ flow: "update", plan, interval }),
    };
    return {
      current: plan === currentPlan,
      hidden: action.kind === "current",
      disabled: redirect.pending || action.disabled,
      primary: action.primary,
      labelKey: action.labelKey,
      onClick: run[action.kind],
    };
  };

  return {
    free: { hidden: true, current: currentPlan === "free" },
    pro: planActionFor("pro"),
    max: planActionFor("max"),
  };
}
