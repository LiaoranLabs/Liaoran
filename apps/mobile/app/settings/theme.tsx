import { router } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThemeToggle } from "../../src/components/theme-toggle";
import { Icon as UiIcon } from "../../src/components/ui/icon";

export default function ThemeSettingsScreen() {
  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Theme</Text>
        <View className="w-6" />
      </View>

      <ScrollView className="flex-1">
        <View className="px-4 pt-5 pb-3">
          <Text className="text-foreground text-lg font-semibold">
            Choose theme
          </Text>
          <Text className="text-muted-foreground text-sm mt-1">
            Select a named palette for the mobile app.
          </Text>
        </View>
        <ThemeToggle />
      </ScrollView>
    </SafeAreaView>
  );
}
