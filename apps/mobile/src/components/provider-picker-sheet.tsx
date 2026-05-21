import { Check, Server, X } from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { useProviders, type ProviderInfo } from "../lib/use-providers";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

interface ProviderPickerSheetProps {
  open: boolean;
  selectedProvider: string | null;
  onSelect: (provider: string) => void;
  onClose: () => void;
}

export function ProviderPickerSheet({
  open,
  selectedProvider,
  onSelect,
  onClose,
}: ProviderPickerSheetProps) {
  const { data: providers = [] } = useProviders();

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.75}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Provider</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={providers}
        keyExtractor={(p) => p.name}
        renderItem={({ item }) => {
          const isSelected = item.name === selectedProvider;
          return (
            <Pressable
              onPress={() => {
                onSelect(item.name);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <UiIcon as={Server} className={item.configured ? "text-primary" : "text-muted-foreground"} size={18}  />
              <View className="flex-1 ml-3 min-w-0">
                <Text className="text-foreground text-base" numberOfLines={1}>
                  {item.label}
                </Text>
                {!item.configured && (
                  <Text className="text-muted-foreground text-xs">
                    Not configured
                  </Text>
                )}
              </View>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              No providers available.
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

export type { ProviderInfo };
