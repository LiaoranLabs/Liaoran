import {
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

const PLAN_RANK: Record<BillingPlan, number> = {
  free: 0,
  pro: 1,
  max: 2,
};

// The per-plan card action (subscribe / manage / current) wired to Stripe
// checkout + portal. Shared by the billing page and the upgrade dialog's
// plan catalog so both drive the same checkout flow.
export function usePlanCatalogActions(
  usage: BillingUsageResponse,
): Record<BillingPlanId, PlanAction> {
  const { t } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const checkoutBusy = checkout.isPending || portal.isPending;
  const cancellationPending =
    usage.billing.subscription?.cancelAtPeriodEnd === true;
  const canSwitchPlanOnWeb =
    usage.entitlement.plan === "free" ||
    usage.billing.subscription?.provider === "stripe";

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
    PLAN_RANK[plan] < PLAN_RANK[usage.entitlement.plan]
      ? "billing.downgradePlan"
      : "billing.upgradePlan";

  const planActionFor = (plan: Exclude<BillingPlan, "free">): PlanAction => {
    if (usage.entitlement.plan === "free") {
      return {
        disabled: checkoutBusy,
        onClick: ({ interval }) => void redirectToCheckout({ plan, interval }),
      };
    }

    if (usage.entitlement.plan === plan) {
      if (!canSwitchPlanOnWeb) {
        return {
          disabled: true,
          labelKey: "billing.manageInMobileApp",
        };
      }

      if (cancellationPending) {
        return {
          disabled: checkoutBusy,
          labelKey: "billing.resumeSubscription",
          onClick: () => void redirectToPortal(),
        };
      }

      return {
        disabled: checkoutBusy,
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
      disabled: checkoutBusy,
      labelKey: actionLabelFor(plan),
      onClick: () => void redirectToPortal(),
    };
  };

  return {
    free:
      usage.entitlement.plan === "free"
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
