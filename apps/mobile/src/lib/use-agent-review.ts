import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useSpaceApi } from "./space-api";
import { useSpaceSnapshot } from "../stores/space-store";

export function useAckAgentReview() {
  const api = useSpaceApi();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: true }>(`/tasks/${taskId}/ack-review`, {}),
  });
}

export function useAutoAckTaskOnMount(taskId: string | null | undefined) {
  const { mutate: ack } = useAckAgentReview();
  const { space } = useSpaceSnapshot();
  const ackedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!taskId || space?.role === "viewer") return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ack(taskId);
  }, [taskId, space?.role, ack]);
}
