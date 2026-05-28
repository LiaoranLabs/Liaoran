import * as WebBrowser from "expo-web-browser";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import {
  consumeRememberedOAuthCallback,
  fetchCallbackSession,
  rememberOAuthCallback,
} from "../../src/auth/oauth";
import { applySession } from "../../src/auth/session";

export default function AuthCallback() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function completeCallback() {
      const href = typeof window === "undefined" ? "" : window.location.href;
      const data = rememberOAuthCallback(href);

      const completion = WebBrowser.maybeCompleteAuthSession();
      if (completion.type === "success") return;

      const callbackData =
        consumeRememberedOAuthCallback() ??
        data ??
        (await fetchCallbackSession());
      if (!callbackData) {
        setError("OAuth callback is missing a session token.");
        return;
      }
      await applySession(callbackData.token);
      router.replace("/(tabs)/today");
    }

    void completeCallback().catch((e) => {
      setError((e as Error).message);
    });
  }, []);

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      {error ? (
        <Text className="text-destructive text-sm text-center">{error}</Text>
      ) : (
        <ActivityIndicator />
      )}
    </View>
  );
}
