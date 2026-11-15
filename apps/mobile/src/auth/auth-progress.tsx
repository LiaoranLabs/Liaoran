import { ActivityIndicator, Text, View } from "react-native";
import Logo from "../../../../logo.svg";
import { useI18n } from "../lib/i18n";

export function AuthProgress({
  waitingForCallback = false,
}: {
  waitingForCallback?: boolean;
}) {
  const { t } = useI18n();
  const title = t(
    waitingForCallback ? "login.signingIn" : "login.completingSignIn",
  );

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={title}
      accessibilityLiveRegion="polite"
      className="flex-1 items-center justify-center bg-background px-6"
    >
      <View className="w-full max-w-sm items-center">
        <Logo accessibilityLabel={t("login.logoAlt")} height={64} width={64} />
        <Text className="mt-4 text-2xl font-semibold text-foreground">
          {t("brand.displayName")}
        </Text>
        <ActivityIndicator className="mt-8" size="large" />
        <Text className="mt-5 text-center text-xl font-semibold text-foreground">
          {title}
        </Text>
        <Text className="mt-2 text-center text-sm leading-6 text-muted-foreground">
          {t(
            waitingForCallback
              ? "login.waitingForCallback"
              : "login.completingSignInDescription",
          )}
        </Text>
      </View>
    </View>
  );
}
