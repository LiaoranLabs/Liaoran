import {
  isSandboxUp,
  SANDBOX_STATUS_LABEL_KEYS,
} from "@liaoran/shared/agent/sandbox-tools";
import { ArrowLeft } from "lucide-react-native";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon as UiIcon } from "../../components/ui/icon";
import {
  useSandboxActions,
  useSandboxStatus,
} from "@liaoran/shared/hooks/use-sandbox";
import { useSpaceApi } from "../../lib/space-api";
import { useSpaceSnapshot } from "../../stores/space-store";
import { queryClient } from "../../query-client";
import { confirmDestructive } from "../../lib/alerts";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";

function ActionButton({
  label,
  destructive = false,
  disabled,
  onPress,
}: {
  label: string;
  destructive?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={`rounded-lg border border-border px-4 py-2 active:bg-muted ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <Text
        className={`text-sm font-medium ${
          destructive ? "text-destructive" : "text-foreground"
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export default function SandboxSettingsScreen() {
  const api = useSpaceApi();
  const { space } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  const { back: safeBack } = useSettingsNavigation();
  const { t } = useI18n();
  const status = useSandboxStatus({ api, queryClient });
  const { stop, purge } = useSandboxActions({ api, queryClient });
  const s = status.data;
  const sandboxStatus = s?.status ?? "none";
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  const details = s?.lastUsedAt
    ? [
        `${t("sandbox.settings.lastUsed")} ${new Date(s.lastUsedAt).toLocaleString()}`,
        s.hasSnapshot && t("sandbox.settings.snapshotSaved"),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("sandbox.settings.empty");

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => safeBack("/(tabs)/settings")} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("sandbox.settings.title")}
        </Text>
        <View className="w-6" />
      </View>

      <ScrollView className="flex-1" contentContainerClassName="p-4 gap-4">
        <Text className="text-muted-foreground text-sm">
          {t("sandbox.settings.description")}
        </Text>
        {status.isLoading ? (
          <ActivityIndicator />
        ) : (
          <View className="gap-3 rounded-xl border border-border bg-card p-4">
            <View className="flex-row items-center gap-2">
              <View
                className={`size-2 rounded-full ${
                  isSandboxUp(sandboxStatus)
                    ? "bg-success"
                    : "bg-muted-foreground"
                }`}
              />
              <Text className="text-foreground text-base font-medium">
                {t(SANDBOX_STATUS_LABEL_KEYS[sandboxStatus])}
              </Text>
            </View>
            <Text className="text-muted-foreground text-xs">{details}</Text>
            {sandboxStatus !== "none" && (
              <View className="flex-row gap-2">
                {(isSandboxUp(sandboxStatus) || stopping) && (
                  <ActionButton
                    label={t(
                      stopping
                        ? SANDBOX_STATUS_LABEL_KEYS.stopping
                        : "sandbox.panel.stop",
                    )}
                    disabled={
                      readOnly || stopping || sandboxStatus === "starting"
                    }
                    onPress={() => stop.mutate()}
                  />
                )}
                <ActionButton
                  label={t("sandbox.settings.purge")}
                  destructive
                  disabled={
                    readOnly || purge.isPending || sandboxStatus !== "stopped"
                  }
                  onPress={() =>
                    confirmDestructive({
                      title: t("sandbox.settings.purge"),
                      message: t("sandbox.settings.purgeConfirm"),
                      confirmLabel: t("common.delete"),
                      cancelLabel: t("common.cancel"),
                      onConfirm: () => purge.mutate(),
                    })
                  }
                />
              </View>
            )}
            {sandboxStatus !== "none" && sandboxStatus !== "stopped" && (
              <Text className="text-muted-foreground text-xs">
                {t("sandbox.settings.stopBeforeDelete")}
              </Text>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
