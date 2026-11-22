import {
  BillingCreditCheckoutResponseSchema,
  BillingUsageResponseSchema,
  BillingSyncResponseSchema,
  type BillingCreditCheckoutRequest,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSpaceApi } from "./space-api";

const billingUsageQueryKey = ["billing-usage"] as const;

export function useBillingUsage() {
  const api = useSpaceApi();
  return useQuery({
    queryKey: billingUsageQueryKey,
    queryFn: async (): Promise<BillingUsageResponse> => {
      const response = await api.get<BillingUsageResponse>("/billing/usage");
      return BillingUsageResponseSchema.parse(response);
    },
    staleTime: 30_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export function useSyncBilling(provider: "stripe" | "revenuecat") {
  const api = useSpaceApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      BillingSyncResponseSchema.parse(
        await api.post(`/billing/${provider}/sync`),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries(
        { queryKey: billingUsageQueryKey },
        { throwOnError: true },
      ),
  });
}

export function useStartCreditCheckout() {
  const api = useSpaceApi();
  return useMutation({
    mutationFn: async (input: BillingCreditCheckoutRequest) =>
      BillingCreditCheckoutResponseSchema.parse(
        await api.post("/billing/credits/checkout", input),
      ),
  });
}
