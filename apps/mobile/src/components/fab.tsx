import { Plus } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

interface FabProps {
  onPress: () => void;

  bottomOffset?: number;

  hidden?: boolean;
}

export function Fab({ onPress, bottomOffset = 96, hidden = false }: FabProps) {
  const { t } = useI18n();

  return (
    <View
      className="absolute right-[18px]"
      style={{ bottom: bottomOffset, zIndex: 10, opacity: hidden ? 0 : 1 }}
      pointerEvents={hidden ? "none" : "box-none"}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("mobile.fab.capture")}
        onPress={onPress}
        className="bg-primary-action rounded-full w-14 h-14 items-center justify-center shadow-lg active:opacity-80"
      >
        <UiIcon
          as={Plus}
          className="text-primary-action-foreground"
          size={28}
        />
      </Pressable>
    </View>
  );
}
