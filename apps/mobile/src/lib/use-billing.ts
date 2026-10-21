import {
  BillingCreditCheckoutResponseSchema,
  BillingUsageResponseSchema,
  type BillingCreditCheckoutRequest,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { api } from "../api/client";
import { requestBillingPlans } from "../stores/billing-ui";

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

export function useStartCreditCheckout() {
  return useMutation({
    mutationFn: async (input: BillingCreditCheckoutRequest) =>
      BillingCreditCheckoutResponseSchema.parse(
        await api.post("/billing/credits/checkout", input),
      ),
  });
}

export function goToUpgrade(options?: {
  replace?: boolean;
  push?: (href: "/settings/billing") => void;
}): void {
  requestBillingPlans();
  if (options?.replace) router.replace("/settings/billing");
  else (options?.push ?? router.push)("/settings/billing");
}
