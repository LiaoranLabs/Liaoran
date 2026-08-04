/* oxlint-disable react-doctor/rn-prefer-expo-image -- expo-image is not a project dependency; login renders a local app icon only. */
import { useQuery } from "@tanstack/react-query";
import {
  normalizeAuthFailure,
  readAuthErrorCode,
  type AuthFailureReason,
} from "@liaoran/shared";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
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

type SocialProviderButtonStyles = ReturnType<
  typeof getSocialProviderButtonStyles
>;

interface AuthModes {
  emailAuth: boolean;
  socialProviders: string[];
  devVerificationCode?: string;
}

type SubmitFailure = {
  reason: AuthFailureReason;
  provider: string | null;
};

const AUTH_MODES_AUTO_RETRY_COOLDOWN_MS = 15_000;
const LOGIN_LOGO_SIZE = 64;
// Hide/show timing for the social buttons when the email input focuses.
// Pure opacity + translateY transforms — no layout reflow involved.
const SOCIAL_TOGGLE_MS = 220;
// The form column's gap-3 (12px) between the social block and the form.
const LOGIN_COLUMN_GAP = 12;
const SOCIAL_LOGIN_BUTTON_FRAME_STYLE = {
  width: "100%",
} as const;

// The header (logo + title) is pinned at a fixed offset from the top,
// OUTSIDE the keyboard-aware scroll view, so the keyboard can never move
// it: the window only ever shrinks from the bottom. Only the form area
// below lives in the scroll view and adjusts to the keyboard.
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
    staleTime: 5 * 60 * 1000,
    enabled: !webLoginRedirect,
  });

  const [activeAuth, setActiveAuth] = useState<string | null>(null);
  const [emailAuthStep, setEmailAuthStep] = useState<EmailAuthStep>("email");
  const [emailInputFocused, setEmailInputFocused] = useState(false);
  // Height of the social block (buttons + divider), measured via
  // onLayout. The email form slides up by this distance to take the
  // buttons' place while they fade out — the block itself stays mounted
  // at opacity 0, so the column's height (and the logo above) never
  // changes.
  const [socialBlockHeight, setSocialBlockHeight] = useState(0);
  // 1 = social buttons visible, 0 = hidden (email form in their place).
  const socialVisibility = useSharedValue(1);
  const [submitFailure, setSubmitFailure] = useState<SubmitFailure | null>(
    null,
  );
  const [nativeAppleAvailable, setNativeAppleAvailable] = useState(false);
  const lastAuthModesAutoRetryAtRef = useRef(0);
  const submitting = activeAuth !== null;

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
      if (
        !(state === "active" && authModesIsError && !authModesIsRefetching)
      ) {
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

  async function handleWebOAuthSignIn(provider: string) {
    setActiveAuth(provider);
    setSubmitFailure(null);
    try {
      const result = await startWebLoginFlow(provider);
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

  async function handleNativeAppleSignIn() {
    setActiveAuth("apple");
    setSubmitFailure(null);
    try {
      await startNativeAppleSignIn();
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
      void handleNativeAppleSignIn();
      return;
    }
    void handleWebOAuthSignIn("apple");
  }

  function handleEmailStepChange(step: EmailAuthStep) {
    setEmailAuthStep(step);
    // The email input can unmount (step switch) without firing onBlur;
    // reset so the social buttons are not stuck hidden afterwards.
    setEmailInputFocused(false);
  }

  // Mirrors the web login: social providers render on every platform,
  // including the RN-web dev preview (production mobile web redirects to
  // the apex login before this screen is visible).
  const socialProviders = getLoginSocialProviders({
    emailAuth: authModes?.emailAuth,
    nativeAppleAvailable,
    socialProviders: authModes?.socialProviders ?? [],
  });

  // Social buttons collapse while the user is typing their email so the
  // form stays close to the keyboard, and while the verify step or a
  // submit is in flight.
  const showSocial =
    !submitting && emailAuthStep === "email" && !emailInputFocused;

  useEffect(() => {
    socialVisibility.value = withTiming(showSocial ? 1 : 0, {
      duration: SOCIAL_TOGGLE_MS,
    });
  }, [showSocial, socialVisibility]);

  const socialBlockStyle = useAnimatedStyle(() => ({
    opacity: socialVisibility.value,
  }));

  const emailFormStyle = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateY:
            -(socialBlockHeight + LOGIN_COLUMN_GAP) *
            (1 - socialVisibility.value),
        },
      ],
    }),
    [socialBlockHeight],
  );

  if (webLoginRedirect) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View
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
      </View>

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
              accessibilityLabel="signing in"
              className="flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-2"
            >
              <ActivityIndicator size="small" />
              <Text className="text-muted-foreground text-sm">signing in…</Text>
            </View>
          )}
          {authModesError && (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="w-full items-center gap-2"
            >
              <Text className="text-destructive text-sm text-center">
                {t("login.error.oauthFailed.body")}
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

          {socialProviders.length > 0 ? (
            <Animated.View
              style={socialBlockStyle}
              pointerEvents={showSocial ? "auto" : "none"}
              className="w-full gap-3"
              onLayout={(e) =>
                setSocialBlockHeight(e.nativeEvent.layout.height)
              }
            >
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
                      onPress={() => {
                        void handleNativeAppleSignIn();
                      }}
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
                    onPress={() => void handleWebOAuthSignIn(provider)}
                  />
                );
              })}

              {authModes?.emailAuth ? (
                <View className="flex-row items-center gap-3 py-1">
                  <View className="bg-border h-px flex-1" />
                  <Text className="text-muted-foreground text-xs">
                    {t("login.or")}
                  </Text>
                  <View className="bg-border h-px flex-1" />
                </View>
              ) : null}
            </Animated.View>
          ) : null}

          {authModes?.emailAuth && (
            <Animated.View style={emailFormStyle} className="w-full">
              <EmailAuthForm
                devVerificationCode={authModes.devVerificationCode}
                onStepChange={handleEmailStepChange}
                onEmailInputFocusChange={setEmailInputFocused}
              />
            </Animated.View>
          )}
        </View>
      </KeyboardAwareScrollView>
      <View pointerEvents="none" className="absolute bottom-6 right-6">
        <Text className="text-muted-foreground text-xs opacity-60">
          {APP_VERSION}
        </Text>
      </View>
    </SafeAreaView>
  );
}
