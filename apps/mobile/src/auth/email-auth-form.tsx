import { useEmailOtpLogin } from "@liaoran/shared/hooks/use-email-otp-login";
import type { RegistrationAgreementGate } from "@liaoran/shared/hooks/use-registration-agreement";
import { router } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Logo from "../../../../logo.svg";
import { RegistrationAgreementField } from "../components/registration-agreement";
import { useAndroidBack } from "../hooks/use-android-back";
import { useI18n } from "../lib/i18n";
import { singleLineInputStyle } from "../styles/text-metrics";
import { useTheme } from "../styles/themes/theme-provider";
import { POST_LOGIN_ROUTE } from "./route-guard";
import { sendLoginOtp, verifyLoginOtp } from "./email-auth";

const INPUT_METRICS = singleLineInputStyle({ height: 52, fontSize: 16 });
const steps = {
  email: {
    title: "login.continueWithEmail",
    placeholder: "login.email.placeholder",
    keyboardType: "email-address",
    autoComplete: "email",
    submit: "login.continue",
  },
  verify: {
    title: "login.verify.title",
    placeholder: "login.verify.placeholder",
    keyboardType: "number-pad",
    autoComplete: "one-time-code",
    submit: "login.verify.submit",
  },
} as const;

export function EmailAuthForm({
  devVerificationCode,
  agreement,
  onClose,
}: {
  devVerificationCode?: string;
  agreement: RegistrationAgreementGate;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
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
    client: {
      sendOtp: sendLoginOtp,
      verifyOtp: (email, code) =>
        verifyLoginOtp(email, code, agreement.agreement?.version),
    },
    devVerificationCode,
    onSignedIn: () => router.replace(POST_LOGIN_ROUTE),
  });
  const fields = steps[step];
  const verifying = step === "verify";
  const input = verifying ? code : email;
  const disabled = busy || !input.trim();
  useAndroidBack(
    verifying ? backToEmail : onClose,
    !busy && !agreement.promptOpen,
  );

  function submit() {
    if (disabled) return;
    Keyboard.dismiss();
    agreement.run(verifying ? submitVerify : submitEmail);
  }

  return (
    <KeyboardAwareScrollView
      bottomOffset={88}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ alignItems: "center", padding: 24 }}
    >
      <View className="w-full max-w-sm gap-4">
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          disabled={busy}
          className="min-h-12 flex-row items-center gap-2 self-start active:opacity-50"
        >
          <ArrowLeft size={20} color={colors.foreground} />
          <Text className="text-foreground text-base">
            {t("login.otherMethods")}
          </Text>
        </Pressable>
        <Logo width={44} height={44} className="mt-4" accessible={false} />
        <Text
          accessibilityRole="header"
          className="text-foreground text-2xl font-bold"
        >
          {t(fields.title)}
        </Text>
        {verifying && (
          <Text className="text-muted-foreground text-base">
            {t("login.verify.sentTo").replace("{email}", email)}
          </Text>
        )}
        <TextInput
          key={step}
          accessibilityLabel={t(fields.placeholder)}
          value={input}
          onChangeText={verifying ? setCode : setEmail}
          placeholder={t(fields.placeholder)}
          placeholderTextColor={colors.mutedForeground}
          keyboardType={fields.keyboardType}
          autoComplete={fields.autoComplete}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="go"
          onSubmitEditing={submit}
          editable={!busy}
          className="bg-card border border-border rounded-2xl px-4 text-foreground"
          style={INPUT_METRICS}
        />
        {verifying && devVerificationCode && (
          <Text className="text-muted-foreground text-xs">
            {t("login.verify.devHint").replace("{code}", devVerificationCode)}
          </Text>
        )}
        {errorKey ? (
          <Text accessibilityRole="alert" className="text-destructive text-sm">
            {t(errorKey)}
          </Text>
        ) : noticeKey ? (
          <Text
            accessibilityLiveRegion="polite"
            className="text-muted-foreground text-sm"
          >
            {t(noticeKey)}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={submit}
          className="min-h-[52px] items-center justify-center rounded-full bg-[#0959bf] px-4 py-3 active:opacity-80 disabled:opacity-50"
        >
          {busy ? (
            <ActivityIndicator size="small" color="white" />
          ) : (
            <Text className="text-base font-semibold text-white">
              {t(fields.submit)}
            </Text>
          )}
        </Pressable>
        {verifying ? (
          <View className="flex-row flex-wrap justify-between gap-x-3">
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={resendCode}
              className="min-h-12 justify-center"
            >
              <Text className="text-foreground text-sm">
                {t("login.verify.resend")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={backToEmail}
              className="min-h-12 justify-center"
            >
              <Text className="text-foreground text-sm">
                {t("login.verify.back")}
              </Text>
            </Pressable>
          </View>
        ) : (
          <RegistrationAgreementField gate={agreement} />
        )}
      </View>
    </KeyboardAwareScrollView>
  );
}
