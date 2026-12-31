import {
  activeBillingSubscription,
  BillingCreditCheckoutResponseSchema,
  BillingUsageResponseSchema,
  BillingSyncResponseSchema,
  HOUR_MS,
  type BillingCreditCheckoutRequest,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSpaceApi } from "./space-api";

const billingUsageQueryKey = ["billing-usage"] as const;

function untilPeriodEnd(
  usage: BillingUsageResponse | undefined,
  fetchedAt: number,
): number | false {
  const subscription = activeBillingSubscription(usage?.billing.subscription);
  if (!subscription || subscription.lifetime) return false;
  const periodEnd = Date.parse(subscription.currentPeriodEnd);
  const wait = periodEnd - Date.now();
  return fetchedAt < periodEnd && wait < HOUR_MS
    ? Math.max(wait, 0) + 3_000
    : false;
}

export function useBillingUsage(enabled = true) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: billingUsageQueryKey,
    enabled,
    queryFn: async (): Promise<BillingUsageResponse> => {
      const response = await api.get<BillingUsageResponse>("/billing/usage");
      return BillingUsageResponseSchema.parse(response);
    },
    staleTime: 30_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: (query) =>
      untilPeriodEnd(query.state.data, query.state.dataUpdatedAt),
  });
}

function useBillingRefresh(path: string) {
  const api = useSpaceApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      BillingSyncResponseSchema.parse(await api.post(path)),
    onSuccess: () =>
      queryClient.invalidateQueries(
        { queryKey: billingUsageQueryKey },
        { throwOnError: true },
      ),
  });
}

export function useSyncBilling(provider: "stripe" | "revenuecat") {
  return useBillingRefresh(`/billing/${provider}/sync`);
}

export function useKeepBillingPlan() {
  return useBillingRefresh("/billing/stripe/keep-plan");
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
