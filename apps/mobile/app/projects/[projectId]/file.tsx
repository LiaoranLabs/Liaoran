// expo-file-system v19 ships a new File/Paths API on the package root
// and the classic downloadAsync surface under /legacy. The legacy
// import is the smallest delta for "download → share" flows.
import * as FileSystem from "expo-file-system/legacy";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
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
import { WebView } from "react-native-webview";
import { tokens } from "../../../src/auth/tokens";
import { CLOUD_URL } from "../../../src/lib/env";
import { useThemeColors } from "../../../src/styles/themes/use-theme-colors";
import { useTheme } from "../../../src/styles/themes/use-theme-colors";
import {
  useDeleteProjectFile,
  useProjectFile,
} from "../../../src/lib/use-project-files";

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  // iOS camera roll default. RN's <Image> renders HEIC natively on
  // iOS; Android falls back to the unsupported-file UI.
  "heic",
  "heif",
]);

// Mirrors the web viewer's text whitelist. The cloud returns UTF-8
// decoded `content` for anything its readFile() didn't drop, and some
// binary files decode without throwing yet produce replacement-char
// garbage (乱码). Gating text rendering on a known-text signal stops
// the viewer from showing that garbage.
const TEXT_EXTS = new Set([
  "txt", "log", "json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "conf",
  "csv", "tsv", "xml", "rst", "md", "markdown", "mdx",
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rb", "go", "rs", "java",
  "c", "cpp", "h", "hpp", "cs", "swift", "kt",
  "sh", "bash", "zsh", "fish", "ps1", "bat",
  "html", "htm", "css", "scss", "sass", "less",
  "sql", "graphql", "proto", "lua", "vim", "el",
  "dockerfile", "makefile", "gitignore", "env",
  "beancount", "ledger", "diff", "patch",
]);

function isLikelyText(mimeType: string | null | undefined, path: string): boolean {
  if (mimeType?.startsWith("text/")) return true;
  if (mimeType?.includes("json")) return true;
  if (mimeType?.includes("xml")) return true;
  if (mimeType?.includes("yaml")) return true;
  if (mimeType?.includes("javascript")) return true;
  if (mimeType === "application/sql") return true;
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext.length > 0 && TEXT_EXTS.has(ext);
}

type ViewKind = "image" | "pdf" | "html" | "text" | "unsupported";

function classify(
  path: string,
  mimeType: string | null | undefined,
): ViewKind {
  if (mimeType?.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  const ext = path.split(".").pop()?.toLowerCase();
  if (ext && IMAGE_EXTS.has(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (ext === "html" || ext === "htm") return "html";
  if (isLikelyText(mimeType, path)) return "text";
  return "unsupported";
}

// Mirrors apps/web/src/components/projects/project-file-viewer.tsx:
// patch the HTML so in-page anchor clicks scroll inside the WebView
// instead of navigating its inline data:URI document away.
const ANCHOR_FIX_SCRIPT = `
<script>
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href === '#') return;
    e.preventDefault();
    var id = decodeURIComponent(href.slice(1));
    var target =
      document.getElementById(id) ||
      document.querySelector('a[name="' + id.replace(/"/g, '\\\\"') + '"]');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, true);
})();
</script>`;

function patchHtmlForAnchors(html: string): string {
  const m = html.match(/<\/body\s*>/i);
  if (m && typeof m.index === "number") {
    return html.slice(0, m.index) + ANCHOR_FIX_SCRIPT + html.slice(m.index);
  }
  return html + ANCHOR_FIX_SCRIPT;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export default function ProjectFileView() {
  const theme = useTheme();

  const c = useThemeColors();
  const params = useLocalSearchParams<{ projectId: string; path: string }>();
  const { projectId, path } = params;

  const { data, isLoading, error } = useProjectFile(projectId, path);
  const del = useDeleteProjectFile();

  // RN's <Image> and <WebView> both accept a `headers` field on
  // source; resolve the bearer once on mount and cache in state.
  const [bearer, setBearer] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [htmlMode, setHtmlMode] = useState<"preview" | "source">("preview");
  useEffect(() => {
    setHtmlMode("preview");
  }, [path]);
  useEffect(() => {
    let cancelled = false;
    void tokens.getBearer().then((t) => {
      if (!cancelled) setBearer(t);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stat = data?.stat;
  const kind = classify(path, stat?.mimeType);
  const bytesUrl = `${CLOUD_URL}/api/projects/${projectId}/file/bytes?path=${encodeURIComponent(path)}`;
  const authHeaders = useMemo(
    () => (bearer ? { Authorization: `Bearer ${bearer}` } : undefined),
    [bearer],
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
              onSuccess: () => router.back(),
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
    if (!bearer) {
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
        headers: { Authorization: `Bearer ${bearer}` },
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
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <ArrowLeft color={c.mutedForeground} size={22} />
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
          <Trash2
            color={theme.colors.destructive}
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
              <Eye color={htmlMode === "preview" ? c.foreground : c.mutedForeground} size={12} />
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
              <Code2 color={htmlMode === "source" ? c.foreground : c.mutedForeground} size={12} />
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
            <ActivityIndicator color={c.primary} />
          </View>
        ) : (
          <View
            className="flex-1 items-center justify-center"
            style={{ backgroundColor: "#18181b" }}
          >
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
            <ActivityIndicator color={c.primary} />
          </View>
        ) : (
          // iOS WKWebView renders PDFs natively. Android WebView's PDF
          // support depends on Chrome version (Chrome ≥ 121 handles
          // them inline) — on older devices the user sees a blank
          // pane and can fall back to "Open externally" via the
          // share sheet from any pinch / long-press menu.
          <WebView
            source={{ uri: bytesUrl, headers: authHeaders }}
            style={{ flex: 1, backgroundColor: "#18181b" }}
            originWhitelist={["*"]}
          />
        )
      ) : isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={c.primary} />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-destructive text-sm text-center">
            {error instanceof Error ? error.message : "Couldn't load file."}
          </Text>
        </View>
      ) : kind === "html" && htmlMode === "preview" && data?.content != null ? (
        <WebView
          key={path}
          source={{ html: patchHtmlForAnchors(data.content) }}
          style={{ flex: 1, backgroundColor: "#ffffff" }}
          originWhitelist={["*"]}
          javaScriptEnabled
          domStorageEnabled={false}
          onShouldStartLoadWithRequest={(req) => {
            if (req.url === "about:blank") return true;
            if (req.url.startsWith("data:")) return true;
            void import("expo-linking").then((m) => m.openURL(req.url));
            return false;
          }}
        />
      ) : kind === "unsupported" ? (
        <View className="flex-1 items-center justify-center px-6">
          <File color={c.mutedForeground} size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Preview not supported
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            We can't render this file type yet. Use your system
            “Open with…” sheet to view it in another app.
          </Text>
          <Pressable
            onPress={() => void openExternally()}
            disabled={downloading || bearer == null}
            className="mt-5 flex-row items-center gap-2 rounded-md border border-border bg-card px-4 py-2 active:opacity-70"
            style={{ opacity: downloading || bearer == null ? 0.5 : 1 }}
          >
            {downloading ? (
              <ActivityIndicator color={c.mutedForeground} size="small" />
            ) : (
              <Share2 color={c.mutedForeground} size={16} />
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
          <File color={c.mutedForeground} size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Couldn't load text
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            This file is too large or wasn't text. Use “Open with…”
            from the web app to view it.
          </Text>
        </View>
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
