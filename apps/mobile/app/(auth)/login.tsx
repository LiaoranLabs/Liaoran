/* oxlint-disable react-doctor/rn-prefer-expo-image -- expo-image is not a project dependency; login renders a local app icon only. */
import { useQuery } from "@tanstack/react-query";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import {
  isNativeAppleSignInAvailable,
  startNativeAppleSignIn,
} from "../../src/auth/apple-native";
import { signInDev } from "../../src/auth/dev-signin";
import {
  isNativeGoogleSignInCancel,
  isNativeGoogleSignInUnavailable,
  shouldAttemptNativeGoogleSignIn,
  startNativeGoogleSignIn,
} from "../../src/auth/google-native";
import { startOAuthFlow } from "../../src/auth/oauth";
import { POST_LOGIN_ROUTE } from "../../src/auth/route-guard";
import { getWebLoginRedirectUrl } from "../../src/auth/web-login";
import {
  getLoginSocialProviders,
  shouldUseNativeAppleSignIn,
} from "../../src/auth/social-providers";
import { getSocialProviderButtonStyles } from "../../src/auth/social-provider-button-styles";
import { SocialProviderLogo } from "../../src/auth/social-provider-logo";
import { useI18n } from "../../src/lib/i18n";
import Logo from "../../../../logo.svg";

type SocialProviderButtonStyles = ReturnType<
  typeof getSocialProviderButtonStyles
>;

interface AuthModes {
  emailAndPassword: boolean;
  googleClientId?: string;
  socialProviders: string[];
}

const AUTH_MODES_AUTO_RETRY_COOLDOWN_MS = 15_000;
const LOGIN_LOGO_SIZE = 64;
const SOCIAL_LOGIN_BUTTON_FRAME_STYLE = {
  width: "100%",
} as const;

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

  const [name, setName] = useState("");
  const [activeAuth, setActiveAuth] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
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

  async function handleDevSignIn() {
    if (!name.trim()) return;
    setActiveAuth("dev");
    setSubmitError(null);
    try {
      await signInDev(name);
      router.replace(POST_LOGIN_ROUTE);
    } catch (e) {
      setSubmitError((e as Error).message);
      setActiveAuth(null);
    }
  }

  async function handleOAuth(provider: string) {
    setActiveAuth(provider);
    setSubmitError(null);
    try {
      const result = await startOAuthFlow(provider);
      if (result) router.replace(POST_LOGIN_ROUTE);
      else {
        setActiveAuth(null);
      }
    } catch (e) {
      setSubmitError((e as Error).message);
      setActiveAuth(null);
    }
  }

  async function handleNativeAppleSignIn() {
    setActiveAuth("apple");
    setSubmitError(null);
    try {
      await startNativeAppleSignIn();
      router.replace(POST_LOGIN_ROUTE);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "ERR_REQUEST_CANCELED") {
        setSubmitError((e as Error).message);
      }
      setActiveAuth(null);
    }
  }

  async function handleNativeGoogleSignIn(webClientId: string | undefined) {
    setActiveAuth("google");
    setSubmitError(null);
    try {
      await startNativeGoogleSignIn({ webClientId });
      router.replace(POST_LOGIN_ROUTE);
    } catch (e) {
      if (isNativeGoogleSignInUnavailable(e)) {
        // No Play Services on this device — silently continue with the
        // browser launcher, which goes straight to Google's consent page.
        await handleOAuth("google");
        return;
      }
      if (!isNativeGoogleSignInCancel(e)) {
        setSubmitError((e as Error).message);
      }
      setActiveAuth(null);
    }
  }

  async function handleGoogleSignIn() {
    if (shouldAttemptNativeGoogleSignIn()) {
      await handleNativeGoogleSignIn(authModes?.googleClientId);
      return;
    }
    await handleOAuth("google");
  }

  const socialProviders =
    Platform.OS === "web"
      ? []
      : getLoginSocialProviders({
          emailAndPassword: authModes?.emailAndPassword,
          nativeAppleAvailable,
          socialProviders: authModes?.socialProviders ?? [],
        });

  if (webLoginRedirect) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      className="flex-1 items-center justify-center bg-background px-6"
      edges={["top", "bottom"]}
    >
      <View className="w-full max-w-sm items-center gap-2">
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
          <View className="w-full items-center gap-2">
            <Text className="text-destructive text-sm text-center">
              {(authModesError as Error).message}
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
        {submitError && (
          <Text className="text-destructive text-sm">{submitError}</Text>
        )}

        {authModes?.emailAndPassword && (
          <View className="w-full gap-3">
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="display name (e.g. zweb)"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!submitting}
              className="bg-card border border-border rounded-md p-3 text-foreground"
            />
            <Pressable
              onPress={() => void handleDevSignIn()}
              disabled={!name.trim() || submitting}
              className="bg-primary rounded-md px-4 py-3 items-center"
            >
              <View className="flex-row items-center gap-2">
                {activeAuth === "dev" ? (
                  <ActivityIndicator size="small" color="white" />
                ) : null}
                <Text className="text-primary-foreground text-base font-medium">
                  {activeAuth === "dev" ? "signing in…" : "Continue (dev)"}
                </Text>
              </View>
            </Pressable>
            <Text className="text-muted-foreground text-xs text-center">
              dev mode: local accounts under {`<name>`}@local.liaoran.com
            </Text>
          </View>
        )}

        {!submitting &&
          socialProviders.map((provider) => {
            if (
              !authModes?.emailAndPassword &&
              shouldUseNativeAppleSignIn(provider, { nativeAppleAvailable })
            ) {
              return (
                <AppleAuthentication.AppleAuthenticationButton
                  key={provider}
                  buttonType={
                    AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
                  }
                  buttonStyle={
                    AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                  }
                  cornerRadius={6}
                  onPress={() => {
                    void handleNativeAppleSignIn();
                  }}
                  style={{
                    width: "100%",
                    height: 44,
                    marginTop: 8,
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
                onPress={() => {
                  if (provider === "google") {
                    void handleGoogleSignIn();
                    return;
                  }
                  void handleOAuth(provider);
                }}
              />
            );
          })}
      </View>
    </SafeAreaView>
  );
}
