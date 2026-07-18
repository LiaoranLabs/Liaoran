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
  View,
} from "react-native";
import ReorderableList, {
  reorderItems,
  type ReorderableListReorderEvent,
  type ReorderableListRenderItemInfo,
} from "react-native-reorderable-list";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  ReorderableRow,
  REORDER_CELL_ANIMATIONS,
  REORDERABLE_LIST_CONTENT_STYLE,
  useReorderPanGesture,
} from "../src/components/reorderable-task-common";
import { Icon as UiIcon } from "../src/components/ui/icon";
import { localFirstClient } from "../src/lib/local-first";
import { safeBack } from "../src/lib/navigation";

const ROW_H = 56;

// Project rows pick up faster than task rows (no swipe gestures to
// disambiguate from); the list pan's activation gate stays slightly
// above it, same contract as the task lists.
const PROJECT_ROW_LONG_PRESS_MS = 200;
const PROJECT_PAN_ACTIVATE_AFTER_MS = PROJECT_ROW_LONG_PRESS_MS + 50;

// One project row. Long-press picks it up (drag), the trash button deletes.
// The drag pickup (haptic + jiggle) and the reorder mechanics live in the
// shared ReorderableRow / ReorderableList, same as the task lists.
function ProjectRow({
  project,
  onLongPress,
  onDelete,
}: {
  project: Project;
  onLongPress: () => void;
  onDelete: (project: Project) => void;
}) {
  return (
    <Pressable
      onLongPress={onLongPress}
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

/**
 * Reorder screen for projects. Long-press a row to pick it up, drag to a new
 * position, release to commit. The new orderNum is computed via
 * getPositionBetween of the neighbors at the drop slot and written through the
 * shared local-first project action so other clients receive the same sync op.
 *
 * Web has drag-to-reorder on /projects; mobile lives here under
 * Settings → Manage projects.
 */
export default function ManageProjects() {
  // Manage Projects shows archived projects too so the user can
  // un-archive / delete from one place. Matches the inline query.
  const { data: liveProjects = [] } = useProjects(true);
  const sorted = useMemo(
    () => sortProjectsByOrder(liveProjects),
    [liveProjects],
  );

  // Local preview so the visible order can lead the store during the brief
  // window between drop and the live query reflecting the optimistic update.
  // Cleared once `sorted` matches what we wrote.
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
  const draftRef = useRef<TextInput>(null);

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

  const handleDelete = useCallback((project: Project) => {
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
  }, []);

  const handleReorder = useCallback(
    ({ from, to }: ReorderableListReorderEvent) => {
      if (from === to) return;
      const next = reorderItems(effective, from, to);
      const moved = next[to];
      if (!moved) return;
      // Neighbors at the drop slot in the reordered list drive the new orderNum.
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
    [effective],
  );

  const renderItem = useCallback(
    ({ item }: ReorderableListRenderItemInfo<Project>) => (
      <ReorderableRow>
        {(drag) => (
          <ProjectRow project={item} onLongPress={drag} onDelete={handleDelete} />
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
          {!adding && (
            <Pressable
              onPress={() => {
                setAdding(true);
                // Focus on next tick so the input has mounted.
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
        <View className="px-4 py-3 border-b border-border bg-muted/10">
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
                fontSize: 16,
                lineHeight: 20,
                padding: 8,
                textAlignVertical: "center",
                includeFontPadding: false,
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
        Long-press a project then drag to reorder. The order applies everywhere a
        project list appears.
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
