import { Platform } from "react-native";
import { api } from "../api/client";
import { applySession } from "./session";

declare const require: (id: string) => unknown;

type NativeGoogleSignInResponse = {
  token: string;
};

type GoogleSignInModule = {
  GoogleSignin: {
    configure(options: { webClientId: string }): void;
    hasPlayServices(options: {
      showPlayServicesUpdateDialog: boolean;
    }): Promise<boolean>;
    signIn(): Promise<
      | { type: "success"; data: { idToken?: string | null } }
      | { type: "cancelled"; data: null }
    >;
  };
  statusCodes?: {
    SIGN_IN_CANCELLED?: string;
    PLAY_SERVICES_NOT_AVAILABLE?: string;
  };
};

function loadGoogleSignInModule(): GoogleSignInModule | null {
  try {
    return require(
      "@react-native-google-signin/google-signin",
    ) as GoogleSignInModule;
  } catch {
    return null;
  }
}

const CANCEL_CODE = "SIGN_IN_CANCELLED";
// The SDK's own statusCodes.PLAY_SERVICES_NOT_AVAILABLE literal; we stamp
// the same code on module-missing/probe failures so one predicate covers
// every "native sign-in can never work here" case.
const UNAVAILABLE_CODE = "PLAY_SERVICES_NOT_AVAILABLE";

function codedError(message: string, code: string): Error {
  const error = new Error(message) as Error & { code?: string };
  error.code = code;
  return error;
}

export function shouldAttemptNativeGoogleSignIn(): boolean {
  return Platform.OS === "android";
}

export function isNativeGoogleSignInCancel(error: unknown): boolean {
  // The SDK's SIGN_IN_CANCELLED code is this literal; codedError stamps the
  // same value, so we don't need to load the native module to compare.
  return (error as { code?: unknown })?.code === CANCEL_CODE;
}

export function isNativeGoogleSignInUnavailable(error: unknown): boolean {
  return (error as { code?: unknown })?.code === UNAVAILABLE_CODE;
}

export async function startNativeGoogleSignIn({
  webClientId,
}: { webClientId?: string } = {}): Promise<NativeGoogleSignInResponse> {
  const clientId = webClientId?.trim();
  if (!clientId) {
    throw codedError("Google client id is not configured", UNAVAILABLE_CODE);
  }
  const mod = loadGoogleSignInModule();
  if (!mod) {
    throw codedError(
      "Native Google sign-in module is not available",
      UNAVAILABLE_CODE,
    );
  }

  mod.GoogleSignin.configure({ webClientId: clientId });
  let hasPlayServices = false;
  try {
    hasPlayServices = await mod.GoogleSignin.hasPlayServices({
      showPlayServicesUpdateDialog: false,
    });
  } catch {
    hasPlayServices = false;
  }
  if (!hasPlayServices) {
    throw codedError("Google Play Services unavailable", UNAVAILABLE_CODE);
  }
  const response = await mod.GoogleSignin.signIn();
  if (response.type === "cancelled") {
    throw codedError(
      "Google sign-in cancelled",
      mod.statusCodes?.SIGN_IN_CANCELLED ?? CANCEL_CODE,
    );
  }
  const idToken = response.data.idToken;
  if (!idToken) {
    throw new Error("Google identity token missing");
  }

  const session = await api.post<NativeGoogleSignInResponse>(
    "/auth/sign-in/social",
    {
      provider: "google",
      idToken: { token: idToken },
    },
  );
  await applySession(session.token);
  return session;
}
