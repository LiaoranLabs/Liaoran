import { Platform } from "react-native";
import { fetchCallbackSession } from "./oauth";
import { applySession } from "./session";
import { tokens } from "./tokens";

export async function resolveInitialBearer(
  platform: string = Platform.OS,
): Promise<string | null> {
  const bearer = await tokens.getBearer();
  if (bearer) return bearer;
  if (platform !== "web") return null;

  const session = await fetchCallbackSession();
  if (!session) return null;
  await applySession(session.token);
  return session.token;
}
