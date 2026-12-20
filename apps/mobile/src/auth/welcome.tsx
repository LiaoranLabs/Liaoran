import { Globe2 } from "lucide-react-native";
import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Logo from "../../../../logo.svg";
import { useLaunchColors } from "../components/launch-screen";
import { APP_VERSION } from "../lib/app-version";
import { useI18n } from "../lib/i18n";
import { WelcomeIllustration } from "./welcome-illustration";

function useWelcomeLayout() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const availableHeight = height - insets.top - insets.bottom;
  const availableWidth = width - insets.left - insets.right - 48;
  const wide = availableWidth >= 512 && width > height;
  const compact = availableHeight < 680;
  const short = !wide && availableHeight < 600;
  const reservedHeight = wide ? 184 : compact ? 404 : 436;
  const artWidth = Math.min(
    wide ? (availableWidth - 28) / 2 : availableWidth,
    Math.max(wide ? 212 : 246, (availableHeight - reservedHeight) * 1.2),
    390,
  );
  return { wide, compact, short, artWidth };
}

export function Welcome({ children }: { children: ReactNode }) {
  const { t, locale, localeLabels, setLocale } = useI18n();
  const { ink } = useLaunchColors();
  const { wide, compact, short, artWidth } = useWelcomeLayout();
  const nextLocale = locale === "en" ? "zh-CN" : "en";

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.page, { maxWidth: wide ? 960 : 428 }]}>
        <View className="flex-row flex-wrap items-center justify-between">
          <View className="flex-row items-center gap-2">
            <Logo width={30} height={30} accessible={false} />
            <Text style={[styles.display, { color: ink, fontSize: 24 }]}>
              {t("brand.displayName")}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("common.language")}, ${localeLabels[nextLocale]}`}
            onPress={() => setLocale(nextLocale)}
            className="min-h-12 flex-row items-center gap-1.5 px-1 active:opacity-50"
          >
            <Globe2 size={17} strokeWidth={1.7} color={ink} />
            <Text style={{ color: ink }} className="text-sm font-medium">
              {localeLabels[nextLocale]}
            </Text>
          </Pressable>
        </View>

        <View style={[styles.main, wide && styles.wide]}>
          <View
            style={[
              styles.hero,
              wide && styles.column,
              compact && styles.compactHero,
            ]}
          >
            <WelcomeIllustration width={artWidth} />
            <Text
              accessibilityRole="header"
              style={[
                styles.display,
                {
                  width: "100%",
                  color: ink,
                  fontSize: compact ? 31 : 37,
                  marginTop: compact ? 12 : 24,
                  letterSpacing: locale === "en" ? -1.2 : 1,
                },
              ]}
            >
              {t("brand.tagline")}
            </Text>
            {!short && (
              <Text className="mt-2 text-center text-base leading-6 text-muted-foreground">
                {t("mobile.welcome.description")}
              </Text>
            )}
          </View>
          <View
            style={[
              styles.actions,
              wide && styles.column,
              compact && styles.compactActions,
            ]}
          >
            {children}
          </View>
        </View>

        <Text className="mt-1 text-center text-xs text-muted-foreground opacity-70">
          {APP_VERSION}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: "center", paddingHorizontal: 24 },
  page: { flexGrow: 1, width: "100%", paddingTop: 4, paddingBottom: 8 },
  main: { flexGrow: 1, justifyContent: "center", alignItems: "center" },
  wide: { flexDirection: "row", gap: 28 },
  column: { flexBasis: 0, flexGrow: 1, flexShrink: 1 },
  hero: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    paddingVertical: 20,
    maxHeight: 550,
  },
  compactHero: { paddingTop: 6, paddingBottom: 10 },
  display: {
    fontFamily: Platform.OS === "ios" ? "Georgia" : "serif",
    fontWeight: "700",
    textAlign: "center",
  },
  actions: {
    gap: 12,
    width: "100%",
    maxWidth: 390,
    minHeight: 240,
    justifyContent: "center",
  },
  compactActions: { gap: 8, minHeight: 220 },
});
