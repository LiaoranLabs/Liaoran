import { getAccessSession } from "./access-session";

type AccessSessionResult = {
  session: unknown | null;
};

export type WsAuthDecision = "connect" | "retry" | "stop";

export async function resolveWsAuthDecision(
  requestAccessSession: () => Promise<AccessSessionResult> = getAccessSession,
): Promise<WsAuthDecision> {
  try {
    const result = await requestAccessSession();
    return result.session ? "connect" : "stop";
  } catch {
    return "retry";
  }
}
