import { Check, Cpu, X } from "lucide-react-native";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { useProviderModels } from "../lib/use-providers";
import { BottomSheet } from "./bottom-sheet";
import { useThemeColors } from "../styles/themes/use-theme-colors";

interface ModelPickerSheetProps {
  open: boolean;
  provider: string | null;
  selectedModel: string | null;
  onSelect: (modelId: string) => void;
  onClose: () => void;
}

export function ModelPickerSheet({
  open,
  provider,
  selectedModel,
  onSelect,
  onClose,
}: ModelPickerSheetProps) {

  const c = useThemeColors();
  // Hooks must run unconditionally; the query is `enabled: !!provider`
  // so an absent provider just returns an empty array.
  const { data: models = [], isLoading } = useProviderModels(provider);

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.8}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <X color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Model</Text>
        <View className="w-6" />
      </View>

      {isLoading ? (
        <View className="px-4 py-6 items-center">
          <ActivityIndicator color={c.primary} />
        </View>
      ) : !provider ? (
        <View className="px-4 py-6">
          <Text className="text-muted-foreground text-sm text-center">
            Pick a provider first.
          </Text>
        </View>
      ) : (
        <FlatList
          style={{ flexShrink: 1 }}
          data={models}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => {
            const isSelected = item.id === selectedModel;
            return (
              <Pressable
                onPress={() => {
                  onSelect(item.id);
                  onClose();
                }}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                <Cpu color={c.mutedForeground} size={18} />
                <View className="flex-1 ml-3 min-w-0">
                  <Text className="text-foreground text-base" numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.id !== item.name && (
                    <Text
                      className="text-muted-foreground text-xs"
                      numberOfLines={1}
                    >
                      {item.id}
                    </Text>
                  )}
                </View>
                {isSelected && <Check color={c.primary} size={18} />}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View className="px-4 py-6">
              <Text className="text-muted-foreground text-sm text-center">
                No models published for this provider.
              </Text>
            </View>
          }
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      )}
    </BottomSheet>
  );
}
