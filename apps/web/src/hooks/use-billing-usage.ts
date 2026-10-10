import {
  BillingRedirectResponseSchema,
  BillingCreditCheckoutResponseSchema,
  BillingCreditTopupResponseSchema,
  type BillingCreditCheckoutRequest,
  BillingUsageResponseSchema,
  type BillingCheckoutRequest,
  type BillingRedirectResponse,
  type BillingUsageResponse,
  type PlanQuotasResponse,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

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
    mutationFn: async ({
      plan,
      interval,
    }: BillingCheckoutRequest): Promise<BillingRedirectResponse> => {
      const response = await api.post<BillingRedirectResponse>(
        "/billing/checkout",
        { plan, interval },
      );
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}

export function useStartCreditCheckout() {
  return useMutation({
    mutationFn: async (input: BillingCreditCheckoutRequest) =>
      BillingCreditCheckoutResponseSchema.parse(
        await api.post("/billing/credits/checkout", input),
      ),
  });
}

export async function reconcileCreditTopup(topupId: string) {
  return BillingCreditTopupResponseSchema.parse(
    await api.post(
      `/billing/credits/topups/${encodeURIComponent(topupId)}/reconcile`,
    ),
  );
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
