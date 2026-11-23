import { View } from "react-native";
import Logo from "../../../../logo.svg";
import { useI18n } from "../lib/i18n";

export function LaunchScreen() {
  const { t } = useI18n();

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <Logo accessibilityLabel={t("login.logoAlt")} width={96} height={96} />
    </View>
  );
}
