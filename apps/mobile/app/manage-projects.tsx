import {
  getPositionBetween,
  sortProjectsByOrder,
  type Project,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { router } from "expo-router";
import {
  ArrowLeft,
  Folder,
  FolderOpen,
  GripVertical,
  Plus,
  Trash2,
  X,
} from "lucide-react-native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../src/api/client";
import { projectsCollection } from "../src/collections/projects";
import { useThemeColors } from "../src/styles/themes/use-theme-colors";

const ROW_H = 56;

interface DraggableRowProps {
  project: Project;
  index: number;
  draggingId: SharedValue<string | null>;
  dragStartIndex: SharedValue<number>;
  pointerIndex: SharedValue<number>;
  onCommit: (movedId: string, fromIndex: number, toIndex: number) => void;
  onDelete: (project: Project) => void;
}

/**
 * One row in the reorderable list.
 *
 * The row's vertical position is the sum of two pieces:
 *   1. `visualIndex * ROW_H` — slot the row occupies in the preview
 *      order. For the dragged row, this stays at its original slot;
 *      for siblings, it's the slot they slide into as the dragged row
 *      passes over them.
 *   2. `translationY.value` — only non-zero on the dragged row; tracks
 *      the finger after the long-press activates the pan.
 *
 * pointerIndex (a shared value driven by the dragged row's pan) tells
 * each non-dragging row whether it should slide up, down, or stay put
 * based on whether the pointer is currently above/below its own slot.
 */
function DraggableRow({
  project,
  index,
  draggingId,
  dragStartIndex,
  pointerIndex,
  onCommit,
  onDelete,
}: DraggableRowProps) {
  const c = useThemeColors();
  const translationY = useSharedValue(0);

  // After a successful drop the parent updates previewOrder, which
  // changes this row's `index` from `from` to `to`. In that same
  // commit we reset translationY to 0 and clear draggingId so the
  // new top (`to * ROW_H`) + zero translation lines up with the
  // visual the row had during the spring (which targeted exactly
  // `(to - from) * ROW_H`). Using useLayoutEffect ensures the reset
  // is part of the same paint frame as the index change — without it
  // the dragged row briefly snaps back to its old slot before the
  // reorder is rendered.
  const indexRef = useRef(index);
  useLayoutEffect(() => {
    if (indexRef.current === index) return;
    indexRef.current = index;
    if (draggingId.value === project.id) {
      translationY.value = 0;
      draggingId.value = null;
      dragStartIndex.value = -1;
      pointerIndex.value = -1;
    }
  }, [index, project.id, draggingId, dragStartIndex, pointerIndex, translationY]);

  const pan = Gesture.Pan()
    .activateAfterLongPress(200)
    .onStart(() => {
      draggingId.value = project.id;
      dragStartIndex.value = index;
      pointerIndex.value = index;
    })
    .onUpdate((e) => {
      translationY.value = e.translationY;
      pointerIndex.value = Math.max(
        0,
        index + Math.round(e.translationY / ROW_H),
      );
    })
    .onEnd(() => {
      const from = dragStartIndex.value;
      const to = pointerIndex.value;
      if (from === to) {
        // No reorder — spring back to home. Clear shared state on
        // settle (no preview reorder will fire the useLayoutEffect).
        translationY.value = withSpring(0, undefined, (finished) => {
          "worklet";
          if (!finished) return;
          draggingId.value = null;
          dragStartIndex.value = -1;
          pointerIndex.value = -1;
        });
        return;
      }
      // Spring to the target slot's offset in the OLD layout so the
      // row visually stays at the drop position throughout the spring.
      // When the spring completes we trigger the commit; the parent
      // sets previewOrder → React re-renders with the new index →
      // useLayoutEffect above resets translationY and draggingId in
      // sync with the new top.
      translationY.value = withSpring(
        (to - from) * ROW_H,
        undefined,
        (finished) => {
          "worklet";
          if (finished) scheduleOnRN(onCommit, project.id, from, to);
        },
      );
    });

  const style = useAnimatedStyle(() => {
    const isDragging = draggingId.value === project.id;
    // Sibling rows slide into the slot the dragged row vacates as
    // the finger crosses over them. Two cases:
    //   - dragged moved DOWN past us → we shift up by one slot.
    //   - dragged moved UP past us → we shift down by one slot.
    let slotShift = 0;
    if (draggingId.value && !isDragging) {
      const source = dragStartIndex.value;
      const pointer = pointerIndex.value;
      if (source < pointer && index > source && index <= pointer)
        slotShift = -ROW_H;
      else if (source > pointer && index < source && index >= pointer)
        slotShift = ROW_H;
    }
    return {
      position: "absolute",
      left: 0,
      right: 0,
      top: index * ROW_H,
      zIndex: isDragging ? 10 : 0,
      transform: [
        { translateY: isDragging ? translationY.value : slotShift },
        { scale: isDragging ? 1.02 : 1 },
      ],
      opacity: isDragging ? 0.95 : 1,
      shadowOpacity: isDragging ? 0.2 : 0,
      shadowRadius: isDragging ? 8 : 0,
      shadowOffset: { width: 0, height: isDragging ? 4 : 0 },
      elevation: isDragging ? 6 : 0,
    };
  });

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          { height: ROW_H, backgroundColor: c.background },
          style,
        ]}
        className="border-b border-border"
      >
        <View className="flex-row items-center px-4 h-full">
          <GripVertical color={c.mutedForeground} size={18} />
          <Folder color={c.mutedForeground} size={18} style={{ marginLeft: 12 }} />
          <Text
            className="text-foreground text-base ml-3 flex-1"
            numberOfLines={1}
          >
            {project.name}
          </Text>
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/projects/[projectId]/workspace",
                params: { projectId: project.id, dir: "/" },
              })
            }
            hitSlop={8}
            accessibilityLabel={`Browse ${project.name} workspace`}
            className="p-2 rounded active:bg-muted/20"
          >
            <FolderOpen color={c.mutedForeground} size={18} />
          </Pressable>
          <Pressable
            onPress={() => onDelete(project)}
            hitSlop={8}
            accessibilityLabel={`Delete ${project.name}`}
            className="p-2 rounded active:bg-destructive/15"
          >
            <Trash2 color={c.mutedForeground} size={18} />
          </Pressable>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * Reorder screen for projects. Long-press a row to pick it up, drag
 * to a new position (siblings slide out of the way), release to
 * commit. The new orderNum is computed via getPositionBetween of the
 * neighbors at the drop slot and written through projectsCollection
 * — which PATCHes the cloud and broadcasts to other clients.
 *
 * Web has drag-to-reorder on /projects; mobile lives here under
 * Settings → Manage projects.
 */
export default function ManageProjects() {
  const c = useThemeColors();
  // Manage Projects shows archived projects too so the user can
  // un-archive / delete from one place. Matches the inline query.
  const { data: liveProjects = [] } = useProjects(true);
  const sorted = useMemo(
    () => sortProjectsByOrder(liveProjects),
    [liveProjects],
  );

  // Local preview so the visible order can lead the store during the
  // brief window between drop and the live query reflecting the
  // optimistic update. Cleared once `sorted` matches what we wrote.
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

  const draggingId = useSharedValue<string | null>(null);
  const dragStartIndex = useSharedValue(-1);
  const pointerIndex = useSharedValue(-1);

  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const draftRef = useRef<TextInput>(null);

  async function handleCreate() {
    const name = draftName.trim();
    if (!name || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      // POST returns the canonical row (server allocates id, status,
      // timestamps). The new project lands at the bottom of the cycle
      // because its orderNum starts null and the server orders NULLS
      // LAST — user can drag-reorder afterwards if they want.
      const created = await api.post<Project & { role: "admin" }>(
        "/projects",
        { name },
      );
      projectsCollection.utils.writeUpsert({ ...created, role: "admin" });
      setDraftName("");
      setAdding(false);
    } catch (e) {
      setCreateError((e as Error).message || "Couldn't create project.");
    } finally {
      setCreating(false);
    }
  }

  function handleDelete(project: Project) {
    Alert.alert(
      `Delete "${project.name}"?`,
      "This soft-deletes the project. Tasks stay in the database but no longer show under it.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            // projectsCollection.delete → onDelete handler fires
            // api.delete(/projects/:id) which soft-deletes server-side.
            projectsCollection.delete(project.id);
          },
        },
      ],
    );
  }

  function handleCommit(movedId: string, fromIndex: number, toIndex: number) {
    const clamped = Math.max(0, Math.min(effective.length - 1, toIndex));
    if (clamped === fromIndex) return;
    const next = effective.slice();
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(clamped, 0, moved);
    const before = next[clamped - 1]?.orderNum ?? null;
    const after = next[clamped + 1]?.orderNum ?? null;
    const newOrderNum = getPositionBetween(before, after);
    if (newOrderNum === moved.orderNum) return;
    setPreviewOrder(next);
    pendingRef.current = { projectId: movedId, orderNum: newOrderNum };
    projectsCollection.update(movedId, (draft) => {
      draft.orderNum = newOrderNum;
    });
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center px-2 py-3 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityLabel="Back"
          className="p-2"
        >
          <ArrowLeft color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold ml-1 flex-1">
          Manage projects
        </Text>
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
            <Plus color={c.primary} size={18} />
            <Text className="text-primary text-sm font-medium">New</Text>
          </Pressable>
        )}
      </View>

      {adding && (
        <View className="px-4 py-3 border-b border-border bg-muted/10">
          <View className="flex-row items-center gap-2">
            <TextInput
              ref={draftRef}
              value={draftName}
              onChangeText={setDraftName}
              placeholder="Project name"
              placeholderTextColor={c.mutedForeground}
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
              <X color={c.mutedForeground} size={20} />
            </Pressable>
            <Pressable
              onPress={() => void handleCreate()}
              disabled={!draftName.trim() || creating}
              hitSlop={6}
              accessibilityLabel="Create project"
              className="px-3 py-2 rounded-md bg-primary/15 active:bg-primary/25"
            >
              {creating ? (
                <ActivityIndicator color={c.primary} size="small" />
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
            <Text className="text-destructive text-xs mt-2">
              {createError}
            </Text>
          )}
        </View>
      )}

      <Text className="text-muted-foreground text-xs px-4 pt-3 pb-1">
        Long-press a project then drag to reorder. The order applies
        everywhere a project list appears.
      </Text>

      <ScrollView className="flex-1">
        {effective.length === 0 ? (
          <View className="px-4 pt-6">
            <Text className="text-muted-foreground text-sm">
              No projects yet.
            </Text>
          </View>
        ) : (
          // Absolute-positioning each row keeps the layout stable
          // during drag — the dragged row floats above the others
          // via its own translateY without disturbing their flow.
          <View style={{ height: effective.length * ROW_H }}>
            {effective.map((project, i) => (
              <DraggableRow
                key={project.id}
                project={project}
                index={i}
                draggingId={draggingId}
                dragStartIndex={dragStartIndex}
                pointerIndex={pointerIndex}
                onCommit={handleCommit}
                onDelete={handleDelete}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
