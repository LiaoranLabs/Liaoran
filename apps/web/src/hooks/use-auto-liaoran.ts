import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api } from "@/api/client";
import type { AskAiResult } from "@/hooks/use-tasks";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";

export function useAutoLiaoran() {
  const qc = useQueryClient();
  const { t } = useI18n();

  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AskAiResult>(`/tasks/${taskId}/ask-ai`, {
        source: "auto-create",
      }),
    onSuccess: (_data, taskId) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["clarify-history", taskId] });
      qc.refetchQueries({ queryKey: ["tasks-collection"] });
      toast.success(t("task.create.autoLiaoran.queued"));
    },
    onError: (err) => {
      showQuotaAwareErrorToast(
        t,
        err,
        err instanceof Error
          ? err.message
          : t("task.create.autoLiaoran.failed"),
      );
    },
  });
}
