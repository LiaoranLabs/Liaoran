import { router, useLocalSearchParams } from "expo-router";
import { ArrowLeft, File, Trash2 } from "lucide-react-native";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  useDeleteProjectFile,
  useProjectFile,
} from "../../../src/lib/use-project-files";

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
  const params = useLocalSearchParams<{ projectId: string; path: string }>();
  const { projectId, path } = params;

  const { data, isLoading, error } = useProjectFile(projectId, path);
  const del = useDeleteProjectFile();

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

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <ArrowLeft color="#8a8f98" size={22} />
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
            color="#ef4444"
            size={20}
            style={{ opacity: del.isPending ? 0.5 : 1 }}
          />
        </Pressable>
      </View>

      <View className="px-4 py-2 border-b border-border">
        <Text className="text-muted-foreground text-xs" numberOfLines={1}>
          {path}
        </Text>
        {data?.stat && (
          <Text className="text-muted-foreground text-xs">
            {formatBytes(data.stat.size)}
            {data.stat.mimeType ? ` · ${data.stat.mimeType}` : ""}
          </Text>
        )}
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#5e6ad2" />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-destructive text-sm text-center">
            {error instanceof Error ? error.message : "Couldn't load file."}
          </Text>
        </View>
      ) : data?.content == null ? (
        // Server returns `content: null` for binary / oversized files.
        // We don't have a download fallback yet — binary preview is a
        // future Phase. Show metadata so the user knows the file
        // exists.
        <View className="flex-1 items-center justify-center px-6">
          <File color="#3a3d44" size={36} />
          <Text className="text-foreground text-base font-medium mt-3">
            Binary file
          </Text>
          <Text className="text-muted-foreground text-sm mt-1 text-center">
            Preview isn't supported on mobile yet. Open the file from
            the web app to view it.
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
