import {
  BillingUsageResponseSchema,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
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

// Send a plan-gated user to the billing screen with the plan catalog
// expanded (the mobile equivalent of the web upgrade dialog). Use
// `replace` from a gated screen so Back doesn't return to it.
export function goToUpgrade(options?: { replace?: boolean }): void {
  requestBillingPlans();
  if (options?.replace) router.replace("/settings/billing");
  else router.push("/settings/billing");
}
