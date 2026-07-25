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
import { POST_LOGIN_ROUTE } from "./route-guard";
import { sendLoginOtp, verifyLoginOtp } from "./email-auth";

type Step = "email" | "verify";

const INPUT_CLASS =
  "bg-card border border-border rounded-md p-3 text-foreground";

export function EmailAuthForm({
  devVerificationCode,
}: {
  devVerificationCode?: string;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("email");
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
        setStep("verify");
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
          <TextInput
            value={code}
            onChangeText={setCode}
            placeholder={t("login.verify.placeholder")}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            editable={!busy}
            className={INPUT_CLASS}
          />
          {devVerificationCode ? (
            <Text className="text-muted-foreground text-xs">
              {t("login.verify.devHint").replace("{code}", devVerificationCode)}
            </Text>
          ) : null}
          <Pressable
            onPress={submitVerify}
            disabled={busy || !code.trim()}
            className="bg-primary rounded-md px-4 py-3 items-center"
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
                setStep("email");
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
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder={t("login.email.placeholder")}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            className={INPUT_CLASS}
          />
          <Pressable
            onPress={submitEmail}
            disabled={busy || !email.trim()}
            className="bg-primary rounded-md px-4 py-3 items-center"
          >
            {submitLabel(t("login.continue"))}
          </Pressable>
        </>
      )}
    </View>
  );
}
