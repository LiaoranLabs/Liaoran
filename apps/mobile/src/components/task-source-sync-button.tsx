import { useTaskSource } from "@liaoran/shared/hooks/use-task-source";
import { RefreshCw } from "lucide-react-native";
import { Pressable, Text } from "react-native";
import { useSpaceApi } from "../lib/space-api";
import { confirmDestructive, showAlert } from "../lib/alerts";
import { useI18n } from "../lib/i18n";
import { useSpaceLocalFirstClient } from "../lib/local-first";
import { queryClient } from "../query-client";
import { Icon } from "./ui/icon";

export function TaskSourceSyncButton({
  taskId,
  disabled,
  onBeforeSync,
}: {
  taskId: string;
  disabled: boolean;
  onBeforeSync: () => void;
}) {
  const api = useSpaceApi();
  const localFirstClient = useSpaceLocalFirstClient();
  const { t, locale } = useI18n();
  const { source, sync } = useTaskSource({
    taskId,
    locale,
    api,
    client: localFirstClient,
    queryClient,
  });
  if (!source) return null;

  function confirmSync() {
    confirmDestructive({
      title: t("task.source.sync"),
      message: t("task.source.syncConfirm"),
      confirmLabel: t("task.source.sync"),
      cancelLabel: t("common.cancel"),
      onConfirm: () => {
        onBeforeSync();
        sync.mutate(undefined, {
          onSuccess: () => showAlert(t("task.source.syncSuccess")),
          onError: () => showAlert(t("task.source.syncFailed")),
        });
      },
    });
  }

  return (
    <Pressable
      onPress={confirmSync}
      disabled={disabled || sync.isPending}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || sync.isPending }}
      className="mr-auto flex-row items-center gap-2 disabled:opacity-50"
    >
      <Icon as={RefreshCw} size={16} className="text-muted-foreground" />
      <Text className="text-muted-foreground text-sm">
        {t(sync.isPending ? "task.source.syncing" : "task.source.sync")}
      </Text>
    </Pressable>
  );
}
