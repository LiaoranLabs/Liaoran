import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { completeOAuthCallback } from "../../src/auth/oauth-callback";
import { POST_LOGIN_ROUTE } from "../../src/auth/route-guard";

export default function AuthCallback() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void completeOAuthCallback({
      onComplete: () => router.replace(POST_LOGIN_ROUTE),
      onError: setError,
    }).catch((e) => {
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
