import {
  activeBillingSubscription,
  isPlanUpgrade,
  PLAN_RANK,
  type BillingCheckoutRequest,
  type BillingPlan,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { toast } from "sonner";
import {
  useOpenBillingPortal,
  useStartBillingCheckout,
} from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import type { BillingPlanId, PlanAction } from "./plan-sections";

export function usePlanCatalogActions(
  usage: BillingUsageResponse,
): Record<BillingPlanId, PlanAction> {
  const { t } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const checkoutBusy = checkout.isPending || portal.isPending;
  const subscription = activeBillingSubscription(usage.billing.subscription);
  const currentPlan = usage.entitlement.plan;
  const cancellationPending = subscription?.cancelAtPeriodEnd === true;
  const canSwitchPlanOnWeb =
    !subscription || subscription.provider === "stripe";

  async function redirectToCheckout(input: BillingCheckoutRequest) {
    try {
      const { url } = await checkout.mutateAsync(input);
      window.location.assign(url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("billing.checkoutFailed"),
      );
    }
  }

  async function redirectToPortal() {
    try {
      const { url } = await portal.mutateAsync();
      window.location.assign(url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("billing.portalFailed"),
      );
    }
  }

  const actionLabelFor = (plan: BillingPlan) =>
    PLAN_RANK[plan] < PLAN_RANK[currentPlan]
      ? "billing.downgradePlan"
      : "billing.upgradePlan";

  const planActionFor = (plan: Exclude<BillingPlan, "free">): PlanAction => {
    if (!subscription) {
      return {
        disabled: checkoutBusy || !usage.billing.checkoutAvailable,
        primary: isPlanUpgrade(currentPlan, plan),
        labelKey: actionLabelFor(plan),
        onClick: ({ interval }) => void redirectToCheckout({ plan, interval }),
      };
    }

    if (subscription.plan === plan) {
      if (!canSwitchPlanOnWeb) {
        return {
          disabled: true,
          labelKey: "billing.manageInMobileApp",
        };
      }

      if (cancellationPending) {
        return {
          disabled: checkoutBusy || !usage.billing.portalAvailable,
          labelKey: "billing.resumeSubscription",
          primary: true,
          onClick: () => void redirectToPortal(),
        };
      }

      return {
        disabled: checkoutBusy || !usage.billing.portalAvailable,
        labelKey: "billing.cancelSubscription",
        onClick: () => void redirectToPortal(),
      };
    }

    if (!canSwitchPlanOnWeb) {
      return {
        disabled: true,
        labelKey: "billing.manageInMobileApp",
      };
    }

    return {
      disabled: checkoutBusy || !usage.billing.portalAvailable,
      primary: isPlanUpgrade(currentPlan, plan),
      labelKey: actionLabelFor(plan),
      onClick: () => void redirectToPortal(),
    };
  };

  return {
    free:
      currentPlan === "free"
        ? {
            href: "/today",
            disabled: true,
            labelKey: "billing.currentPlan",
          }
        : {
            hidden: true,
          },
    pro: planActionFor("pro"),
    max: planActionFor("max"),
  };
}
