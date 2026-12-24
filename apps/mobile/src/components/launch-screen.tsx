import { Platform, Text, View } from "react-native";
import Logo from "../../../../logo.svg";
import splash from "../../assets/splash.json";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../styles/themes/theme-provider";

export function useLaunchColors() {
  const { colorScheme, colors, name } = useTheme();
  const dark = colorScheme === "dark";
  const lightBackground =
    name === "daylight" ? splash.backgroundColor : colors.background;
  return {
    backgroundColor: dark ? splash.dark.backgroundColor : lightBackground,
    ink: dark ? splash.backgroundColor : "#10284a",
    dark,
  };
}

export function LaunchScreen() {
  const { locale, t } = useI18n();
  const { backgroundColor, ink } = useLaunchColors();

  return (
    <View
      className="flex-1 items-center justify-center"
      style={{ backgroundColor }}
    >
      <Logo
        accessibilityLabel={t("login.logoAlt")}
        width={splash.imageWidth}
        height={splash.imageWidth}
      />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          position: "absolute",
          top: "50%",
          marginTop: splash.imageWidth / 2 + 18,
          width: "90%",
          textAlign: "center",
          color: ink,
          fontFamily: Platform.OS === "ios" ? "Georgia" : "serif",
          fontSize: 22,
          fontWeight: "700",
          letterSpacing: locale === "en" ? -0.4 : 2,
        }}
      >
        {t("brand.tagline")}
      </Text>
    </View>
  );
}
