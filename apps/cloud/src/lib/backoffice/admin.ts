import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../../db/control/schema";
import { resolveAuth, UnauthenticatedError } from "../auth";

export class BackofficeHttpError extends Error {
  constructor(
    public status: 401 | 403 | 404 | 409 | 422,
    message: string,
  ) {
    super(message);
    this.name = "BackofficeHttpError";
  }
}

export type BackofficeAdmin = {
  userId: string;
  email: string;
  sessionId: string;
};

export function parseAdminEmailAllowlist(env: unknown): Set<string> {
  const raw = (env as Record<string, unknown>).BACKOFFICE_ADMIN_EMAILS;
  if (typeof raw !== "string") return new Set();
  return new Set(
    raw
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
}

export async function getCanonicalUserEmail(
  controlDb: D1Database,
  userId: string,
): Promise<string | null> {
  const db = drizzle(controlDb, { schema: control });
  const row = await db.query.user.findFirst({
    where: eq(control.user.id, userId),
    columns: { email: true },
  });
  return row?.email ?? null;
}

export async function requireBackofficeAdmin(
  env: Env,
  headers: Headers,
): Promise<BackofficeAdmin> {
  let auth: Awaited<ReturnType<typeof resolveAuth>>;
  try {
    auth = await resolveAuth(env, headers);
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      throw new BackofficeHttpError(401, "authentication required");
    }
    throw error;
  }

  const canonicalEmail =
    auth.user.email ||
    (await getCanonicalUserEmail(env.liaoran_control, auth.user.id));
  const allowlist = parseAdminEmailAllowlist(env);
  if (!canonicalEmail || !allowlist.has(canonicalEmail.trim().toLowerCase())) {
    throw new BackofficeHttpError(403, "backoffice access denied");
  }

  return {
    userId: auth.user.id,
    email: canonicalEmail,
    sessionId: auth.sessionId,
  };
}

export async function assertUserCanReceiveNewAccessToken(
  _controlDb: D1Database,
  _userId: string,
): Promise<void> {
}

export async function assertBetterAuthNewSessionIsEnabled(
  _controlDb: D1Database,
  _userId: string,
): Promise<void> {
}
