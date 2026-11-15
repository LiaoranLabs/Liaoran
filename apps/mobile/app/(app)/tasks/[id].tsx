import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef } from "react";
import { useTaskWorkspace } from "../../../src/lib/task-workspace";

export default function TaskDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { openTask } = useTaskWorkspace();
  const handledId = useRef<string | null>(null);

  useEffect(() => {
    const taskId = typeof id === "string" ? id : "";
    if (handledId.current === taskId) return;
    handledId.current = taskId;
    if (taskId) openTask(taskId);
    router.dismissTo("/(tabs)/today");
  }, [id, openTask]);

  return null;
}
