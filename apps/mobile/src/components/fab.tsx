import { Plus } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

interface FabProps {
  onPress: () => void;
}

/**
 * Floating action button pinned to the bottom-right of any (tabs)
 * screen. Sits above the tab bar via bottom-24 (≈ tab bar height +
 * margin). Press handler is owned by the parent so it can open
 * whatever sheet/modal it manages.
 */
export function Fab({ onPress }: FabProps) {
  const { t } = useI18n();

  return (
    <View
      className="absolute bottom-24 right-6"
      style={{ zIndex: 10 }}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("mobile.fab.capture")}
        onPress={onPress}
        className="bg-primary rounded-full w-14 h-14 items-center justify-center shadow-lg active:opacity-80"
      >
        <UiIcon as={Plus} className="text-primary-foreground" size={28}  />
      </Pressable>
    </View>
  );
}
