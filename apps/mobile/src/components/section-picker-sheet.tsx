import type { Section } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { Check, Layers, X } from "lucide-react-native";
import { useMemo } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { sectionsCollection } from "../collections/sections";
import { BottomSheet } from "./bottom-sheet";
import { useThemeColors } from "../styles/themes/use-theme-colors";

interface SectionPickerSheetProps {
  open: boolean;
  projectId: string | null;
  selectedSectionId: string | null;
  onSelect: (sectionId: string | null) => void;
  onClose: () => void;
}

export function SectionPickerSheet({
  open,
  projectId,
  selectedSectionId,
  onSelect,
  onClose,
}: SectionPickerSheetProps) {

  const c = useThemeColors();
  const { data: allSections } = useLiveQuery((q) =>
    q.from({ section: sectionsCollection }),
  );
  const sections = useMemo(
    () =>
      (allSections ?? []).filter(
        (s) => s.projectId === projectId && s.archivedAt == null,
      ),
    [allSections, projectId],
  );

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <X color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Section</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={[null, ...sections] as (Section | null)[]}
        keyExtractor={(s) => s?.id ?? "__none__"}
        renderItem={({ item }) => {
          const isSelected =
            item == null
              ? selectedSectionId == null
              : item.id === selectedSectionId;
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.id ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <Layers color={c.mutedForeground} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.title ?? "No section"}
              </Text>
              {isSelected && <Check color={c.primary} size={18} />}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              {projectId
                ? "This project has no sections."
                : "Pick a project first to choose a section."}
            </Text>
          </View>
        }
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
      />
    </BottomSheet>
  );
}
