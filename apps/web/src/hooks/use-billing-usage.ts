import {
  BillingRedirectResponseSchema,
  BillingUsageResponseSchema,
  type BillingCheckoutRequest,
  type BillingRedirectResponse,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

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
