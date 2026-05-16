import { router } from "expo-router";
import { Plus } from "lucide-react-native";
import { Pressable, View } from "react-native";

/**
 * Floating action button pinned to the bottom-right of any (tabs)
 * screen. Tap → push the /capture modal route. Sits above the tab
 * bar via bottom-24 (≈ tab bar height + margin).
 */
export function Fab() {
  return (
    <View
      className="absolute bottom-24 right-6"
      // Render above the tab bar even when content scrolls
      style={{ zIndex: 10 }}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Capture"
        onPress={() => router.push("/capture")}
        className="bg-primary rounded-full w-14 h-14 items-center justify-center shadow-lg active:opacity-80"
      >
        <Plus color="#ffffff" size={28} />
      </Pressable>
    </View>
  );
}
