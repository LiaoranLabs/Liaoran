import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { resolveInitialAccessToken } from "../src/auth/bootstrap";
import { decideRootAuthDestination } from "../src/auth/route-guard";
import { LaunchScreen } from "../src/components/launch-screen";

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
    return <LaunchScreen />;
  }

  return <Redirect href={destination.href} />;
}
