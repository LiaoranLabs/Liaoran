import {
  BillingUsageResponseSchema,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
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
