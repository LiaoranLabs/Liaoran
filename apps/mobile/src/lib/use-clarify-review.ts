import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "../api/client";

export function useAckClarifyReview() {
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: true }>(`/tasks/${taskId}/ack-review`, {}),
  });
}

export function useAutoAckTaskOnMount(taskId: string | null | undefined) {
  const ack = useAckClarifyReview();
  const ackedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ack.mutate(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
}
