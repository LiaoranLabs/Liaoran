import { Bot, Check, User, X } from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { useAgents, type AgentSummary } from "../lib/use-agents";
import { useI18n } from "../lib/i18n";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

interface AssigneePickerSheetProps {
  open: boolean;
  selectedAgentId: string | null;
  onSelect: (agentId: string | null) => void;
  onClose: () => void;
}

export function AssigneePickerSheet({
  open,
  selectedAgentId,
  onSelect,
  onClose,
}: AssigneePickerSheetProps) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.sheet.assignee")}
        </Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={[null, ...agents] as (AgentSummary | null)[]}
        keyExtractor={(a) => a?.id ?? "__none__"}
        renderItem={({ item }) => {
          const isSelected =
            item == null
              ? selectedAgentId == null
              : item.id === selectedAgentId;
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.id ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              {item == null ? (
                <UiIcon as={User} className="text-muted-foreground" size={18}  />
              ) : (
                <UiIcon as={Bot} className="text-muted-foreground" size={18}  />
              )}
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.name ?? t("mobile.sheet.noAssignee")}
              </Text>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          // Empty here means agents.length === 0 (no agents created yet).
          // The unassigned row above still appears via the [null, ...]
          // spread, so this only renders when the agent list is empty.
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              {t("mobile.sheet.noAgents")}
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
