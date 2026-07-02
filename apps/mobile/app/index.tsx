import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { resolveInitialAccessToken } from "../src/auth/bootstrap";
import { decideRootAuthDestination } from "../src/auth/route-guard";

// Root route is a pure auth gate. We read the access token once on mount
// and then redirect — never render UI of our own beyond the splash
// spinner. The real screens live under (auth) and (tabs).
export default function Index() {
  const [accessToken, setAccessToken] = useState<string | null | undefined>(
    undefined,
  );
  const destination = decideRootAuthDestination({
    accessToken,
    platform: Platform.OS,
  });
  const externalHref =
    destination.type === "external" ? destination.href : null;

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

  useEffect(() => {
    if (!externalHref) return;
    if (typeof window === "undefined") return;
    window.location.replace(externalHref);
  }, [externalHref]);

  if (destination.type === "loading" || destination.type === "external") {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </View>
    );
  }

  return <Redirect href={destination.href} />;
}
