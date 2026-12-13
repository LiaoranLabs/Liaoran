import {
  getLocalTask,
  updateLocalTask,
  type TaskStatus,
} from "@liaoran/shared";
import {
  formatTaskStatusFeedback,
  type TaskStatusFeedback,
} from "@liaoran/shared/util/task-status-feedback";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { playNotification, NotificationFeedbackType } from "../lib/haptics";
import { useSpaceLocalFirstClient } from "../lib/local-first";

export interface TaskStatusNoticeData extends TaskStatusFeedback {
  id: number;
  failed?: boolean;
}

export function useTaskStatusChange() {
  const client = useSpaceLocalFirstClient();
  const { locale, t } = useI18n();
  const [notice, setNotice] = useState<TaskStatusNoticeData | null>(null);
  const nextId = useRef(0);
  const pendingTasks = useRef(new Set<string>());

  const updateStatus = useCallback(
    async (taskId: string, status: TaskStatus) => {
      if (pendingTasks.current.has(taskId)) return false;
      pendingTasks.current.add(taskId);
      try {
        const previous = getLocalTask(client, taskId)?.status;
        const task = await updateLocalTask(client, taskId, { status });
        const feedback = formatTaskStatusFeedback(
          locale,
          status,
          previous,
          task,
        );
        if (feedback) {
          setNotice({ ...feedback, id: ++nextId.current });
          if (status === "done") {
            playNotification(NotificationFeedbackType.Success);
          }
        }
        return true;
      } catch {
        setNotice({
          id: ++nextId.current,
          message: t("task.statusFeedback.failed"),
          failed: true,
        });
        return false;
      } finally {
        pendingTasks.current.delete(taskId);
      }
    },
    [client, locale, t],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(
      () => setNotice(null),
      notice.nextOccurrence ? 4000 : 2500,
    );
    return () => clearTimeout(timer);
  }, [notice]);

  return { notice, updateStatus };
}
