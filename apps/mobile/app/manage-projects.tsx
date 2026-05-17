import type { Project } from "@liaoran/shared";
import { getPositionBetween } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { router } from "expo-router";
import { ArrowLeft, ChevronDown, ChevronUp, Folder } from "lucide-react-native";
import { useMemo } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { projectsCollection } from "../src/collections/projects";

function sortByOrderNum(a: Project, b: Project): number {
  const ao = a.orderNum ?? Number.POSITIVE_INFINITY;
  const bo = b.orderNum ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao - bo;
  const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
  const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
  return aCreated - bCreated;
}

/**
 * Reorder screen for projects. Each row has up/down chevrons that
 * compute a fresh orderNum via getPositionBetween and write it through
 * the projects collection (which PATCHes the backend and broadcasts
 * the change to other clients via the WS bridge).
 *
 * Web has drag-to-reorder in the sidebar; mobile lives here under
 * Settings → Manage projects until we ship a draggable list component.
 */
export default function ManageProjects() {
  const { data: projects = [] } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const sorted = useMemo(
    () => [...projects].sort(sortByOrderNum),
    [projects],
  );

  function move(index: number, direction: -1 | 1) {
    const moved = sorted[index];
    if (!moved) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;
    // New neighbors after the move: bracket the swap target so the
    // dropped project lands either just above or just below it.
    const above =
      direction === -1 ? sorted[targetIndex - 1] : sorted[targetIndex];
    const below =
      direction === -1 ? sorted[targetIndex] : sorted[targetIndex + 1];
    const newOrderNum = getPositionBetween(
      above?.orderNum ?? null,
      below?.orderNum ?? null,
    );
    projectsCollection.update(moved.id, (draft) => {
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
          <ArrowLeft color="#8a8f98" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold ml-1">
          Manage projects
        </Text>
      </View>

      <Text className="text-muted-foreground text-xs px-4 pt-3 pb-1">
        Tap the arrows to reorder. The order applies everywhere a project
        list appears (Tasks pager, sidebar, pickers).
      </Text>

      <FlatList
        data={sorted}
        keyExtractor={(p) => p.id}
        renderItem={({ item, index }) => {
          const upDisabled = index === 0;
          const downDisabled = index === sorted.length - 1;
          return (
            <View className="flex-row items-center px-4 py-3 border-b border-border">
              <Folder color="#8a8f98" size={18} />
              <Text
                className="text-foreground text-base ml-3 flex-1"
                numberOfLines={1}
              >
                {item.name}
              </Text>
              <Pressable
                onPress={() => move(index, -1)}
                disabled={upDisabled}
                hitSlop={6}
                accessibilityLabel={`Move ${item.name} up`}
                className="p-2 active:bg-muted/20 rounded"
              >
                <ChevronUp
                  color={upDisabled ? "#3a3d44" : "#8a8f98"}
                  size={20}
                />
              </Pressable>
              <Pressable
                onPress={() => move(index, 1)}
                disabled={downDisabled}
                hitSlop={6}
                accessibilityLabel={`Move ${item.name} down`}
                className="p-2 active:bg-muted/20 rounded"
              >
                <ChevronDown
                  color={downDisabled ? "#3a3d44" : "#8a8f98"}
                  size={20}
                />
              </Pressable>
            </View>
          );
        }}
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
