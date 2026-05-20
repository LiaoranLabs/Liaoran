import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../src/api/client";
import { signInDev } from "../../src/auth/dev-signin";
import { startOAuthFlow } from "../../src/auth/oauth";
import { useThemeColors } from "../../src/styles/themes/use-theme-colors";

interface AuthModes {
  emailAndPassword: boolean;
  socialProviders: string[];
}

export default function Login() {

  const c = useThemeColors();
  const modes = useQuery({
    queryKey: ["auth-modes"],
    queryFn: () => api.get<AuthModes>("/auth-modes"),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleDevSignIn() {
    if (!name.trim()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await signInDev(name);
      router.replace("/(tabs)/today");
    } catch (e) {
      setSubmitError((e as Error).message);
      setSubmitting(false);
    }
  }

  async function handleOAuth(provider: string) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await startOAuthFlow(provider);
      if (result) router.replace("/(tabs)/today");
      else setSubmitting(false);
    } catch (e) {
      setSubmitError((e as Error).message);
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView
      className="flex-1 items-center justify-center bg-background px-6 gap-4"
      edges={["top", "bottom"]}
    >
      <Text className="text-foreground text-2xl font-semibold">Liaoran</Text>
      <Text className="text-muted-foreground text-sm text-center">
        Capture and glance. Sign in to your workbench.
      </Text>

      {modes.isLoading && <ActivityIndicator color={c.primary} />}
      {modes.error && (
        <Text className="text-destructive text-sm">
          {(modes.error as Error).message}
        </Text>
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
            placeholderTextColor={c.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!submitting}
            className="bg-card border border-border rounded-md px-3 py-3 text-foreground"
          />
          <Pressable
            onPress={() => void handleDevSignIn()}
            disabled={!name.trim() || submitting}
            className="bg-primary rounded-md px-4 py-3 items-center"
          >
            <Text className="text-primary-foreground text-base font-medium">
              {submitting ? "signing in…" : "Continue (dev)"}
            </Text>
          </Pressable>
          <Text className="text-muted-foreground text-xs text-center">
            dev mode — local accounts under {`<name>`}@local.liaoran.com
          </Text>
        </View>
      )}

      {!modes.data?.emailAndPassword &&
        modes.data?.socialProviders.map((provider) => (
          <Pressable
            key={provider}
            onPress={() => void handleOAuth(provider)}
            disabled={submitting}
            className="bg-primary rounded-md px-4 py-3 mt-2 w-full items-center"
          >
            <Text className="text-primary-foreground text-base font-medium">
              Continue with {provider}
            </Text>
          </Pressable>
        ))}
    </SafeAreaView>
  );
}
