import { useSpaceSnapshot } from "../stores/space-store";
import {
  createLocalProject,
  deleteLocalProject,
  getPositionBetween,
  sortProjectsByOrder,
  updateLocalProject,
  type Project,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import {
  ArrowLeft,
  Folder,
  GripVertical,
  Plus,
  Trash2,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import {
  reorderItems,
  type ReorderableListReorderEvent,
  type ReorderableListRenderItemInfo,
} from "react-native-reorderable-list";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  ReorderableRow,
  ReorderableList,
  REORDER_CELL_ANIMATIONS,
  REORDERABLE_LIST_CONTENT_STYLE,
  useReorderPanGesture,
} from "../components/reorderable-task-common";
import { Icon as UiIcon } from "../components/ui/icon";
import { useSpaceLocalFirstClient } from "../lib/local-first";
import { singleLineInputStyle } from "../styles/text-metrics";
import { useSettingsNavigation } from "../lib/settings-navigation";

const ROW_H = 56;

const PROJECT_ROW_LONG_PRESS_MS = 200;
const PROJECT_PAN_ACTIVATE_AFTER_MS = PROJECT_ROW_LONG_PRESS_MS + 50;

function ProjectRow({
  project,
  onLongPress,
  onDelete,
}: {
  project: Project;
  onLongPress: () => void;
  onDelete: (project: Project) => void;
}) {
  const { space } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  return (
    <Pressable
      onLongPress={readOnly ? undefined : onLongPress}
      delayLongPress={PROJECT_ROW_LONG_PRESS_MS}
      style={{ height: ROW_H }}
      className="border-b border-border bg-background"
    >
      <View className="flex-row items-center px-4 h-full">
        <UiIcon as={GripVertical} className="text-muted-foreground" size={18} />
        <UiIcon as={Folder} className="text-muted-foreground ml-3" size={18} />
        <Text
          className="text-foreground text-base ml-3 flex-1"
          numberOfLines={1}
        >
          {project.name}
        </Text>
        <Pressable
          disabled={readOnly}
          onPress={() => onDelete(project)}
          hitSlop={8}
          accessibilityLabel={`Delete ${project.name}`}
          className="p-2 rounded active:bg-destructive/15"
        >
          <UiIcon as={Trash2} className="text-destructive" size={18} />
        </Pressable>
      </View>
    </Pressable>
  );
}

export default function ManageProjects() {
  const { space } = useSpaceSnapshot();
  const localFirstClient = useSpaceLocalFirstClient();
  const { back: safeBack } = useSettingsNavigation();
  const { data: liveProjects = [] } = useProjects(true);
  const sorted = useMemo(
    () => sortProjectsByOrder(liveProjects),
    [liveProjects],
  );

  const [previewOrder, setPreviewOrder] = useState<Project[] | null>(null);
  const pendingRef = useRef<{ projectId: string; orderNum: number } | null>(
    null,
  );
  const effective = previewOrder ?? sorted;

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const p = sorted.find((x) => x.id === pending.projectId);
    if (!p || p.orderNum === pending.orderNum) {
      pendingRef.current = null;
      setPreviewOrder(null);
    }
  }, [sorted]);

  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const draftRef = useRef<TextInputInstance>(null);

  const panGesture = useReorderPanGesture();

  async function handleCreate() {
    const name = draftName.trim();
    if (!name || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      await createLocalProject(localFirstClient, { name });
      setDraftName("");
      setAdding(false);
    } catch (e) {
      setCreateError((e as Error).message || "Couldn't create project.");
    } finally {
      setCreating(false);
    }
  }

  const handleDelete = useCallback(
    (project: Project) => {
      Alert.alert(
        `Delete "${project.name}"?`,
        "This soft-deletes the project. Tasks stay in the database but no longer show under it.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              void deleteLocalProject(localFirstClient, project.id);
            },
          },
        ],
      );
    },
    [localFirstClient],
  );

  const handleReorder = useCallback(
    ({ from, to }: ReorderableListReorderEvent) => {
      if (from === to) return;
      const next = reorderItems(effective, from, to);
      const moved = next[to];
      if (!moved) return;

      const before = next[to - 1]?.orderNum ?? null;
      const after = next[to + 1]?.orderNum ?? null;
      const newOrderNum = getPositionBetween(before, after);
      if (newOrderNum === moved.orderNum) return;
      setPreviewOrder(next);
      pendingRef.current = { projectId: moved.id, orderNum: newOrderNum };
      void updateLocalProject(localFirstClient, moved.id, {
        orderNum: newOrderNum,
      });
    },
    [effective, localFirstClient],
  );

  const renderItem = useCallback(
    ({ item }: ReorderableListRenderItemInfo<Project>) => (
      <ReorderableRow>
        {(drag) => (
          <ProjectRow
            project={item}
            onLongPress={drag}
            onDelete={handleDelete}
          />
        )}
      </ReorderableRow>
    ),
    [handleDelete],
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="relative px-4 pb-2 items-center justify-center border-b border-border">
        <View className="absolute left-2 top-0 bottom-2 justify-center">
          <Pressable
            onPress={() => safeBack("/(tabs)/settings")}
            hitSlop={8}
            accessibilityLabel="Back"
            className="p-2"
          >
            <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
          </Pressable>
        </View>
        <Text
          className="text-foreground text-2xl font-semibold text-center"
          numberOfLines={1}
        >
          Projects
        </Text>
        <View className="absolute right-2 top-0 bottom-2 justify-center items-end">
          {!adding && space?.role !== "viewer" && (
            <Pressable
              onPress={() => {
                setAdding(true);

                setTimeout(() => draftRef.current?.focus(), 50);
              }}
              hitSlop={8}
              accessibilityLabel="New project"
              className="p-2 flex-row items-center gap-1"
            >
              <UiIcon as={Plus} className="text-primary" size={18} />
              <Text className="text-primary text-sm font-medium">New</Text>
            </Pressable>
          )}
        </View>
      </View>

      {adding && (
        <View className="px-4 py-3 border-b border-border bg-muted">
          <View className="flex-row items-center gap-2">
            <TextInput
              ref={draftRef}
              value={draftName}
              onChangeText={setDraftName}
              placeholder="Project name"
              returnKeyType="done"
              onSubmitEditing={() => void handleCreate()}
              editable={!creating}
              className="flex-1 text-foreground text-base bg-background border border-border rounded-md px-3 py-2"
              style={{
                ...singleLineInputStyle({ height: 36, fontSize: 16 }),
                paddingHorizontal: 8,
              }}
            />
            <Pressable
              onPress={() => {
                setAdding(false);
                setDraftName("");
                setCreateError(null);
              }}
              disabled={creating}
              hitSlop={6}
              accessibilityLabel="Cancel"
              className="p-2"
            >
              <UiIcon as={X} className="text-muted-foreground" size={20} />
            </Pressable>
            <Pressable
              onPress={() => void handleCreate()}
              disabled={!draftName.trim() || creating}
              hitSlop={6}
              accessibilityLabel="Create project"
              className="px-3 py-2 rounded-md bg-primary/15 active:bg-primary/25"
            >
              {creating ? (
                <ActivityIndicator size="small" />
              ) : (
                <Text
                  className={
                    draftName.trim()
                      ? "text-primary text-sm font-medium"
                      : "text-muted text-sm font-medium"
                  }
                >
                  Add
                </Text>
              )}
            </Pressable>
          </View>
          {createError && (
            <Text className="text-destructive text-xs mt-2">{createError}</Text>
          )}
        </View>
      )}

      <Text className="text-muted-foreground text-xs px-4 pt-3 pb-1">
        Long-press a project then drag to reorder. The order applies everywhere
        a project list appears.
      </Text>

      <ReorderableList
        className="flex-1"
        data={effective}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        onReorder={handleReorder}
        panGesture={panGesture}
        panActivateAfterLongPress={PROJECT_PAN_ACTIVATE_AFTER_MS}
        cellAnimations={REORDER_CELL_ANIMATIONS}
        contentContainerStyle={REORDERABLE_LIST_CONTENT_STYLE}
        ListEmptyComponent={
          <View className="px-4 pt-6">
            <Text className="text-muted-foreground text-sm">
              No projects yet.
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}
