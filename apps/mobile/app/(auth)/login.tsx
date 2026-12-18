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
import { Mail } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import { ApiRequestsPausedError } from "../../src/api/request-gate";
import { AuthErrorAlert } from "../../src/auth/auth-error-alert";
import { AuthProgress } from "../../src/auth/auth-progress";
import {
  isNativeAppleSignInAvailable,
  startNativeAppleSignIn,
} from "../../src/auth/apple-native";
import { EmailAuthForm } from "../../src/auth/email-auth-form";
import { Welcome } from "../../src/auth/welcome";
import { startWebLoginFlow } from "../../src/auth/oauth";
import { POST_LOGIN_ROUTE } from "../../src/auth/route-guard";
import { getWebLoginRedirectUrl } from "../../src/auth/web-login";
import {
  getLoginSocialProviders,
  shouldUseNativeAppleSignIn,
} from "../../src/auth/social-providers";
import { getSocialProviderButtonStyles } from "../../src/auth/social-provider-button-styles";
import { SocialProviderLogo } from "../../src/auth/social-provider-logo";
import { useLaunchColors } from "../../src/components/launch-screen";
import { trackPage } from "../../src/lib/analytics";
import { useI18n } from "../../src/lib/i18n";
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
    <Animated.View style={animatedStyle}>
      <Pressable
        accessibilityRole="button"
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
  const { backgroundColor, dark } = useLaunchColors();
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
  const [usingEmail, setUsingEmail] = useState(false);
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
    !authModes;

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
    else trackPage("/login");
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

  const socialProviders = getLoginSocialProviders({
    emailAuth: authModes?.emailAuth,
    nativeAppleAvailable,
    socialProviders: authModes?.socialProviders ?? [],
  });

  if (webLoginRedirect || submitting) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <AuthProgress waitingForCallback={submitting} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor }}>
      {usingEmail && authModes?.emailAuth ? (
        <EmailAuthForm
          devVerificationCode={authModes.devVerificationCode}
          agreement={agreement}
          onClose={() => setUsingEmail(false)}
        />
      ) : (
        <Welcome>
          {authModesIsLoading && <ActivityIndicator />}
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
                className="min-h-12 flex-row items-center gap-2 rounded-full border border-border bg-card px-6"
              >
                {authModesIsRefetching && <ActivityIndicator size="small" />}
                <Text className="text-foreground text-base font-medium">
                  {t("login.retry")}
                </Text>
              </Pressable>
            </View>
          )}
          {submitFailure && (
            <AuthErrorAlert
              failure={submitFailure.reason}
              provider={submitFailure.provider}
              onRetryApple={handleRetryAppleSignIn}
            />
          )}
          {authModes?.emailAuth && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setSubmitFailure(null);
                setUsingEmail(true);
              }}
              className="min-h-[52px] flex-row items-center justify-center gap-2.5 rounded-full bg-[#0959bf] px-4 py-3 active:opacity-80"
            >
              <Mail size={20} color="white" strokeWidth={2} />
              <Text className="shrink text-center text-base font-semibold text-white">
                {t("login.continueWithEmail")}
              </Text>
            </Pressable>
          )}
          {authModes &&
            socialProviders.map((provider) => {
              if (
                shouldUseNativeAppleSignIn(provider, { nativeAppleAvailable })
              ) {
                return (
                  <AppleAuthentication.AppleAuthenticationButton
                    key={provider}
                    buttonType={
                      AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
                    }
                    buttonStyle={
                      dark
                        ? AppleAuthentication.AppleAuthenticationButtonStyle
                            .WHITE
                        : AppleAuthentication.AppleAuthenticationButtonStyle
                            .BLACK
                    }
                    cornerRadius={26}
                    onPress={handleNativeAppleSignIn}
                    style={{ width: "100%", height: 52 }}
                  />
                );
              }
              const buttonStyles = getSocialProviderButtonStyles(provider);
              return (
                <SocialLoginButton
                  key={provider}
                  provider={provider}
                  buttonStyles={buttonStyles}
                  label={
                    buttonStyles.labelKey
                      ? t(buttonStyles.labelKey)
                      : `Continue with ${provider}`
                  }
                  onPress={() => handleWebOAuthSignIn(provider)}
                />
              );
            })}
          <RegistrationAgreementField gate={agreement} />
        </Welcome>
      )}
      <RegistrationAgreementPrompt gate={agreement} />
    </SafeAreaView>
  );
}
