// expo-file-system v19 ships a new File/Paths API on the package root
// and the classic downloadAsync surface under /legacy. The legacy
// import is the smallest delta for "download → share" flows.
import * as FileSystem from "expo-file-system/legacy";
import { useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import {
  classifyFilePreview,
  patchHtmlAnchors,
} from "@liaoran/shared/files/file-preview";
import { ArrowLeft, Code2, Eye, File, Share2, Trash2 } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { tokens } from "../../../src/auth/tokens";
import { FilePreviewFrame } from "../../../src/components/file-preview-frame";
import { MarkdownViewer } from "../../../src/components/markdown-viewer";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { CLOUD_URL } from "../../../src/lib/env";
import {
  useDeleteProjectFile,
  useProjectFile,
} from "../../../src/lib/use-project-files";
import { safeBack } from "../../../src/lib/navigation";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "/";
}

export default function ProjectFileView() {
  const params = useLocalSearchParams<{ projectId: string; path: string }>();
  const { projectId, path } = params;

  const { data, isLoading, error } = useProjectFile(projectId, path);
  const del = useDeleteProjectFile();

  // RN's <Image> and the native preview frame both accept a `headers`
  // field on source; resolve the access token once on mount and cache it.
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [htmlModeState, setHtmlModeState] = useState<{
    mode: "preview" | "source";
    path: string | null;
  }>({ mode: "preview", path: null });
  const htmlMode =
    htmlModeState.path === path ? htmlModeState.mode : "preview";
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
  const kind = classifyFilePreview(path, stat?.mimeType);
  const bytesUrl = `${CLOUD_URL}/api/projects/${projectId}/file/bytes?path=${encodeURIComponent(path)}`;
  const authHeaders = useMemo(
    () =>
      accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    [accessToken],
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
            { projectId, path },
            {
              onSuccess: () =>
                safeBack({
                  pathname: "/projects/[projectId]/workspace",
                  params: { projectId, dir: path ? parentDir(path) : "/" },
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

  // For unsupported types, download to the OS cache via authenticated
  // fetch then hand off to the system share sheet (iOS) / intent
  // picker (Android). `Sharing.shareAsync` accepts a `file://` URI.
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
    try {
      const safeName = basename(path).replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
      const localUri = `${FileSystem.cacheDirectory ?? ""}${safeName}`;
      const result = await FileSystem.downloadAsync(bytesUrl, localUri, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (result.status >= 400) {
        throw new Error(`HTTP ${result.status}`);
      }
      await Sharing.shareAsync(result.uri, {
        mimeType: stat?.mimeType ?? undefined,
        dialogTitle: basename(path),
      });
    } catch (e) {
      Alert.alert(
        "Open failed",
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      setDownloading(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable
          onPress={() =>
            safeBack({
              pathname: "/projects/[projectId]/workspace",
              params: { projectId, dir: path ? parentDir(path) : "/" },
            })
          }
          hitSlop={8}
        >
          <ArrowLeft size={22} />
        </Pressable>
        <Text
          className="text-foreground text-base font-semibold flex-1 mx-3"
          numberOfLines={1}
        >
          {basename(path)}
        </Text>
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

      <View className="flex-row items-center justify-between px-4 py-2 border-b border-border">
        <View className="flex-1 min-w-0 mr-3">
          <Text className="text-muted-foreground text-xs" numberOfLines={1}>
            {path}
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
              className={`flex-row items-center gap-1 px-2 py-1 ${htmlMode === "preview" ? "bg-muted/40" : ""}`}
              hitSlop={4}
            >
              <UiIcon
                as={Eye}
                className={htmlMode === "preview" ? "text-foreground" : "text-muted-foreground"}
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
              className={`flex-row items-center gap-1 px-2 py-1 border-l border-border ${htmlMode === "source" ? "bg-muted/40" : ""}`}
              hitSlop={4}
            >
              <UiIcon
                as={Code2}
                className={htmlMode === "source" ? "text-foreground" : "text-muted-foreground"}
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

      {kind === "image" ? (
        authHeaders == null ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        ) : (
          <View className="flex-1 items-center justify-center bg-file-preview">
            <Image
              source={{ uri: bytesUrl, headers: authHeaders }}
              resizeMode="contain"
              style={{ width: "100%", height: "100%" }}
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
          // iOS WKWebView renders PDFs natively. Android WebView's PDF
          // support depends on Chrome version (Chrome ≥ 121 handles
          // them inline) — on older devices the user sees a blank
          // pane and can fall back to "Open externally" via the
          // share sheet from any pinch / long-press menu.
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
        <View className="flex-1 items-center justify-center px-6">
          <File size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Preview not supported
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            We can't render this file type yet. Use your system
            “Open with…” sheet to view it in another app.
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
              <Share2 size={16} />
            )}
            <Text className="text-foreground text-sm font-medium">
              {downloading ? "Preparing…" : "Open with…"}
            </Text>
          </Pressable>
        </View>
      ) : data?.content == null ? (
        // Text-looking extension but the cloud returned null (file too
        // large / read failure). Don't render an empty pre; surface a
        // clear hint instead.
        <View className="flex-1 items-center justify-center px-6">
          <File size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Couldn't load text
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            This file is too large or wasn't text. Use “Open with…”
            from the web app to view it.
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
