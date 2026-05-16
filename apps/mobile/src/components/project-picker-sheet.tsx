import { useLiveQuery } from "@tanstack/react-db";
import { Check, Folder, Inbox, X } from "lucide-react-native";
import { FlatList, Modal, Pressable, Text, View } from "react-native";
import { projectsCollection } from "../collections/projects";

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
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-background">
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={onClose} hitSlop={8}>
            <X color="#8a8f98" size={22} />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">Project</Text>
          <View className="w-6" />
        </View>

        <FlatList
          data={[null, ...(projects ?? [])]}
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
                  <Inbox color="#8a8f98" size={18} />
                ) : (
                  <Folder color="#8a8f98" size={18} />
                )}
                <Text className="text-foreground text-base ml-3 flex-1">
                  {item?.name ?? "Inbox (no project)"}
                </Text>
                {isSelected && <Check color="#5e6ad2" size={18} />}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      </View>
    </Modal>
  );
}
