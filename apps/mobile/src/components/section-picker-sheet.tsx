import type { Section } from "@liaoran/shared";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import { Check, Layers, X } from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { useI18n } from "../lib/i18n";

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
  const { t } = useI18n();
  // useSections handles both filters (projectId match + archivedAt
  // is null) server-side via TanStack DB — drops the JS post-filter.
  const { data: sectionsData } = useSections(projectId);
  const sections = sectionsData ?? [];

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.sheet.section")}
        </Text>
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
              <UiIcon as={Layers} className="text-muted-foreground" size={18}  />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.title ?? t("mobile.meta.noSection")}
              </Text>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              {projectId
                ? t("mobile.sheet.noSections")
                : t("mobile.sheet.pickProjectFirst")}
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
