import * as Clipboard from "expo-clipboard";
import { CircleHelp, Copy, Link2, Share2, Unlink, X } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { confirmDestructive, showAlert } from "../lib/alerts";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import {
  useShareWorkspaceFile,
  useStopSharingWorkspaceFile,
  useWorkspaceFileShareStatus,
} from "../lib/use-workspace-files";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function WorkspaceFileShareButton({
  path,
  fileName,
}: {
  path: string;
  fileName: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const shareStatus = useWorkspaceFileShareStatus(path);
  const share = useShareWorkspaceFile();
  const stopSharing = useStopSharingWorkspaceFile();
  const busy = share.isPending || stopSharing.isPending;

  function createShareLink() {
    if (busy) return;
    share.mutate(path, {
      onError: (error) =>
        showAlert(t("workspace.shareFailed"), errorMessage(error)),
    });
  }

  function stopSharingFile() {
    if (busy) return;
    confirmDestructive({
      title: t("workspace.stopSharing"),
      message: t("workspace.stopSharingConfirm"),
      confirmLabel: t("workspace.stopSharing"),
      cancelLabel: t("common.cancel"),
      onConfirm: () =>
        stopSharing.mutate(path, {
          onSuccess: () => showAlert(t("workspace.stoppedSharing")),
          onError: () => showAlert(t("workspace.stopSharingFailed")),
        }),
    });
  }

  return (
    <>
      <FileShareStatusButton
        status={shareStatus}
        busy={busy}
        open={open}
        onPress={() => setOpen(true)}
      />
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        maxHeightRatio={0.75}
      >
        <View className="shrink-0 flex-row items-center justify-between border-b border-border px-4 py-2">
          <Text
            accessibilityRole="header"
            className="min-w-0 flex-1 text-base font-semibold text-foreground"
            numberOfLines={1}
          >
            {t("workspace.share")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("task.detail.close")}
            onPress={() => setOpen(false)}
            className="min-h-11 min-w-11 items-center justify-center rounded-lg active:bg-muted"
          >
            <UiIcon as={X} className="text-muted-foreground" size={22} />
          </Pressable>
        </View>
        <ScrollView
          style={{ flexShrink: 1, minHeight: 0 }}
          contentContainerClassName="gap-4 p-4"
          keyboardShouldPersistTaps="handled"
        >
          <FileShareOptions
            status={shareStatus}
            fileName={fileName}
            creating={share.isPending}
            stopping={stopSharing.isPending}
            onCreate={createShareLink}
            onStop={stopSharingFile}
          />
        </ScrollView>
      </BottomSheet>
    </>
  );
}

function FileShareStatusButton({
  status,
  busy,
  open,
  onPress,
}: {
  status: ReturnType<typeof useWorkspaceFileShareStatus>;
  busy: boolean;
  open: boolean;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const loading = busy || status.isLoading;
  const shared = !!status.data?.share && !status.isError;
  const statusIcon = status.isError ? CircleHelp : shared ? Link2 : Share2;
  let statusLabel = t("common.loading");
  if (status.isError) statusLabel = t("workspace.shareStatus.unknown");
  else if (status.data)
    statusLabel = t(
      shared ? "workspace.shareStatus.shared" : "workspace.shareStatus.notShared",
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t("workspace.shareAction")}: ${statusLabel}`}
      accessibilityState={{ expanded: open, busy: loading }}
      onPress={onPress}
      className={cn(
        "min-h-11 max-w-36 flex-row items-center justify-center gap-1.5 rounded-lg px-2 active:bg-muted",
        shared && "bg-primary/10",
      )}
    >
      {loading ? (
        <ActivityIndicator size="small" />
      ) : (
        <UiIcon
          as={statusIcon}
          className={shared ? "text-primary" : "text-muted-foreground"}
          size={18}
        />
      )}
      <Text
        numberOfLines={1}
        className={cn(
          "min-w-0 shrink text-xs font-medium",
          shared ? "text-primary" : "text-muted-foreground",
        )}
      >
        {statusLabel}
      </Text>
    </Pressable>
  );
}

function FileShareOptions({
  status,
  fileName,
  creating,
  stopping,
  onCreate,
  onStop,
}: {
  status: ReturnType<typeof useWorkspaceFileShareStatus>;
  fileName: string;
  creating: boolean;
  stopping: boolean;
  onCreate: () => void;
  onStop: () => void;
}) {
  const { t } = useI18n();
  const busy = creating || stopping;
  if (status.isLoading)
    return (
      <View className="flex-row items-center gap-2 py-3">
        <ActivityIndicator size="small" />
        <Text className="text-sm text-muted-foreground">
          {t("common.loading")}
        </Text>
      </View>
    );
  if (status.isError && !status.data)
    return (
      <View className="gap-3">
        <Text className="text-sm text-muted-foreground">
          {t("workspace.shareStatus.unavailable")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void status.refetch()}
          className="min-h-11 items-center justify-center rounded-lg border border-border px-3 py-2 active:bg-muted"
        >
          <Text className="text-sm font-medium text-foreground">
            {t("workspace.shareStatus.retry")}
          </Text>
        </Pressable>
      </View>
    );
  if (status.data?.share)
    return (
      <SharedLinkActions
        key={status.data.share.id}
        url={status.data.share.url}
        fileName={fileName}
        disabled={busy}
        stopping={stopping}
        onStop={onStop}
      />
    );
  if (!status.data) return null;
  return (
    <View className="gap-3">
      <Text className="text-sm text-muted-foreground">
        {t("workspace.shareStatus.notShared")}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy, busy: creating }}
        disabled={busy}
        onPress={onCreate}
        className="min-h-11 flex-row items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 active:opacity-80 disabled:opacity-50"
      >
        {creating ? (
          <ActivityIndicator size="small" />
        ) : (
          <UiIcon as={Link2} className="text-primary-foreground" size={16} />
        )}
        <Text className="shrink text-sm font-medium text-primary-foreground">
          {creating ? t("workspace.sharePreparing") : t("workspace.shareCreate")}
        </Text>
      </Pressable>
    </View>
  );
}

function SharedLinkActions({
  url,
  fileName,
  disabled,
  stopping,
  onStop,
}: {
  url: string;
  fileName: string;
  disabled: boolean;
  stopping: boolean;
  onStop: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string>();
  const text = draft ?? fileName;

  async function copyLink() {
    try {
      await Clipboard.setStringAsync(url);
      showAlert(t("workspace.shareCopied"));
    } catch (error) {
      showAlert(t("workspace.shareFailed"), errorMessage(error));
    }
  }

  async function shareLink() {
    try {
      Keyboard.dismiss();
      const message = text.trim();
      await Share.share(
        Platform.OS === "web"
          ? { message, url }
          : { message: message ? `${message}\n\n${url}` : url },
      );
    } catch (error) {
      showAlert(t("workspace.shareFailed"), errorMessage(error));
    }
  }

  return (
    <View className="gap-4">
      <View className="gap-2">
        <Text className="text-sm font-medium text-foreground">
          {t("workspace.shareMessage")}
        </Text>
        <TextInput
          accessibilityLabel={t("workspace.shareMessage")}
          multiline
          textAlignVertical="top"
          editable={!disabled}
          value={text}
          onChangeText={setDraft}
          className="min-h-20 max-h-36 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View className="min-w-0 flex-row items-center gap-2 rounded-lg bg-muted pl-3 pr-1">
        <Text
          selectable
          numberOfLines={1}
          ellipsizeMode="middle"
          className="min-w-0 flex-1 text-xs text-foreground"
          style={{
            fontFamily: "Menlo, Courier New, monospace",
            lineHeight: 16,
          }}
        >
          {url}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => void copyLink()}
          className="min-h-11 flex-row items-center gap-1.5 rounded-lg px-2 active:opacity-70 disabled:opacity-50"
        >
          <UiIcon as={Copy} className="text-primary" size={16} />
          <Text className="text-sm font-medium text-primary">
            {t("workspace.copyShareLink")}
          </Text>
        </Pressable>
      </View>
      <Text className="text-xs text-muted-foreground">
        {t("workspace.shareSecurityHint")}
        {text.trim() ? ` ${t("workspace.shareMessageHint")}` : null}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void shareLink()}
        className="min-h-11 flex-row items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 active:opacity-80 disabled:opacity-50"
      >
        <UiIcon as={Share2} className="text-primary-foreground" size={16} />
        <Text className="shrink text-sm font-medium text-primary-foreground">
          {t("workspace.shareAction")}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled, busy: stopping }}
        disabled={disabled}
        onPress={onStop}
        className="min-h-11 flex-row items-center justify-center gap-2 rounded-lg px-3 py-2.5 active:bg-destructive/10 disabled:opacity-50"
      >
        {stopping ? (
          <ActivityIndicator size="small" />
        ) : (
          <UiIcon as={Unlink} className="text-destructive" size={16} />
        )}
        <Text className="shrink text-sm font-medium text-destructive">
          {t("workspace.stopSharing")}
        </Text>
      </Pressable>
    </View>
  );
}
