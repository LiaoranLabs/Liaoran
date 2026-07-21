import {
  normalizeAuthFailure,
  type AuthFailureReason,
} from "@liaoran/shared";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { AuthErrorAlert } from "../../src/auth/auth-error-alert";
import { completeOAuthCallback } from "../../src/auth/oauth-callback";
import {
  buildOAuthLauncherURL,
  startWebLoginFlow,
} from "../../src/auth/oauth";
import { POST_LOGIN_ROUTE } from "../../src/auth/route-guard";
import { APEX_LOGIN_URL } from "../../src/auth/web-login";

type CallbackFailure = {
  reason: AuthFailureReason;
  provider: string | null;
};

function returnToLogin() {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.location.replace(APEX_LOGIN_URL);
    return;
  }
  router.replace("/(auth)/login");
}

export default function AuthCallback() {
  const [failure, setFailure] = useState<CallbackFailure | null>(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    void completeOAuthCallback({
      onComplete: () => router.replace(POST_LOGIN_ROUTE),
      onError: (reason, provider) => setFailure({ reason, provider }),
      onCancel: () => router.replace("/(auth)/login"),
    });
  }, []);

  async function retryAppleSignIn() {
    setRetrying(true);

    if (Platform.OS === "web" && typeof window !== "undefined") {
      const callbackURL = new URL("/auth/callback", window.location.origin);
      window.location.replace(
        buildOAuthLauncherURL("apple", callbackURL.toString()),
      );
      return;
    }

    try {
      const result = await startWebLoginFlow("apple");
      if (!result) {
        // Dismissing the native auth session is silent. Keep the previous
        // failure visible so the callback screen never falls into a spinner.
        return;
      }
      if (result.kind === "success") {
        router.replace(POST_LOGIN_ROUTE);
        return;
      }
      if (result.kind === "error") {
        const reason = normalizeAuthFailure(
          result.code,
          result.provider ?? "apple",
        );
        if (reason) {
          setFailure({ reason, provider: result.provider ?? "apple" });
        }
      }
    } catch {
      setFailure({ reason: "oauth_failed", provider: "apple" });
    } finally {
      setRetrying(false);
    }
  }

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      {failure ? (
        <View className="w-full max-w-sm">
          <AuthErrorAlert
            failure={failure.reason}
            provider={failure.provider}
            retrying={retrying}
            onRetryApple={() => void retryAppleSignIn()}
            onReturnToLogin={returnToLogin}
          />
        </View>
      ) : (
        <ActivityIndicator />
      )}
    </View>
  );
}
