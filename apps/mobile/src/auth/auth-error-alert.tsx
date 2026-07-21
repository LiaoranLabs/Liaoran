import type { AuthFailureReason } from "@liaoran/shared";
import { Linking, Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";

export const APPLE_SIGN_IN_HELP_URL =
  "https://support.apple.com/en-us/102571";

type AuthErrorAlertProps = {
  failure: AuthFailureReason;
  provider?: string | null;
  retrying?: boolean;
  onRetryApple?: () => void;
  onReturnToLogin?: () => void;
};

export function AuthErrorAlert({
  failure,
  provider,
  retrying = false,
  onRetryApple,
  onReturnToLogin,
}: AuthErrorAlertProps) {
  const { t } = useI18n();
  const isApple =
    provider?.toLowerCase() === "apple" ||
    failure === "apple_email_unavailable";
  const title =
    failure === "apple_email_unavailable"
      ? t("login.error.appleEmailUnavailable.title")
      : t("login.error.oauthFailed.title");
  const body =
    failure === "apple_email_unavailable"
      ? t("login.error.appleEmailUnavailable.body")
      : t("login.error.oauthFailed.body");

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="w-full gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3"
    >
      <Text className="text-foreground text-sm font-semibold">{title}</Text>
      <Text className="text-muted-foreground text-sm leading-5">{body}</Text>
      {isApple ? (
        <View className="mt-1 flex-row flex-wrap items-center gap-3">
          {onRetryApple ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(
                "login.error.appleEmailUnavailable.retry",
              )}
              disabled={retrying}
              onPress={onRetryApple}
              className={`rounded-md bg-primary px-3 py-2 ${
                retrying ? "opacity-60" : "active:opacity-80"
              }`}
            >
              <Text className="text-primary-foreground text-sm font-medium">
                {t("login.error.appleEmailUnavailable.retry")}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(APPLE_SIGN_IN_HELP_URL).catch(() => {});
            }}
            className="px-1 py-2 active:opacity-70"
          >
            <Text className="text-primary text-sm font-medium underline">
              {t("login.error.appleEmailUnavailable.help")}
            </Text>
          </Pressable>
        </View>
      ) : onReturnToLogin ? (
        <View className="mt-1 flex-row">
          <Pressable
            accessibilityRole="button"
            onPress={onReturnToLogin}
            className="rounded-md bg-primary px-3 py-2 active:opacity-80"
          >
            <Text className="text-primary-foreground text-sm font-medium">
              {t("auth.signIn")}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
