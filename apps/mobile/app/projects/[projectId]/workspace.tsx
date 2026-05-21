import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { router, useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  ChevronRight,
  File,
  Folder,
  RefreshCw,
  Trash2,
} from "lucide-react-native";
import { useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useThemeColors } from "../../../src/styles/themes/use-theme-colors";
import {
  useDeleteProjectFile,
  useProjectFiles,
  type ProjectFileEntry,
} from "../../../src/lib/use-project-files";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function parentDir(dir: string): string {
  if (dir === "/" || dir === "") return "/";
  const trimmed = dir.replace(/\/$/, "");
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) return "/";
  return trimmed.slice(0, idx);
}

function dirSegments(dir: string): string[] {
  if (dir === "/" || dir === "") return [];
  return dir.replace(/^\/+/, "").replace(/\/+$/, "").split("/");
}

export default function ProjectWorkspace() {

  const c = useThemeColors();
  const params = useLocalSearchParams<{ projectId: string; dir?: string }>();
  const projectId = params.projectId;
  const dir = params.dir ?? "/";

  // Project header name comes from the projects collection; archived
  // ones can be browsed too so pass includeArchived=true.
  const { data: projects } = useProjects(true);
  const projectName = useMemo(
    () => projects?.find((p) => p.id === projectId)?.name ?? "Workspace",
    [projects, projectId],
  );

  const {
    data: listing,
    isLoading,
    isFetching,
    refetch,
  } = useProjectFiles(projectId, dir);
  const del = useDeleteProjectFile();

  const segments = dirSegments(dir);

  const sorted = useMemo(() => {
    const entries = listing?.entries ?? [];
    return [...entries].sort((a, b) => {
      // Directories ahead of files; otherwise alphabetical. Matches the
      // ordering most users expect from a file manager.
      if (a.type === "directory" && b.type !== "directory") return -1;
      if (a.type !== "directory" && b.type === "directory") return 1;
      return a.name.localeCompare(b.name);
    });
  }, [listing]);

  function handleEntryPress(entry: ProjectFileEntry) {
    if (entry.type === "directory") {
      router.push({
        pathname: "/projects/[projectId]/workspace",
        params: { projectId, dir: entry.path },
      });
      return;
    }
    router.push({
      pathname: "/projects/[projectId]/file",
      params: { projectId, path: entry.path },
    });
  }

  function handleEntryDelete(entry: ProjectFileEntry) {
    const isDir = entry.type === "directory";
    Alert.alert(
      isDir ? "Delete folder?" : "Delete file?",
      isDir
        ? `“${entry.name}” and everything inside will be removed from the workspace.`
        : `“${entry.name}” will be removed.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () =>
            del.mutate(
              { projectId, path: entry.path, recursive: isDir },
              {
                onError: (e) =>
                  Alert.alert(
                    "Delete failed",
                    e instanceof Error ? e.message : String(e),
                  ),
              },
            ),
        },
      ],
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <ArrowLeft color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold" numberOfLines={1}>
          {projectName}
        </Text>
        <Pressable
          onPress={() => void refetch()}
          disabled={isFetching}
          hitSlop={8}
        >
          {isFetching ? (
            <ActivityIndicator color={c.mutedForeground} size="small" />
          ) : (
            <RefreshCw color={c.mutedForeground} size={20} />
          )}
        </Pressable>
      </View>

      <View className="flex-row items-center flex-wrap px-4 py-2 border-b border-border gap-1">
        <Pressable
          onPress={() =>
            router.push({
              pathname: "/projects/[projectId]/workspace",
              params: { projectId, dir: "/" },
            })
          }
          hitSlop={4}
        >
          <Text className="text-primary text-sm">/</Text>
        </Pressable>
        {segments.map((seg, idx) => {
          const path = "/" + segments.slice(0, idx + 1).join("/");
          const isLast = idx === segments.length - 1;
          return (
            <View key={path} className="flex-row items-center">
              <ChevronRight color={c.mutedForeground} size={12} />
              <Pressable
                onPress={() => {
                  if (isLast) return;
                  router.push({
                    pathname: "/projects/[projectId]/workspace",
                    params: { projectId, dir: path },
                  });
                }}
                hitSlop={4}
              >
                <Text
                  className={
                    isLast ? "text-foreground text-sm" : "text-primary text-sm"
                  }
                >
                  {seg}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <ScrollView className="flex-1">
        {dir !== "/" && (
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/projects/[projectId]/workspace",
                params: { projectId, dir: parentDir(dir) },
              })
            }
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <Folder color={c.mutedForeground} size={18} />
            <Text className="text-muted-foreground text-base ml-3 flex-1">..</Text>
          </Pressable>
        )}

        {isLoading && sorted.length === 0 ? (
          <View className="px-4 py-6 items-center">
            <ActivityIndicator color={c.primary} />
          </View>
        ) : sorted.length === 0 ? (
          <View className="px-4 py-10 items-center">
            <Folder color={c.mutedForeground} size={36} />
            <Text className="text-muted-foreground text-sm mt-3">
              Empty folder
            </Text>
          </View>
        ) : (
          sorted.map((entry) => (
            <Pressable
              key={entry.path}
              onPress={() => handleEntryPress(entry)}
              onLongPress={() => handleEntryDelete(entry)}
              className="flex-row items-center px-4 py-3 border-b border-border/60 active:bg-muted/20"
            >
              {entry.type === "directory" ? (
                <Folder color={c.primary} size={18} />
              ) : (
                <File color={c.mutedForeground} size={18} />
              )}
              <View className="flex-1 ml-3 min-w-0">
                <Text className="text-foreground text-base" numberOfLines={1}>
                  {entry.name}
                </Text>
                {entry.type === "file" && (
                  <Text className="text-muted-foreground text-xs">
                    {formatBytes(entry.size)}
                    {entry.mimeType ? ` · ${entry.mimeType}` : ""}
                  </Text>
                )}
              </View>
              <Pressable
                onPress={() => handleEntryDelete(entry)}
                hitSlop={8}
                className="ml-2 p-1"
                disabled={del.isPending}
              >
                <Trash2
                  color={c.mutedForeground}
                  size={16}
                  style={{ opacity: del.isPending ? 0.5 : 1 }}
                />
              </Pressable>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
