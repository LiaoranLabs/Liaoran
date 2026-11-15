import * as Crypto from "expo-crypto";
import * as FileSystem from "expo-file-system/legacy";
import * as Clipboard from "expo-clipboard";
import * as Sharing from "expo-sharing";
import {
  classifyFilePreview,
  FILE_PREVIEW_MAX_BYTES,
  patchHtmlAnchors,
} from "@liaoran/shared/files/file-preview";
import {
  Code2,
  Copy,
  ExternalLink,
  Eye,
  File,
  Link2,
  Share2,
  Trash2,
  Unlink,
  X,
} from "lucide-react-native";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  Share,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { spaceRequestHeaders } from "@liaoran/shared/organizations";
import {
  projectNameById,
  workspaceDisplayPath,
} from "@liaoran/shared/files/workspace-display";
import {
  getSpaceHeaders,
  scopedUrl,
  useSpaceSnapshot,
} from "../stores/space-store";
import { tokens } from "../auth/tokens";
import { FilePreviewFrame } from "../components/file-preview-frame";
import { AuthenticatedImage } from "../components/authenticated-image";
import { MarkdownViewer } from "../components/markdown-viewer";
import { SvgFilePreview } from "../components/svg-file-preview";
import { Icon as UiIcon } from "../components/ui/icon";
import { CLOUD_URL } from "../lib/env";
import {
  useDeleteWorkspaceFile,
  useShareWorkspaceFile,
  useStopSharingWorkspaceFile,
  useWorkspaceFile,
  useWorkspaceFileShareStatus,
} from "../lib/use-workspace-files";
import { useSettingsNavigation } from "../lib/settings-navigation";
import { useI18n } from "../lib/i18n";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

async function downloadToCache(opts: {
  accessToken: string;
  bytesUrl: string;
  expectedSize?: number;
  onProgress?: (fraction: number | null) => void;
  path: string;
}): Promise<string> {
  const safeName =
    basename(opts.path).replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
  const cacheKey = (
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${opts.bytesUrl}:${opts.accessToken}`,
    )
  ).slice(0, 24);
  const localUri = `${FileSystem.cacheDirectory ?? ""}${cacheKey}-${safeName}`;
  const spaceId = new URL(opts.bytesUrl).searchParams.get("spaceId");
  if (opts.expectedSize != null) {
    const info = await FileSystem.getInfoAsync(localUri);
    if (info.exists && !info.isDirectory && info.size === opts.expectedSize) {
      opts.onProgress?.(1);
      return localUri;
    }
  }
  const resumable = FileSystem.createDownloadResumable(
    opts.bytesUrl,
    localUri,
    {
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        ...spaceRequestHeaders(spaceId),
      },
    },
    (p) => {
      const total =
        p.totalBytesExpectedToWrite > 0
          ? p.totalBytesExpectedToWrite
          : (opts.expectedSize ?? 0);
      opts.onProgress?.(
        total > 0 ? Math.min(p.totalBytesWritten / total, 1) : null,
      );
    },
  );
  const result = await resumable.downloadAsync();
  if (!result) throw new Error("Download was interrupted");
  if (result.status >= 400) throw new Error(`HTTP ${result.status}`);
  return result.uri;
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "/";
}

export default function WorkspaceFileView({ path }: { path: string }) {
  const scope = useSpaceSnapshot();
  const { back: safeBack } = useSettingsNavigation();
  const { t } = useI18n();

  const { data, isLoading, error } = useWorkspaceFile(path);
  const del = useDeleteWorkspaceFile();
  const share = useShareWorkspaceFile();
  const stopSharing = useStopSharingWorkspaceFile();
  const shareStatus = useWorkspaceFileShareStatus(path);

  const { data: projects = [] } = useProjects(true);
  const displayPath = useMemo(
    () => (path ? workspaceDisplayPath(path, projectNameById(projects)) : path),
    [path, projects],
  );

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [imagePreviewState, setImagePreviewState] = useState<{
    message?: string;
    path: string;
    status: "error" | "loaded";
  } | null>(null);
  const [htmlModeState, setHtmlModeState] = useState<{
    mode: "preview" | "source";
    path: string | null;
  }>({ mode: "preview", path: null });
  const htmlMode = htmlModeState.path === path ? htmlModeState.mode : "preview";
  function setHtmlMode(mode: "preview" | "source") {
    setHtmlModeState({ mode, path });
  }
  useEffect(() => {
    let cancelled = false;
    void tokens.getAccessToken().then((t) => {
      if (!cancelled) setAccessToken(t);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stat = data?.stat;
  const kind = classifyFilePreview(path, stat?.mimeType, {
    platform: Platform.OS === "web" ? "web" : "mobile",
  });
  const bytesUrl = scopedUrl(
    `${CLOUD_URL}/api/workspace/file/bytes?path=${encodeURIComponent(path)}&version=${encodeURIComponent(String(stat?.updatedAt ?? ""))}`,
  );
  const authHeaders = useMemo(
    () =>
      accessToken
        ? { Authorization: `Bearer ${accessToken}`, ...getSpaceHeaders(scope) }
        : undefined,
    [accessToken, scope],
  );
  const currentImagePreviewState =
    imagePreviewState?.path === path ? imagePreviewState : null;
  const handleImageLoad = useCallback(() => {
    setImagePreviewState({ path, status: "loaded" });
  }, [path]);
  const handleImageError = useCallback(
    (imageError: Error) => {
      setImagePreviewState({
        message: imageError.message,
        path,
        status: "error",
      });
    },
    [path],
  );

  function handleDelete() {
    if (!path) return;
    Alert.alert("Delete file?", `“${basename(path)}” will be removed.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          del.mutate(
            { path },
            {
              onSuccess: () =>
                safeBack({
                  pathname: "/workspace",
                  params: { dir: path ? parentDir(path) : "/" },
                }),
              onError: (e) =>
                Alert.alert(
                  "Delete failed",
                  e instanceof Error ? e.message : String(e),
                ),
            },
          ),
      },
    ]);
  }

  async function handleCreateShareLink() {
    if (!path || share.isPending) return;
    try {
      await share.mutateAsync(path);
    } catch (error) {
      Alert.alert(
        t("workspace.shareFailed"),
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      share.reset();
    }
  }

  async function handleCopyShareLink() {
    const shareUrl = shareStatus.data?.share?.url;
    if (!shareUrl) return;
    try {
      await Clipboard.setStringAsync(shareUrl);
      Alert.alert(t("workspace.shareCopied"));
    } catch (error) {
      Alert.alert(
        t("workspace.shareFailed"),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async function handleShareLink() {
    const shareUrl = shareStatus.data?.share?.url;
    if (!shareUrl) return;
    try {
      await Share.share({
        message: shareUrl,
        title: basename(path),
        url: shareUrl,
      });
    } catch (error) {
      Alert.alert(
        t("workspace.shareFailed"),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  function handleStopSharing() {
    if (!path || stopSharing.isPending) return;
    Alert.alert(t("workspace.stopSharing"), t("workspace.stopSharingConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("workspace.stopSharing"),
        style: "destructive",
        onPress: () =>
          stopSharing.mutate(path, {
            onSuccess: () => Alert.alert(t("workspace.stoppedSharing")),
            onError: () => Alert.alert(t("workspace.stopSharingFailed")),
          }),
      },
    ]);
  }

  async function openExternally() {
    if (!accessToken) {
      Alert.alert("Not signed in", "Sign in again before opening this file.");
      return;
    }
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert(
        "Sharing unavailable",
        "This device doesn't expose a sharing/open-with sheet.",
      );
      return;
    }
    setDownloading(true);
    setDownloadProgress(null);
    try {
      const localUri = await downloadToCache({
        accessToken,
        bytesUrl,
        expectedSize: stat?.size,
        onProgress: setDownloadProgress,
        path,
      });
      await Sharing.shareAsync(localUri, {
        mimeType: stat?.mimeType ?? undefined,
        dialogTitle: basename(path),
      });
    } catch (e) {
      Alert.alert("Open failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  }

  function renderOpenExternallyFallback(title: string, description: string) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <UiIcon as={File} className="text-muted-foreground" size={36} />
        <Text className="text-foreground text-base font-medium mt-3">
          {title}
        </Text>
        <Text className="text-muted-foreground text-sm mt-1 text-center">
          {description}
        </Text>
        <Pressable
          onPress={() => void openExternally()}
          disabled={downloading || accessToken == null}
          className="mt-5 flex-row items-center gap-2 rounded-md border border-border bg-card px-4 py-2 active:opacity-70"
          style={{ opacity: downloading || accessToken == null ? 0.5 : 1 }}
        >
          {downloading ? (
            <ActivityIndicator size="small" />
          ) : (
            <UiIcon as={ExternalLink} size={16} />
          )}
          <Text className="text-foreground text-sm font-medium">
            {downloading
              ? downloadProgress != null
                ? `Downloading… ${Math.round(downloadProgress * 100)}%`
                : "Preparing…"
              : "Open with…"}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable
          onPress={() =>
            safeBack({
              pathname: "/workspace",
              params: { dir: path ? parentDir(path) : "/" },
            })
          }
          hitSlop={8}
        >
          <UiIcon as={X} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text
          className="text-foreground text-base font-semibold flex-1 mx-3"
          numberOfLines={1}
        >
          {basename(path)}
        </Text>
        <View className="flex-row items-center gap-4">
          <Pressable
            onPress={handleDelete}
            hitSlop={8}
            disabled={del.isPending}
          >
            <UiIcon
              as={Trash2}
              className="text-destructive"
              size={20}
              style={{ opacity: del.isPending ? 0.5 : 1 }}
            />
          </Pressable>
        </View>
      </View>

      <View className="flex-row items-center justify-between px-4 py-2 border-b border-border">
        <View className="flex-1 min-w-0 mr-3">
          <Text className="text-muted-foreground text-xs" numberOfLines={1}>
            {displayPath}
          </Text>
          {stat && (
            <Text className="text-muted-foreground text-xs">
              {formatBytes(stat.size)}
              {stat.mimeType ? ` · ${stat.mimeType}` : ""}
            </Text>
          )}
        </View>
        {kind === "html" && (
          <View className="flex-row rounded-md border border-border overflow-hidden">
            <Pressable
              onPress={() => setHtmlMode("preview")}
              className={`flex-row items-center gap-1 px-2 py-1 ${htmlMode === "preview" ? "bg-muted" : ""}`}
              hitSlop={4}
            >
              <UiIcon
                as={Eye}
                className={
                  htmlMode === "preview"
                    ? "text-foreground"
                    : "text-muted-foreground"
                }
                size={12}
              />
              <Text
                className={`text-[11px] ${htmlMode === "preview" ? "text-foreground" : "text-muted-foreground"}`}
              >
                Preview
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setHtmlMode("source")}
              className={`flex-row items-center gap-1 px-2 py-1 border-l border-border ${htmlMode === "source" ? "bg-muted" : ""}`}
              hitSlop={4}
            >
              <UiIcon
                as={Code2}
                className={
                  htmlMode === "source"
                    ? "text-foreground"
                    : "text-muted-foreground"
                }
                size={12}
              />
              <Text
                className={`text-[11px] ${htmlMode === "source" ? "text-foreground" : "text-muted-foreground"}`}
              >
                Source
              </Text>
            </Pressable>
          </View>
        )}
      </View>

      {data?.stat.type === "file" && (
        <View className="border-b border-border px-4 py-3">
          {shareStatus.isLoading ? (
            <View className="flex-row items-center gap-2 rounded-lg border border-border bg-card px-3 py-3">
              <ActivityIndicator size="small" />
              <Text className="text-sm text-muted-foreground">
                {t("common.loading")}
              </Text>
            </View>
          ) : shareStatus.isError && !shareStatus.data ? (
            <View className="flex-row items-center gap-3 rounded-lg border border-border bg-card px-3 py-3">
              <UiIcon as={Link2} className="text-muted-foreground" size={16} />
              <Text className="flex-1 text-sm text-muted-foreground">
                {t("workspace.shareStatus.unavailable")}
              </Text>
              <Pressable
                onPress={() => void shareStatus.refetch()}
                className="rounded-md border border-border px-3 py-2 active:bg-muted"
                accessibilityRole="button"
                accessibilityLabel={t("workspace.shareStatus.retry")}
              >
                <Text className="text-sm font-medium text-foreground">
                  {t("workspace.shareStatus.retry")}
                </Text>
              </Pressable>
            </View>
          ) : shareStatus.data?.share ? (
            <View className="rounded-lg border border-border bg-card px-3 py-3">
              <View className="flex-row items-start gap-2">
                <View className="flex-1 rounded-md bg-muted px-3 py-2.5">
                  <Text
                    selectable
                    className="text-xs text-foreground"
                    style={{
                      fontFamily: "Menlo, Courier New, monospace",
                      lineHeight: 16,
                    }}
                  >
                    {shareStatus.data.share.url}
                  </Text>
                </View>
                <Pressable
                  onPress={handleStopSharing}
                  disabled={share.isPending || stopSharing.isPending}
                  className="flex-row items-center gap-1 rounded-md px-2 py-1.5 active:bg-destructive/10 disabled:opacity-50"
                  accessibilityRole="button"
                  accessibilityLabel={t("workspace.stopSharing")}
                  accessibilityState={{
                    disabled: share.isPending || stopSharing.isPending,
                  }}
                >
                  {stopSharing.isPending && stopSharing.variables === path ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <UiIcon
                      as={Unlink}
                      className="text-destructive"
                      size={14}
                    />
                  )}
                  <Text className="text-xs font-medium text-destructive">
                    {t("workspace.stopSharing")}
                  </Text>
                </Pressable>
              </View>

              <Text className="mt-2 text-xs text-muted-foreground">
                {t("workspace.shareSecurityHint")}
              </Text>

              <View className="mt-3 flex-row gap-2">
                <Pressable
                  onPress={() => void handleCopyShareLink()}
                  disabled={stopSharing.isPending}
                  className="flex-1 flex-row items-center justify-center gap-2 rounded-md bg-primary px-3 py-2.5 active:opacity-80 disabled:opacity-50"
                  accessibilityRole="button"
                  accessibilityLabel={t("workspace.copyShareLink")}
                  accessibilityState={{ disabled: stopSharing.isPending }}
                >
                  <UiIcon
                    as={Copy}
                    className="text-primary-foreground"
                    size={15}
                  />
                  <Text className="text-sm font-medium text-primary-foreground">
                    {t("workspace.copyShareLink")}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleShareLink()}
                  disabled={stopSharing.isPending}
                  className="flex-1 flex-row items-center justify-center gap-2 rounded-md border border-border px-3 py-2.5 active:bg-muted disabled:opacity-50"
                  accessibilityRole="button"
                  accessibilityLabel={t("workspace.shareAction")}
                  accessibilityState={{ disabled: stopSharing.isPending }}
                >
                  <UiIcon as={Share2} className="text-foreground" size={15} />
                  <Text className="text-sm font-medium text-foreground">
                    {t("workspace.shareAction")}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : shareStatus.data ? (
            <View className="flex-row items-center gap-3 rounded-lg border border-border bg-card px-3 py-3">
              <View className="flex-1 flex-row items-center gap-2">
                <UiIcon
                  as={Link2}
                  className="text-muted-foreground"
                  size={16}
                />
                <Text className="text-sm text-muted-foreground">
                  {t("workspace.shareStatus.notShared")}
                </Text>
              </View>
              <Pressable
                onPress={() => void handleCreateShareLink()}
                disabled={share.isPending || stopSharing.isPending}
                className="flex-row items-center gap-2 rounded-md bg-primary px-3 py-2.5 active:opacity-80 disabled:opacity-50"
                accessibilityRole="button"
                accessibilityLabel={
                  share.isPending
                    ? t("workspace.sharePreparing")
                    : t("workspace.shareCreate")
                }
                accessibilityState={{
                  disabled: share.isPending || stopSharing.isPending,
                }}
              >
                {share.isPending && share.variables === path ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <UiIcon
                    as={Link2}
                    className="text-primary-foreground"
                    size={15}
                  />
                )}
                <Text className="text-sm font-medium text-primary-foreground">
                  {share.isPending
                    ? t("workspace.sharePreparing")
                    : t("workspace.shareCreate")}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      )}

      {kind === "image" ? (
        authHeaders == null ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        ) : (
          <View className="relative flex-1 items-center justify-center bg-file-preview">
            {currentImagePreviewState?.status !== "loaded" &&
              (currentImagePreviewState?.status === "error" ? (
                <Text className="px-6 text-center text-sm text-destructive">
                  {currentImagePreviewState.message ?? "Couldn't load image."}
                </Text>
              ) : (
                <ActivityIndicator />
              ))}
            <AuthenticatedImage
              uri={bytesUrl}
              headers={authHeaders}
              onLoad={handleImageLoad}
              onRequestError={handleImageError}
              resizeMode="contain"
              style={{
                bottom: 0,
                left: 0,
                position: "absolute",
                right: 0,
                top: 0,
              }}
              accessibilityLabel={basename(path)}
            />
          </View>
        )
      ) : kind === "pdf" ? (
        authHeaders == null ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        ) : (
          <FilePreviewFrame
            title={basename(path)}
            source={{ uri: bytesUrl, headers: authHeaders }}
            style={{ flex: 1 }}
          />
        )
      ) : isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-destructive text-sm text-center">
            {error instanceof Error ? error.message : "Couldn't load file."}
          </Text>
        </View>
      ) : kind === "video" ? (
        Platform.OS === "web" ? (
          authHeaders == null ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator />
            </View>
          ) : (
            <FilePreviewFrame
              title={basename(path)}
              source={{ uri: bytesUrl, headers: authHeaders }}
              style={{ flex: 1 }}
            />
          )
        ) : accessToken == null ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        ) : (
          <NativeVideoPreview
            key={path}
            accessToken={accessToken}
            bytesUrl={bytesUrl}
            expectedSize={stat?.size}
            mimeType={stat?.mimeType ?? undefined}
            path={path}
            renderFallback={renderOpenExternallyFallback}
          />
        )
      ) : kind === "svg" ? (
        stat && stat.size > FILE_PREVIEW_MAX_BYTES ? (
          renderOpenExternallyFallback(
            "SVG is too large to preview",
            "Use your system “Open with…” sheet to view this file safely.",
          )
        ) : data?.content == null ? (
          renderOpenExternallyFallback(
            "Couldn't load SVG",
            "The file wasn't available as SVG text. Try opening it in another app.",
          )
        ) : (
          <SvgFilePreview
            accessibilityLabel={basename(path)}
            xml={data.content}
            fallback={renderOpenExternallyFallback(
              "Couldn't render SVG",
              "The SVG is invalid or uses features that aren't safe to preview here.",
            )}
          />
        )
      ) : kind === "html" && htmlMode === "preview" && data?.content != null ? (
        <FilePreviewFrame
          key={path}
          title={basename(path)}
          source={{ html: patchHtmlAnchors(data.content) }}
          style={{ flex: 1 }}
          javaScriptEnabled
          domStorageEnabled={false}
          onOpenExternalUrl={(url) => {
            void import("expo-linking").then((m) => m.openURL(url));
          }}
        />
      ) : kind === "unsupported" ? (
        renderOpenExternallyFallback(
          "Preview not supported",
          "We can't render this file type yet. Use your system “Open with…” sheet to view it in another app.",
        )
      ) : data?.content == null ? (
        <View className="flex-1 items-center justify-center px-6">
          <UiIcon as={File} className="text-muted-foreground" size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Couldn't load text
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            This file is too large or wasn't text. Use “Open with…” from the web
            app to view it.
          </Text>
        </View>
      ) : kind === "markdown" ? (
        <ScrollView className="flex-1 bg-background">
          <View className="px-4 py-3">
            <MarkdownViewer
              text={data.content}
              textClassName="text-foreground text-sm leading-6"
            />
          </View>
        </ScrollView>
      ) : (
        <ScrollView className="flex-1">
          <View className="px-4 py-3">
            <Text
              selectable
              className="text-foreground text-xs"
              style={{
                fontFamily: "Menlo, Courier New, monospace",
                lineHeight: 16,
              }}
            >
              {data.content}
            </Text>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

interface NativeVideoPreviewProps {
  accessToken: string;
  bytesUrl: string;
  expectedSize?: number;
  mimeType?: string;
  path: string;
  renderFallback: (title: string, description: string) => ReactElement;
}

type NativeVideoState =
  | { progress: number | null; status: "downloading" }
  | { status: "ready"; uri: string }
  | { message: string; status: "error" };

function NativeVideoPreview({
  accessToken,
  bytesUrl,
  expectedSize,
  mimeType,
  path,
  renderFallback,
}: NativeVideoPreviewProps) {
  const [state, setState] = useState<NativeVideoState>({
    progress: null,
    status: "downloading",
  });
  const [sharing, setSharing] = useState(false);

  async function openWith(localUri: string) {
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert(
        "Sharing unavailable",
        "This device doesn't expose a sharing/open-with sheet.",
      );
      return;
    }
    setSharing(true);
    try {
      await Sharing.shareAsync(localUri, {
        mimeType,
        dialogTitle: basename(path),
      });
    } catch (e) {
      Alert.alert("Open failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSharing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setState({ progress: null, status: "downloading" });
    downloadToCache({
      accessToken,
      bytesUrl,
      expectedSize,
      onProgress: (fraction) => {
        if (cancelled) return;
        setState((current) =>
          current.status === "downloading"
            ? { progress: fraction, status: "downloading" }
            : current,
        );
      },
      path,
    })
      .then((uri) => {
        if (!cancelled) setState({ status: "ready", uri });
      })
      .catch((e) => {
        if (!cancelled) {
          setState({
            message: e instanceof Error ? e.message : String(e),
            status: "error",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, bytesUrl, expectedSize, path]);

  if (state.status === "error") {
    return renderFallback(
      "Couldn't load video",
      `${state.message}. Try the system “Open with…” sheet instead.`,
    );
  }

  if (state.status === "downloading") {
    const pct =
      state.progress != null ? Math.round(state.progress * 100) : null;
    return (
      <View className="flex-1 items-center justify-center px-10">
        {pct == null ? (
          <ActivityIndicator />
        ) : (
          <>
            <Text className="text-muted-foreground text-sm mb-3">
              Downloading video… {pct}%
            </Text>
            <View
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              style={{ maxWidth: 256 }}
            >
              <View
                className="h-full rounded-full bg-primary"
                style={{ width: `${pct}%` }}
              />
            </View>
          </>
        )}
      </View>
    );
  }

  return (
    <View className="flex-1">
      <FilePreviewFrame
        allowFileAccess
        allowsInlineMediaPlayback
        javaScriptEnabled
        source={{ uri: state.uri }}
        style={{ flex: 1 }}
        title={basename(path)}
      />
      <Pressable
        onPress={() => void openWith(state.uri)}
        disabled={sharing}
        className="flex-row items-center justify-center gap-2 border-t border-border py-2.5 active:bg-muted"
        style={{ opacity: sharing ? 0.5 : 1 }}
      >
        {sharing ? (
          <ActivityIndicator size="small" />
        ) : (
          <UiIcon as={Share2} className="text-muted-foreground" size={14} />
        )}
        <Text className="text-muted-foreground text-sm">Open with…</Text>
      </Pressable>
    </View>
  );
}
