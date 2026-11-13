import { useQuery } from "@tanstack/react-query";
import {
  AUTH_MODES_STALE_TIME_MS,
  normalizeAuthFailure,
  readAuthErrorCode,
  type AuthFailureReason,
  type AuthModes,
} from "@liaoran/shared";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import { ApiRequestsPausedError } from "../../src/api/request-gate";
import { AuthErrorAlert } from "../../src/auth/auth-error-alert";
import {
  isNativeAppleSignInAvailable,
  startNativeAppleSignIn,
} from "../../src/auth/apple-native";
import {
  EmailAuthForm,
  type EmailAuthStep,
} from "../../src/auth/email-auth-form";
import { startWebLoginFlow } from "../../src/auth/oauth";
import { POST_LOGIN_ROUTE } from "../../src/auth/route-guard";
import { getWebLoginRedirectUrl } from "../../src/auth/web-login";
import {
  getLoginSocialProviders,
  shouldUseNativeAppleSignIn,
} from "../../src/auth/social-providers";
import { getSocialProviderButtonStyles } from "../../src/auth/social-provider-button-styles";
import { SocialProviderLogo } from "../../src/auth/social-provider-logo";
import { APP_VERSION } from "../../src/lib/app-version";
import { useI18n } from "../../src/lib/i18n";
import Logo from "../../../../logo.svg";
import {
  RegistrationAgreementField,
  RegistrationAgreementPrompt,
} from "../../src/components/registration-agreement";
import { useRegistrationAgreement } from "@liaoran/shared/hooks/use-registration-agreement";
import { agreementStorage } from "../../src/lib/agreement-preference";

type SocialProviderButtonStyles = ReturnType<
  typeof getSocialProviderButtonStyles
>;

type SubmitFailure = {
  reason: AuthFailureReason;
  provider: string | null;
};

const AUTH_MODES_AUTO_RETRY_COOLDOWN_MS = 15_000;
const LOGIN_LOGO_SIZE = 64;

const SOCIAL_TOGGLE_MS = 220;
const SOCIAL_LOGIN_BUTTON_FRAME_STYLE = {
  width: "100%",
} as const;

const loginStyles = StyleSheet.create({
  header: { paddingTop: 96 },
  fill: { flex: 1, width: "100%" },
  content: {
    flexGrow: 1,
    alignItems: "center",
    paddingHorizontal: 24,
    paddingBottom: 40,
  },
});

interface SocialLoginButtonProps {
  buttonStyles: SocialProviderButtonStyles;
  label: string;
  onPress: () => void;
  provider: string;
}

function SocialLoginButton({
  buttonStyles,
  label,
  onPress,
  provider,
}: SocialLoginButtonProps) {
  const pressProgress = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - pressProgress.value * 0.28,
    transform: [
      { translateY: pressProgress.value * 2 },
      { scale: 1 - pressProgress.value * 0.045 },
    ],
  }));

  function animatePressed(pressed: boolean) {
    pressProgress.value = withTiming(pressed ? 1 : 0, {
      duration: pressed ? 80 : 140,
    });
  }

  return (
    <Animated.View style={[SOCIAL_LOGIN_BUTTON_FRAME_STYLE, animatedStyle]}>
      <Pressable
        onPress={onPress}
        onPressIn={() => animatePressed(true)}
        onPressOut={() => animatePressed(false)}
        className={buttonStyles.buttonClassName}
      >
        <View className={buttonStyles.contentClassName}>
          <View className={buttonStyles.logoClassName}>
            <SocialProviderLogo
              provider={provider}
              size={buttonStyles.logoSize}
            />
          </View>
          <Text className={buttonStyles.textClassName}>{label}</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

export default function Login() {
  const { t } = useI18n();
  const webLoginRedirect =
    Platform.OS === "web" && typeof window !== "undefined"
      ? getWebLoginRedirectUrl(window.location?.origin)
      : null;
  const {
    data: authModes,
    error: authModesError,
    isError: authModesIsError,
    isLoading: authModesIsLoading,
    isRefetching: authModesIsRefetching,
    refetch: refetchAuthModes,
  } = useQuery({
    queryKey: ["auth-modes"],
    queryFn: () => api.get<AuthModes>("/auth-modes"),
    retry: false,
    staleTime: AUTH_MODES_STALE_TIME_MS,
    enabled: !webLoginRedirect,
  });

  const [activeAuth, setActiveAuth] = useState<string | null>(null);
  const agreement = useRegistrationAgreement(
    authModes?.agreement,
    agreementStorage,
  );
  const [emailAuthStep, setEmailAuthStep] = useState<EmailAuthStep>("email");

  const socialVisibility = useSharedValue(1);
  const [submitFailure, setSubmitFailure] = useState<SubmitFailure | null>(
    null,
  );
  const [nativeAppleAvailable, setNativeAppleAvailable] = useState(false);
  const lastAuthModesAutoRetryAtRef = useRef(0);
  const submitting = activeAuth !== null;
  const showAuthModesError =
    authModesIsError &&
    !(authModesError instanceof ApiRequestsPausedError) &&
    authModesError?.name !== "AbortError" &&
    !authModes &&
    !submitting;

  useEffect(() => {
    let active = true;
    void isNativeAppleSignInAvailable().then((appleAvailable) => {
      if (!active) return;
      setNativeAppleAvailable(appleAvailable);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (!(state === "active" && authModesIsError && !authModesIsRefetching)) {
        return;
      }
      const now = Date.now();
      if (
        now - lastAuthModesAutoRetryAtRef.current <
        AUTH_MODES_AUTO_RETRY_COOLDOWN_MS
      ) {
        return;
      }
      lastAuthModesAutoRetryAtRef.current = now;
      void refetchAuthModes();
    });
    return () => {
      subscription.remove();
    };
  }, [authModesIsError, authModesIsRefetching, refetchAuthModes]);

  useEffect(() => {
    if (webLoginRedirect) window.location.replace(webLoginRedirect);
  }, [webLoginRedirect]);

  function handleWebOAuthSignIn(provider: string) {
    agreement.run(() => startWebOAuthSignIn(provider));
  }

  function handleNativeAppleSignIn() {
    agreement.run(startNativeApple);
  }

  async function startWebOAuthSignIn(provider: string) {
    Keyboard.dismiss();
    setActiveAuth(provider);
    setSubmitFailure(null);
    try {
      const result = await startWebLoginFlow(
        provider,
        authModes?.agreement?.version,
      );
      if (result?.kind === "success") {
        router.replace(POST_LOGIN_ROUTE);
        return;
      }
      if (result?.kind === "error") {
        const reason = normalizeAuthFailure(
          result.code,
          result.provider ?? provider,
        );
        if (reason) {
          setSubmitFailure({
            reason,
            provider: result.provider ?? provider,
          });
        }
      }
      setActiveAuth(null);
    } catch (e) {
      const reason = normalizeAuthFailure(
        readAuthErrorCode(e) ?? "oauth_failed",
        provider,
      );
      if (reason) setSubmitFailure({ reason, provider });
      setActiveAuth(null);
    }
  }

  async function startNativeApple() {
    Keyboard.dismiss();
    setActiveAuth("apple");
    setSubmitFailure(null);
    try {
      await startNativeAppleSignIn(authModes?.agreement?.version);
      router.replace(POST_LOGIN_ROUTE);
    } catch (e) {
      const reason = normalizeAuthFailure(
        readAuthErrorCode(e) ?? "oauth_failed",
        "apple",
      );
      if (reason) setSubmitFailure({ reason, provider: "apple" });
      setActiveAuth(null);
    }
  }

  function handleRetryAppleSignIn() {
    if (shouldUseNativeAppleSignIn("apple", { nativeAppleAvailable })) {
      handleNativeAppleSignIn();
      return;
    }
    handleWebOAuthSignIn("apple");
  }

  function handleEmailStepChange(step: EmailAuthStep) {
    setEmailAuthStep(step);
  }

  const socialProviders = getLoginSocialProviders({
    emailAuth: authModes?.emailAuth,
    nativeAppleAvailable,
    socialProviders: authModes?.socialProviders ?? [],
  });

  const showSocial = !submitting && emailAuthStep === "email";

  useEffect(() => {
    socialVisibility.value = withTiming(showSocial ? 1 : 0, {
      duration: SOCIAL_TOGGLE_MS,
    });
  }, [showSocial, socialVisibility]);

  const socialBlockStyle = useAnimatedStyle(() => ({
    opacity: socialVisibility.value,
  }));

  if (webLoginRedirect) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <Pressable
        accessible={false}
        onPress={Keyboard.dismiss}
        className="w-full items-center gap-2 px-6"
        style={loginStyles.header}
      >
        <Logo
          accessibilityLabel={t("login.logoAlt")}
          className="mb-2"
          height={LOGIN_LOGO_SIZE}
          width={LOGIN_LOGO_SIZE}
        />
        <Text className="text-foreground text-3xl font-semibold">
          {t("brand.displayName")}
        </Text>
        <Text className="text-muted-foreground text-center text-sm font-medium">
          {t("login.title")}
        </Text>
      </Pressable>

      <KeyboardAwareScrollView
        bottomOffset={24}
        style={loginStyles.fill}
        contentContainerStyle={loginStyles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View className="mt-8 w-full max-w-sm gap-3">
          {authModesIsLoading && <ActivityIndicator />}
          {submitting && (
            <View
              testID="login-submit-loading"
              accessibilityRole="progressbar"
              accessibilityLabel={t("login.signingIn")}
              className="flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-2"
            >
              <ActivityIndicator size="small" />
              <Text className="text-muted-foreground text-sm">
                {t("login.signingIn")}
              </Text>
            </View>
          )}
          {showAuthModesError && (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="w-full items-center gap-2"
            >
              <Text className="text-destructive text-sm text-center">
                {t("login.error.authModesUnavailable")}
              </Text>
              <Pressable
                onPress={() => void refetchAuthModes()}
                disabled={authModesIsRefetching}
                accessibilityRole="button"
                className="flex-row items-center gap-2 rounded-md border border-border bg-card px-3 py-2"
              >
                {authModesIsRefetching ? (
                  <ActivityIndicator size="small" />
                ) : null}
                <Text className="text-foreground text-sm font-medium">
                  try again
                </Text>
              </Pressable>
            </View>
          )}
          {submitFailure ? (
            <AuthErrorAlert
              failure={submitFailure.reason}
              provider={submitFailure.provider}
              retrying={activeAuth === "apple"}
              onRetryApple={handleRetryAppleSignIn}
            />
          ) : null}

          {authModes?.emailAuth && (
            <View className={submitting ? "hidden" : "w-full"}>
              <EmailAuthForm
                devVerificationCode={authModes.devVerificationCode}
                agreement={agreement}
                onStepChange={handleEmailStepChange}
              />
            </View>
          )}

          {socialProviders.length > 0 ? (
            <Animated.View
              style={socialBlockStyle}
              pointerEvents={showSocial ? "auto" : "none"}
              className="w-full gap-3"
            >
              {authModes?.emailAuth ? (
                <View className="flex-row items-center gap-3 py-1">
                  <View className="bg-border h-px flex-1" />
                  <Text className="text-muted-foreground text-xs">
                    {t("login.or")}
                  </Text>
                  <View className="bg-border h-px flex-1" />
                </View>
              ) : null}
              {socialProviders.map((provider) => {
                if (
                  shouldUseNativeAppleSignIn(provider, { nativeAppleAvailable })
                ) {
                  return (
                    <AppleAuthentication.AppleAuthenticationButton
                      key={provider}
                      buttonType={
                        AppleAuthentication.AppleAuthenticationButtonType
                          .CONTINUE
                      }
                      buttonStyle={
                        AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                      }
                      cornerRadius={12}
                      onPress={handleNativeAppleSignIn}
                      style={{
                        width: "100%",
                        height: 48,
                      }}
                    />
                  );
                }
                const buttonStyles = getSocialProviderButtonStyles(provider);
                const label = buttonStyles.labelKey
                  ? t(buttonStyles.labelKey)
                  : `Continue with ${provider}`;
                return (
                  <SocialLoginButton
                    key={provider}
                    provider={provider}
                    label={label}
                    buttonStyles={buttonStyles}
                    onPress={() => handleWebOAuthSignIn(provider)}
                  />
                );
              })}
            </Animated.View>
          ) : null}
          {authModes && !submitting && emailAuthStep === "email" ? (
            <RegistrationAgreementField gate={agreement} />
          ) : null}
        </View>
      </KeyboardAwareScrollView>
      <RegistrationAgreementPrompt gate={agreement} />
      <View pointerEvents="none" className="absolute bottom-6 right-6">
        <Text className="text-muted-foreground text-xs opacity-60">
          {APP_VERSION}
        </Text>
      </View>
    </SafeAreaView>
  );
}
