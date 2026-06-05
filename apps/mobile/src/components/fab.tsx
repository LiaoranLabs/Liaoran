import { Plus } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

interface FabProps {
  onPress: () => void;
  // Distance from the screen bottom, in px — anchors the button a fixed
  // gap above the (variable-height) tab bar. Defaults to the legacy 96px.
  bottomOffset?: number;
  // Kept mounted but hidden (e.g. on tabs without a create affordance) so
  // switching tabs never unmounts/remounts it — a remounted absolute view
  // flashes and re-settles its position.
  hidden?: boolean;
}

/**
 * Floating action button pinned to the bottom-right of any (tabs)
 * screen. Sits a fixed gap above the tab bar. Press handler is owned by
 * the parent so it can open whatever sheet/modal it manages.
 */
export function Fab({ onPress, bottomOffset = 96, hidden = false }: FabProps) {
  const { t } = useI18n();

  return (
    <View
      className="absolute right-6"
      style={{ bottom: bottomOffset, zIndex: 10, opacity: hidden ? 0 : 1 }}
      pointerEvents={hidden ? "none" : "box-none"}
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
