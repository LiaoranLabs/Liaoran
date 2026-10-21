import { ArrowLeft, Check, Languages } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon as UiIcon } from "../../components/ui/icon";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";

export default function LanguageSettingsScreen() {
  const { back: safeBack } = useSettingsNavigation();
  const { locale, locales, localeLabels, setLocale, t } = useI18n();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => safeBack("/(tabs)/settings")} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("settings.language")}
        </Text>
        <View className="w-6" />
      </View>

      <ScrollView className="flex-1">
        <View className="px-4 pt-5 pb-3">
          <Text className="text-foreground text-lg font-semibold">
            {t("settings.mobile.chooseLanguage")}
          </Text>
          <Text className="text-muted-foreground text-sm mt-1">
            {t("settings.mobile.languageDescription")}
          </Text>
        </View>

        <View className="border-t border-border">
          {locales.map((value) => {
            const active = locale === value;
            return (
              <Pressable
                key={value}
                onPress={() => setLocale(value)}
                className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted"
              >
                <UiIcon
                  as={Languages}
                  className="text-muted-foreground"
                  size={18}
                />
                <Text className="text-foreground text-base ml-3 flex-1">
                  {localeLabels[value]}
                </Text>
                {active && (
                  <UiIcon as={Check} className="text-primary" size={18} />
                )}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
