import type { Project } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { Check, Folder, Inbox, X } from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { useI18n } from "../lib/i18n";

interface ProjectPickerSheetProps {
  open: boolean;
  selectedProjectId: string | null;
  onSelect: (projectId: string | null) => void;
  onClose: () => void;
}

export function ProjectPickerSheet({
  open,
  selectedProjectId,
  onSelect,
  onClose,
}: ProjectPickerSheetProps) {
  const { t } = useI18n();
  // Picker excludes archived projects — assigning a task to one is
  // unusual enough that the default exclude is fine.
  const { data: projects } = useProjects();

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.sheet.project")}
        </Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={[null, ...(projects ?? [])] as (Project | null)[]}
        keyExtractor={(p) => p?.id ?? "__inbox__"}
        renderItem={({ item }) => {
          const isSelected =
            item == null
              ? selectedProjectId == null
              : item.id === selectedProjectId;
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.id ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              {item == null ? (
                <UiIcon as={Inbox} className="text-muted-foreground" size={18}  />
              ) : (
                <UiIcon as={Folder} className="text-muted-foreground" size={18}  />
              )}
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.name ?? t("mobile.project.inboxNoProject")}
              </Text>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
      />
    </BottomSheet>
  );
}
