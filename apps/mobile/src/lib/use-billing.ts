import {
  BillingCreditCheckoutResponseSchema,
  BillingUsageResponseSchema,
  type BillingCreditCheckoutRequest,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSpaceApi } from "./space-api";

export function useBillingUsage() {
  const api = useSpaceApi();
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
  const api = useSpaceApi();
  return useMutation({
    mutationFn: async (input: BillingCreditCheckoutRequest) =>
      BillingCreditCheckoutResponseSchema.parse(
        await api.post("/billing/credits/checkout", input),
      ),
  });
}
