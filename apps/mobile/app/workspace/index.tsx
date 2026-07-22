/* oxlint-disable react-doctor/rn-prefer-content-inset-adjustment -- SafeAreaView also wraps the fixed header and breadcrumb, not only the ScrollView. */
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
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import {
  projectNameById,
  workspaceEntryDisplayName,
  workspaceSegmentLabel,
} from "@liaoran/shared/files/workspace-display";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import {
  useDeleteWorkspaceFile,
  useWorkspaceFiles,
  type WorkspaceFileEntry,
} from "../../src/lib/use-workspace-files";
import { sortFileEntries } from "../../src/lib/file-list";
import { safeBack } from "../../src/lib/navigation";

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

function navigateToDir(nextDir: string) {
  router.setParams({ dir: nextDir });
}

function handleEntryPress(entry: WorkspaceFileEntry) {
  if (entry.type === "directory") {
    navigateToDir(entry.path);
    return;
  }
  router.push({
    pathname: "/workspace/file",
    params: { path: entry.path },
  });
}

export default function WorkspaceRoute() {
  const params = useLocalSearchParams<{ dir?: string }>();
  // `dir` query param drives nested navigation by router.setParams —
  // staying on the same route instead of pushing a stack entry for
  // every folder hop.
  const dir = params.dir ?? "/";

  const {
    data: listing,
    isLoading,
    isFetching,
    refetch,
  } = useWorkspaceFiles(dir);
  const del = useDeleteWorkspaceFile();

  const { data: projects = [] } = useProjects(true);
  const projectNames = useMemo(() => projectNameById(projects), [projects]);
  const displayNameFor = (entry: WorkspaceFileEntry) =>
    workspaceEntryDisplayName(dir, entry, projectNames);

  const segments = dirSegments(dir);

  const sorted = useMemo(() => {
    const entries = listing?.entries ?? [];
    return sortFileEntries(entries);
  }, [listing]);

  function navigateBack() {
    if (dir === "/") {
      safeBack("/(tabs)/settings");
      return;
    }
    navigateToDir(parentDir(dir));
  }

  function handleEntryDelete(entry: WorkspaceFileEntry) {
    const isDir = entry.type === "directory";
    const name = displayNameFor(entry);
    Alert.alert(
      isDir ? "Delete folder?" : "Delete file?",
      isDir
        ? `“${name}” and everything inside will be removed from the workspace.`
        : `“${name}” will be removed.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () =>
            del.mutate(
              { path: entry.path, recursive: isDir },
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
      <View className="relative px-4 pb-2 items-center justify-center border-b border-border">
        <View className="absolute left-2 top-0 bottom-2 justify-center">
          <Pressable onPress={navigateBack} hitSlop={8} className="p-2">
            <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
          </Pressable>
        </View>
        <Text
          className="text-foreground text-2xl font-semibold text-center"
          numberOfLines={1}
        >
          Files
        </Text>
        <View className="absolute right-2 top-0 bottom-2 justify-center items-end">
          <Pressable
            onPress={() => void refetch()}
            disabled={isFetching}
            hitSlop={8}
            className="p-2"
          >
            {isFetching ? (
              <ActivityIndicator size="small" />
            ) : (
              <UiIcon as={RefreshCw} className="text-muted-foreground" size={20} />
            )}
          </Pressable>
        </View>
      </View>

      <View className="flex-row items-center flex-wrap px-4 py-2 border-b border-border gap-1">
        <Pressable onPress={() => navigateToDir("/")} hitSlop={4}>
          <Text className="text-primary text-sm">/</Text>
        </Pressable>
        {segments.map((_seg, idx) => {
          const path = "/" + segments.slice(0, idx + 1).join("/");
          const isLast = idx === segments.length - 1;
          const label = workspaceSegmentLabel(segments, idx, projectNames);
          return (
            <View key={path} className="flex-row items-center">
              <UiIcon
                as={ChevronRight}
                className="text-muted-foreground"
                size={12}
              />
              <Pressable
                onPress={() => {
                  if (isLast) return;
                  navigateToDir(path);
                }}
                hitSlop={4}
              >
                <Text
                  className={
                    isLast ? "text-foreground text-sm" : "text-primary text-sm"
                  }
                >
                  {label}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <ScrollView className="flex-1">
        {dir !== "/" && (
          <Pressable
            onPress={() => navigateToDir(parentDir(dir))}
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <UiIcon as={Folder} className="text-muted-foreground" size={18} />
            <Text className="text-muted-foreground text-base ml-3 flex-1">
              ..
            </Text>
          </Pressable>
        )}

        {isLoading && sorted.length === 0 ? (
          <View className="px-4 py-6 items-center">
            <ActivityIndicator />
          </View>
        ) : sorted.length === 0 ? (
          <View className="px-4 py-10 items-center">
            <UiIcon as={Folder} className="text-muted-foreground" size={36} />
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
                <UiIcon as={Folder} className="text-muted-foreground" size={18} />
              ) : (
                <UiIcon as={File} className="text-muted-foreground" size={18} />
              )}
              <View className="flex-1 ml-3 min-w-0">
                <Text className="text-foreground text-base" numberOfLines={1}>
                  {displayNameFor(entry)}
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
                <UiIcon
                  as={Trash2}
                  className="text-destructive"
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
