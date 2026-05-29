import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { resolveInitialBearer } from "../src/auth/bootstrap";

// Root route is a pure auth gate. We read the bearer once on mount
// and then redirect — never render UI of our own beyond the splash
// spinner. The real screens live under (auth) and (tabs).
export default function Index() {
  const [bearer, setBearer] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void resolveInitialBearer()
      .then((token) => {
        if (!cancelled) setBearer(token);
      })
      .catch(() => {
        if (!cancelled) setBearer(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (bearer === undefined) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </View>
    );
  }

  return bearer ? (
    <Redirect href="/(tabs)/today" />
  ) : (
    <Redirect href="/(auth)/login" />
  );
}
