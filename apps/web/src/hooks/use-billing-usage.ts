import {
  BillingRedirectResponseSchema,
  BillingUsageResponseSchema,
  type BillingCheckoutRequest,
  type BillingPlan,
  type BillingRedirectResponse,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export type PlanQuotaLimits = { workspaceBytes: number; maxFileBytes: number };
export type PlanQuotasResponse = Record<BillingPlan, PlanQuotaLimits>;

// Public plan storage/upload limits, sourced from the server's
// BILLING_PLAN_QUOTAS_JSON so pricing copy stays in sync with enforcement.
// Config only changes on deploy, but keep a short staleTime (not Infinity)
// so an edit is picked up on the next mount/focus rather than frozen for
// the whole session.
export function usePlanQuotas() {
  return useQuery({
    queryKey: ["billing-plans"],
    queryFn: () => api.get<PlanQuotasResponse>("/billing/plans"),
    staleTime: 60_000,
  });
}

export function useBillingUsage() {
  return useQuery({
    queryKey: ["billing-usage"],
    queryFn: async (): Promise<BillingUsageResponse> => {
      const response = await api.get<BillingUsageResponse>("/billing/usage");
      return BillingUsageResponseSchema.parse(response);
    },
    staleTime: 30_000,
  });
}

export function useStartBillingCheckout() {
  return useMutation({
    mutationFn: async (
      { plan, interval }: BillingCheckoutRequest,
    ): Promise<BillingRedirectResponse> => {
      const response = await api.post<BillingRedirectResponse>(
        "/billing/checkout",
        { plan, interval },
      );
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

export function useOpenBillingPortal() {
  return useMutation({
    mutationFn: async (): Promise<BillingRedirectResponse> => {
      const response =
        await api.post<BillingRedirectResponse>("/billing/portal");
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}
