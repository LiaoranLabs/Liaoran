import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { resolveInitialAccessToken } from "../src/auth/bootstrap";

// Root route is a pure auth gate. We read the access token once on mount
// and then redirect — never render UI of our own beyond the splash
// spinner. The real screens live under (auth) and (tabs).
export default function Index() {
  const [accessToken, setAccessToken] = useState<string | null | undefined>(
    undefined,
  );

  useEffect(() => {
    let cancelled = false;
    void resolveInitialAccessToken()
      .then((token) => {
        if (!cancelled) setAccessToken(token);
      })
      .catch(() => {
        if (!cancelled) setAccessToken(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (accessToken === undefined) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </View>
    );
  }

  return accessToken ? (
    <Redirect href="/(tabs)/today" />
  ) : (
    <Redirect href="/(auth)/login" />
  );
}
