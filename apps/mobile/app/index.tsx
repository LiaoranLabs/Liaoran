import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { api } from "../src/api/client";
import { signInDev } from "../src/auth/dev-signin";
import { startOAuthFlow } from "../src/auth/oauth";
import { tokens } from "../src/auth/tokens";

interface Me {
  id: string;
  name: string;
  email: string;
}

interface AuthModes {
  emailAndPassword: boolean;
  socialProviders: string[];
}

export default function Index() {
  const qc = useQueryClient();
  const [bearer, setBearer] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    void tokens.getBearer().then(setBearer);
  }, []);

  const modes = useQuery({
    queryKey: ["auth-modes"],
    queryFn: () => api.get<AuthModes>("/api/auth-modes"),
    enabled: !bearer,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/users/me"),
    enabled: !!bearer,
    retry: false,
  });

  async function afterSignIn() {
    const t = await tokens.getBearer();
    setBearer(t);
    await qc.invalidateQueries({ queryKey: ["me"] });
  }

  async function handleSignOut() {
    try {
      await api.post("/api/auth/sign-out");
    } catch {
      /* ignore — clearing locally anyway */
    }
    await tokens.clear();
    setBearer(null);
    qc.removeQueries({ queryKey: ["me"] });
  }

  if (bearer === undefined) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color="#5e6ad2" />
      </View>
    );
  }

  if (!bearer) {
    return (
      <LoginScreen
        modes={modes.data ?? null}
        loading={modes.isLoading}
        error={modes.error as Error | null}
        onSignedIn={afterSignIn}
      />
    );
  }

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      {me.isLoading && <ActivityIndicator color="#5e6ad2" />}
      {me.error && (
        <Text className="text-destructive text-sm">
          {(me.error as Error).message}
        </Text>
      )}
      {me.data && (
        <Text className="text-foreground text-2xl font-semibold">
          Hello, {me.data.name}
        </Text>
      )}
      <Pressable
        onPress={() => void handleSignOut()}
        className="border border-border rounded-md px-4 py-2 mt-8"
      >
        <Text className="text-muted-foreground text-sm">Sign out</Text>
      </Pressable>
    </View>
  );
}

function LoginScreen({
  modes,
  loading,
  error,
  onSignedIn,
}: {
  modes: AuthModes | null;
  loading: boolean;
  error: Error | null;
  onSignedIn: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleDevSignIn() {
    if (!name.trim()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await signInDev(name);
      await onSignedIn();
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
      if (result) await onSignedIn();
      else setSubmitting(false);
    } catch (e) {
      setSubmitError((e as Error).message);
      setSubmitting(false);
    }
  }

  return (
    <View className="flex-1 items-center justify-center bg-background px-6 gap-4">
      <Text className="text-foreground text-2xl font-semibold">Liaoran</Text>
      <Text className="text-muted-foreground text-sm text-center">
        Capture and glance. Sign in to your workbench.
      </Text>

      {loading && <ActivityIndicator color="#5e6ad2" />}
      {error && (
        <Text className="text-destructive text-sm">
          {error.message}
        </Text>
      )}
      {submitError && (
        <Text className="text-destructive text-sm">{submitError}</Text>
      )}

      {modes?.emailAndPassword && (
        <View className="w-full gap-3 mt-2">
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="display name (e.g. zweb)"
            placeholderTextColor="#8a8f98"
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

      {!modes?.emailAndPassword &&
        modes?.socialProviders.map((provider) => (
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
    </View>
  );
}
