import { Check, Monitor, Moon, Sun } from "lucide-react-native";
import { useColorScheme } from "nativewind";
import { Pressable, Text, View } from "react-native";
import { useThemeColors } from "../styles/themes/use-theme-colors";

const OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

type ThemeValue = (typeof OPTIONS)[number]["value"];

export function ThemeToggle() {

  const c = useThemeColors();
  // NativeWind's `colorScheme` reflects the resolved value (light|dark);
  // its underlying setter accepts "system" too, but the hook doesn't
  // surface the user's "system" preference separately. For most needs
  // — and to keep this dependency-free — we track the chosen value
  // alongside the resolved one inside `setColorScheme`.
  const { colorScheme, setColorScheme } = useColorScheme();

  function select(value: ThemeValue) {
    setColorScheme(value);
  }

  return (
    <View className="border-t border-border">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = colorScheme === value;
        return (
          <Pressable
            key={value}
            onPress={() => select(value)}
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <Icon color={c.mutedForeground} size={18} />
            <Text className="text-muted-foreground text-sm ml-3 w-20">
              {label}
            </Text>
            <View className="flex-1" />
            {active && <Check color={c.primary} size={18} />}
          </Pressable>
        );
      })}
    </View>
  );
}
