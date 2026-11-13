import * as AppleAuthentication from "expo-apple-authentication";
import { Platform } from "react-native";
import { apiWithoutAuthRefresh } from "../api/client";
import { applySession } from "./session";

type NativeAppleSignInResponse = {
  token: string;
};

function appleUserFromCredential(
  credential: AppleAuthentication.AppleAuthenticationCredential,
):
  | {
      email?: string;
      name?: {
        firstName?: string;
        lastName?: string;
      };
    }
  | undefined {
  const email = credential.email ?? undefined;
  const firstName = credential.fullName?.givenName ?? undefined;
  const lastName = credential.fullName?.familyName ?? undefined;
  const name = firstName || lastName ? { firstName, lastName } : undefined;
  if (!email && !name) return undefined;
  return { email, name };
}

export async function isNativeAppleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function startNativeAppleSignIn(
  agreementVersion?: string,
): Promise<NativeAppleSignInResponse> {
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });
  if (!credential.identityToken) {
    throw new Error("Apple identity token missing");
  }
  const session = await apiWithoutAuthRefresh.post<NativeAppleSignInResponse>(
    "/auth/sign-in/social",
    {
      provider: "apple",
      ...(agreementVersion ? { additionalData: { agreementVersion } } : {}),
      idToken: {
        token: credential.identityToken,
        user: appleUserFromCredential(credential),
      },
    },
  );
  await applySession(session.token);
  return session;
}
