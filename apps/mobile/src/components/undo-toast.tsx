import { Pressable, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { Text } from "./ui/text";

interface UndoToastProps {
  message: string;
  onUndo: () => void;
}

// Floating toast pinned above the bottom safe area. Absolute-positioned so
// it overlays whatever list is behind it without taking layout space.
export function UndoToast({ message, onUndo }: UndoToastProps) {
  const { t } = useI18n();
  return (
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 bottom-4 items-center px-4"
    >
      <View className="flex-row items-center justify-between bg-card border border-border rounded-lg px-4 py-3 shadow-lg w-full max-w-md">
        <Text className="text-foreground text-sm flex-1">{message}</Text>
        <Pressable onPress={onUndo} hitSlop={8} className="ml-3">
          <Text className="text-primary text-sm font-medium">
            {t("mobile.common.undo")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
