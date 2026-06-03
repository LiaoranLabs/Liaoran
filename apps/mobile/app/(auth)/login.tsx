import { useQuery } from "@tanstack/react-query";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import {
  isNativeAppleSignInAvailable,
  startNativeAppleSignIn,
} from "../../src/auth/apple-native";
import { signInDev } from "../../src/auth/dev-signin";
import { startOAuthFlow } from "../../src/auth/oauth";
import {
  getVisibleSocialProviders,
  shouldUseNativeAppleSignIn,
} from "../../src/auth/social-providers";

interface AuthModes {
  emailAndPassword: boolean;
  socialProviders: string[];
}

const AUTH_MODES_AUTO_RETRY_COOLDOWN_MS = 15_000;

const SOCIAL_PROVIDER_LABELS: Record<string, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

function socialProviderLabel(provider: string): string {
  return SOCIAL_PROVIDER_LABELS[provider] ?? provider;
}

export default function Login() {
  const modes = useQuery({
    queryKey: ["auth-modes"],
    queryFn: () => api.get<AuthModes>("/auth-modes"),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const [name, setName] = useState("");
  const [activeAuth, setActiveAuth] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nativeAppleAvailable, setNativeAppleAvailable] = useState(false);
  const lastAuthModesAutoRetryAtRef = useRef(0);
  const submitting = activeAuth !== null;

  useEffect(() => {
    let active = true;
    void isNativeAppleSignInAvailable().then((available) => {
      if (active) setNativeAppleAvailable(available);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (!(state === "active" && modes.isError && !modes.isRefetching)) {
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
      void modes.refetch();
    });
    return () => {
      subscription.remove();
    };
  }, [modes.isError, modes.isRefetching, modes.refetch]);

  async function handleDevSignIn() {
    if (!name.trim()) return;
    setActiveAuth("dev");
    setSubmitError(null);
    try {
      await signInDev(name);
      router.replace("/(tabs)/today");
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
      if (result) router.replace("/(tabs)/today");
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
      router.replace("/(tabs)/today");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "ERR_REQUEST_CANCELED") {
        setSubmitError((e as Error).message);
      }
      setActiveAuth(null);
    }
  }

  const socialProviders = getVisibleSocialProviders(
    modes.data?.socialProviders ?? [],
    { nativeAppleAvailable },
  );

  return (
    <SafeAreaView
      className="flex-1 items-center justify-center bg-background px-6 gap-4"
      edges={["top", "bottom"]}
    >
      <Text className="text-foreground text-2xl font-semibold">Liaoran</Text>

      {modes.isLoading && <ActivityIndicator />}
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
      {modes.error && (
        <View className="w-full items-center gap-2">
          <Text className="text-destructive text-sm text-center">
            {(modes.error as Error).message}
          </Text>
          <Pressable
            onPress={() => void modes.refetch()}
            disabled={modes.isRefetching}
            accessibilityRole="button"
            className="flex-row items-center gap-2 rounded-md border border-border bg-card px-3 py-2"
          >
            {modes.isRefetching ? <ActivityIndicator size="small" /> : null}
            <Text className="text-foreground text-sm font-medium">
              try again
            </Text>
          </Pressable>
        </View>
      )}
      {submitError && (
        <Text className="text-destructive text-sm">{submitError}</Text>
      )}

      {modes.data?.emailAndPassword && (
        <View className="w-full gap-3 mt-2">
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

      {!modes.data?.emailAndPassword &&
        socialProviders.map((provider) =>
          shouldUseNativeAppleSignIn(provider, { nativeAppleAvailable }) ? (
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
                if (!submitting) void handleNativeAppleSignIn();
              }}
              style={{
                width: "100%",
                height: 44,
                marginTop: 8,
                opacity: submitting ? 0.5 : 1,
              }}
            />
          ) : (
            <Pressable
              key={provider}
              onPress={() => void handleOAuth(provider)}
              disabled={submitting}
              className="bg-primary rounded-md px-4 py-3 mt-2 w-full items-center"
            >
              <View className="flex-row items-center gap-2">
                {activeAuth === provider ? (
                  <ActivityIndicator size="small" color="white" />
                ) : null}
                <Text className="text-primary-foreground text-base font-medium">
                  {activeAuth === provider
                    ? "signing in…"
                    : `Continue with ${socialProviderLabel(provider)}`}
                </Text>
              </View>
            </Pressable>
          ),
        )}
    </SafeAreaView>
  );
}
