/**
 * Passwordless email auth UI for the mobile login screen. `email`
 * collects the address, `verify` the code (which signs an existing
 * account in or creates a new one). Mirrors the web login flow.
 */
import { router } from "expo-router";
import {
  useEmailOtpLogin,
  type EmailOtpClient,
  type EmailOtpStep,
} from "@liaoran/shared/hooks/use-email-otp-login";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { singleLineInputStyle } from "../styles/text-metrics";
import { getMutedPlaceholderTextColor } from "../styles/themes/placeholders";
import { ThemeConsumer } from "../styles/themes/theme-provider";
import { POST_LOGIN_ROUTE } from "./route-guard";
import { sendLoginOtp, verifyLoginOtp } from "./email-auth";

export type EmailAuthStep = EmailOtpStep;

const emailOtpClient: EmailOtpClient = {
  sendOtp: sendLoginOtp,
  verifyOtp: verifyLoginOtp,
};

// Vertical centering (height, font size, platform quirks) comes from
// the shared metric helper; the className carries only chrome.
const INPUT_CLASS =
  "bg-card border border-border rounded-xl px-4 text-foreground";
const INPUT_METRICS = singleLineInputStyle({ height: 48, fontSize: 16 });

export function EmailAuthForm({
  devVerificationCode,
  onStepChange,
}: {
  devVerificationCode?: string;
  /** Lets the login screen mirror the web flow, which hides the social
   * buttons while the verification-code step is showing. */
  onStepChange?: (step: EmailAuthStep) => void;
}) {
  const { t } = useI18n();
  const {
    step,
    email,
    code,
    busy,
    errorKey,
    noticeKey,
    setEmail,
    setCode,
    submitEmail,
    submitVerify,
    resendCode,
    backToEmail,
  } = useEmailOtpLogin({
    client: emailOtpClient,
    devVerificationCode,
    onSignedIn: () => router.replace(POST_LOGIN_ROUTE),
    onStepChange,
  });
  const error = errorKey ? t(errorKey) : "";
  const notice = noticeKey ? t(noticeKey) : "";

  const submitLabel = (label: string) =>
    busy ? <ActivityIndicator size="small" color="white" /> : (
      <Text className="text-primary-foreground text-base font-medium">{label}</Text>
    );

  return (
    <View className="w-full gap-3">
      {error ? (
        <Text className="text-destructive text-sm text-center">{error}</Text>
      ) : notice ? (
        <Text className="text-muted-foreground text-sm text-center">{notice}</Text>
      ) : null}

      {step === "verify" ? (
        <>
          <Text className="text-foreground text-sm font-medium">
            {t("login.verify.title")}
          </Text>
          <Text className="text-muted-foreground text-sm">
            {t("login.verify.sentTo").replace("{email}", email)}
          </Text>
          <ThemeConsumer>
            {(themeContext) => (
              <TextInput
                value={code}
                onChangeText={setCode}
                placeholder={t("login.verify.placeholder")}
                placeholderTextColor={getMutedPlaceholderTextColor(
                  themeContext?.theme.colors.mutedForeground,
                )}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                editable={!busy}
                className={INPUT_CLASS}
                style={INPUT_METRICS}
              />
            )}
          </ThemeConsumer>
          {devVerificationCode ? (
            <Text className="text-muted-foreground text-xs">
              {t("login.verify.devHint").replace("{code}", devVerificationCode)}
            </Text>
          ) : null}
          <Pressable
            onPress={submitVerify}
            disabled={busy || !code.trim()}
            className="h-12 bg-primary rounded-xl px-4 items-center justify-center"
          >
            {submitLabel(t("login.verify.submit"))}
          </Pressable>
          <View className="flex-row justify-between">
            <Pressable onPress={resendCode}>
              <Text className="text-muted-foreground text-xs">
                {t("login.verify.resend")}
              </Text>
            </Pressable>
            <Pressable onPress={backToEmail}>
              <Text className="text-muted-foreground text-xs">
                {t("login.verify.back")}
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <ThemeConsumer>
            {(themeContext) => (
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder={t("login.email.placeholder")}
                placeholderTextColor={getMutedPlaceholderTextColor(
                  themeContext?.theme.colors.mutedForeground,
                )}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                className={INPUT_CLASS}
                style={INPUT_METRICS}
              />
            )}
          </ThemeConsumer>
          <Pressable
            onPress={submitEmail}
            disabled={busy || !email.trim()}
            className="h-12 bg-primary rounded-xl px-4 items-center justify-center"
          >
            {submitLabel(t("login.continue"))}
          </Pressable>
        </>
      )}
    </View>
  );
}
