/**
 * Passwordless email auth UI for the mobile login screen. `email`
 * collects the address, `verify` the code (which signs an existing
 * account in or creates a new one). Mirrors the web login flow.
 */
import { router } from "expo-router";
import { classifyAuthEmailError } from "@liaoran/shared";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { getMutedPlaceholderTextColor } from "../styles/themes/placeholders";
import { ThemeConsumer } from "../styles/themes/theme-provider";
import { POST_LOGIN_ROUTE } from "./route-guard";
import { sendLoginOtp, verifyLoginOtp } from "./email-auth";

export type EmailAuthStep = "email" | "verify";
type Step = EmailAuthStep;

// text-[16px] instead of text-base: text-base also sets lineHeight 24,
// which throws off iOS TextInput vertical centering in a fixed-height
// field; py-0 strips Android's default vertical padding for the same
// reason. Without an explicit lineHeight both platforms center the text
// and placeholder in the 48px field.
const INPUT_CLASS =
  "h-12 bg-card border border-border rounded-xl px-4 py-0 text-[16px] text-foreground";

export function EmailAuthForm({
  devVerificationCode,
  onStepChange,
  onEmailInputFocusChange,
}: {
  devVerificationCode?: string;
  /** Lets the login screen mirror the web flow, which hides the social
   * buttons while the verification-code step is showing. */
  onStepChange?: (step: EmailAuthStep) => void;
  /** Fired when the email input gains/loses focus so the login screen
   * can hide the social buttons while the user is typing. */
  onEmailInputFocusChange?: (focused: boolean) => void;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("email");

  function goToStep(next: Step) {
    setStep(next);
    onStepChange?.(next);
  }
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  function finish() {
    router.replace(POST_LOGIN_ROUTE);
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  function submitEmail() {
    if (!email.trim()) return;
    void run(async () => {
      try {
        await sendLoginOtp(email.trim());
        setNotice("");
        setCode(devVerificationCode ?? "");
        goToStep("verify");
      } catch (e) {
        setError(t(classifyAuthEmailError(e) ?? "login.failed"));
      }
    });
  }

  function submitVerify() {
    if (!code.trim()) return;
    void run(async () => {
      try {
        await verifyLoginOtp(email.trim(), code.trim());
        finish();
      } catch (e) {
        setError(t(classifyAuthEmailError(e) ?? "login.failed"));
      }
    });
  }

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
            <Pressable
              onPress={() =>
                void run(async () => {
                  await sendLoginOtp(email.trim());
                  setNotice(t("login.verify.resent"));
                })
              }
            >
              <Text className="text-muted-foreground text-xs">
                {t("login.verify.resend")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                goToStep("email");
                setCode("");
                setError("");
              }}
            >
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
                onFocus={() => onEmailInputFocusChange?.(true)}
                onBlur={() => onEmailInputFocusChange?.(false)}
                className={INPUT_CLASS}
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
