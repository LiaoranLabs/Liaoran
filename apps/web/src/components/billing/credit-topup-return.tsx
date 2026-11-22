import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  billingUsageQueryKey,
  reconcileCreditTopup,
} from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";

export function CreditTopupReturn() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const topup = searchParams.get("topup");
  const topupId = searchParams.get("topupId");
  const clearTopup = useCallback(
    () =>
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          for (const key of ["topup", "topupId", "session_id"])
            next.delete(key);
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );
  useEffect(() => {
    if (topup !== "cancelled") return;
    toast(t("billing.topup.cancelled"));
    clearTopup();
  }, [topup, t, clearTopup]);

  return topup === "success" && topupId ? (
    <TopupStatus topupId={topupId} onFinished={clearTopup} />
  ) : null;
}

function TopupStatus({
  topupId,
  onFinished,
}: {
  topupId: string;
  onFinished: () => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [startedAt] = useState(() => Date.now());
  const notified = useRef(false);
  const status = useQuery({
    queryKey: ["credit-topup", topupId],
    queryFn: () => reconcileCreditTopup(topupId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data?.status === "pending" && Date.now() - startedAt < 60_000
        ? 3000
        : false,
  });
  useEffect(() => {
    if (!status.data || status.data.status === "pending" || notified.current)
      return;
    notified.current = true;
    if (status.data.status === "paid")
      toast.success(t("billing.topup.success"));
    else if (
      ["refunded", "partially_refunded", "disputed"].includes(
        status.data.status,
      )
    )
      toast(t("billing.topup.reversed"));
    else toast.error(t("billing.checkoutFailed"));
    void client.invalidateQueries({ queryKey: billingUsageQueryKey });
    onFinished();
  }, [status.data, client, t, onFinished]);
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-sm"
    >
      <span>
        {t(
          status.isError
            ? "billing.topup.verifyFailed"
            : "billing.topup.pending",
        )}
      </span>
      <Button
        variant="outline"
        disabled={status.isFetching}
        onClick={() => void status.refetch()}
      >
        {t("billing.retry")}
      </Button>
    </div>
  );
}
