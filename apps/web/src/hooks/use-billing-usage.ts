import {
  BillingRedirectResponseSchema,
  BillingCreditCheckoutResponseSchema,
  BillingCreditTopupResponseSchema,
  BillingSyncResponseSchema,
  type BillingCreditCheckoutRequest,
  BillingUsageResponseSchema,
  type BillingCheckoutRequest,
  type BillingPortalRequest,
  type BillingRedirectResponse,
  type BillingUsageResponse,
  organizationPlanQuotas,
  type PlanQuotasResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, personalApi } from "@/api/client";
import { pageSpaceId } from "@/lib/space-session";

export const billingUsageQueryKey = ["billing-usage"] as const;

export function usePlanQuotas(organization = false) {
  return useQuery({
    queryKey: ["billing-plans"],
    queryFn: () => api.get<PlanQuotasResponse>("/billing/plans"),
    select: organization ? organizationPlanQuotas : undefined,
    staleTime: 60_000,
  });
}

export function useBillingUsage(options?: { personal?: boolean }) {
  const client = options?.personal ? personalApi : api;
  return useQuery({
    queryKey: [
      ...billingUsageQueryKey,
      options?.personal ? "personal" : (pageSpaceId ?? "personal"),
    ],
    queryFn: async (): Promise<BillingUsageResponse> => {
      const response = await client.get<BillingUsageResponse>("/billing/usage");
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

export async function syncStripeBilling() {
  return BillingSyncResponseSchema.parse(await api.post("/billing/stripe/sync"));
}

export function useKeepBillingPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      BillingSyncResponseSchema.parse(
        await api.post("/billing/stripe/keep-plan"),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: billingUsageQueryKey }),
  });
}

export function useOpenBillingPortal() {
  return useMutation({
    mutationFn: async (
      request: BillingPortalRequest | void,
    ): Promise<BillingRedirectResponse> => {
      const response = await api.post<BillingRedirectResponse>(
        "/billing/portal",
        request,
      );
      return BillingRedirectResponseSchema.parse(response);
    },
  });
}
