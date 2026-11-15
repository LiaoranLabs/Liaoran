import { findActiveAgentRun, type Task } from "@liaoran/shared";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { confirmDestructive, showAlert } from "../lib/alerts";
import { useI18n } from "../lib/i18n";
import { applyHumanOwner } from "../lib/task-owner";
import { useAgents, useAgentTasks, useStopAgentTask } from "../lib/use-agents";
import {
  canWriteSpace,
  isCurrentSpace,
  useSpaceSnapshot,
} from "../stores/space-store";
import { TaskOwnerOptions } from "./task-owner-options";

export function TaskHumanOwnerOptions({
  task,
  active,
  onPatch,
  onClose,
}: {
  task: Task;
  active: boolean;
  onPatch: (patch: Partial<Task>) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const scope = useSpaceSnapshot();
  const agents = useAgents();
  const runs = useAgentTasks(task.id);
  const stop = useStopAgentTask();
  const [assigning, setAssigning] = useState(false);
  const failed = agents.isError || runs.isError;
  const disabled =
    assigning ||
    stop.isPending ||
    agents.isPending ||
    runs.isPending ||
    runs.isFetching ||
    failed ||
    !canWriteSpace();
  const { refetch } = runs;
  useEffect(() => {
    if (active) void refetch();
  }, [active, refetch]);
  const activeRun = findActiveAgentRun(runs.data ?? []);

  async function commit(assigneeId: string | null) {
    if (disabled) return;
    setAssigning(true);
    try {
      const assigned = await applyHumanOwner({
        assigneeId,
        wasBotOwned:
          isLiaoranOwned(task.assigneeId, agents.data ?? []) ||
          task.trigger != null,
        stop: activeRun
          ? () =>
              stop.mutateAsync({ agentTaskId: activeRun.id, taskId: task.id })
          : undefined,
        isCurrent: () => isCurrentSpace(scope),
        patch: onPatch,
      });
      if (assigned) onClose();
    } catch (error) {
      showAlert(
        t("task.owner.assign"),
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setAssigning(false);
    }
  }

  function select(assigneeId: string | null) {
    if (disabled) return;
    if (assigneeId === (task.assigneeId ?? null)) {
      onClose();
      return;
    }
    if (activeRun)
      confirmDestructive({
        title: t("task.owner.assign"),
        message: t("task.owner.assignConfirm"),
        confirmLabel: t("task.owner.assign"),
        cancelLabel: t("common.cancel"),
        onConfirm: () => {
          void commit(assigneeId);
        },
      });
    else void commit(assigneeId);
  }

  return (
    <View>
      {failed ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center px-4"
          onPress={() => {
            void agents.refetch();
            void runs.refetch();
          }}
        >
          <Text className="text-destructive text-sm">
            {t("spaces.loadFailed")} · {t("spaces.retry")}
          </Text>
        </Pressable>
      ) : null}
      <TaskOwnerOptions
        active={active}
        assigneeId={task.assigneeId ?? null}
        onSelect={select}
        disabled={disabled}
      />
    </View>
  );
}
