import { normalizeAuthFailure, type AuthFailureReason } from "@liaoran/shared";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AuthErrorAlert } from "../../src/auth/auth-error-alert";
import { AuthProgress } from "../../src/auth/auth-progress";
import { completeOAuthCallback } from "../../src/auth/oauth-callback";
import { buildOAuthLauncherURL, startWebLoginFlow } from "../../src/auth/oauth";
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
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      {failure && !retrying ? (
        <View className="flex-1 items-center justify-center px-6">
          <View className="w-full max-w-sm">
            <AuthErrorAlert
              failure={failure.reason}
              provider={failure.provider}
              onRetryApple={() => void retryAppleSignIn()}
              onReturnToLogin={returnToLogin}
            />
          </View>
        </View>
      ) : (
        <AuthProgress waitingForCallback={retrying} />
      )}
    </SafeAreaView>
  );
}
