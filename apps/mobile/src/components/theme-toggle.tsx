import { APP_THEMES, SYSTEM_THEME, type ThemeSelection } from "@liaoran/shared/theme";
import { Check, Coffee, Leaf, Monitor, Moon, Sun } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { ThemeConsumer } from "../styles/themes/theme-provider";
import { Icon as UiIcon } from "./ui/icon";

const ICON_BY_THEME = {
  daylight: Sun,
  midnight: Moon,
  sepia: Coffee,
  forest: Leaf,
  system: Monitor,
} as const;

const OPTIONS = [
  { value: SYSTEM_THEME, label: "System" },
  ...APP_THEMES,
] as const satisfies readonly { value: ThemeSelection; label: string }[];

export function ThemeToggle() {
  return (
    <ThemeConsumer>
      {(context) => {
        if (!context) return null;
        const { effectiveThemeName, selectedTheme, setTheme } = context;

        return (
          <View className="border-t border-border">
            {OPTIONS.map(({ value, label }) => {
              const active = selectedTheme === value;
              return (
                <Pressable
                  key={value}
                  onPress={() => setTheme(value)}
                  className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
                >
                  <UiIcon
                    as={ICON_BY_THEME[value]}
                    className="text-muted-foreground"
                    size={18}
                  />
                  <View className="ml-3">
                    <Text className="text-muted-foreground text-sm w-24">
                      {label}
                    </Text>
                    {value === SYSTEM_THEME && (
                      <Text className="text-muted-foreground/70 text-xs">
                        {effectiveThemeName}
                      </Text>
                    )}
                  </View>
                  <View className="flex-1" />
                  {active && (
                    <UiIcon as={Check} className="text-primary" size={18} />
                  )}
                </Pressable>
              );
            })}
          </View>
        );
      }}
    </ThemeConsumer>
  );
}
