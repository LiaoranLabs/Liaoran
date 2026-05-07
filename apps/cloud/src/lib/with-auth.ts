import type { Context } from "hono";
import { UnauthenticatedError, getAuthedUser } from "./auth";
import type { AuthedUser } from "./auth-server";
import type { UserRoom } from "../user-room";
import { type D1ManagerEnv, getD1Manager } from "./d1-manager";
import { provisionUser } from "./provision";
import { UserNotProvisionedError, getUserDb } from "./user-db";

// Subset of Env fields the auth+routing helper actually reads.
export type RouteEnv = D1ManagerEnv & {
  liaoran_control: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** "1" in dev (.dev.vars). Auth gates email+password sign-up on this. */
  IS_DEV?: string;
  UserRoom: DurableObjectNamespace<UserRoom>;
  /** Workers AI binding — required for the workers-ai provider. */
  AI?: Ai;
};

export type RouteCtx<E extends RouteEnv = RouteEnv> = Context<{
  Bindings: E;
}>;

// Resolves the session, ensures the user has a provisioned per-user
// D1 (lazy-provisions on first protected request), and hands the
// caller the authenticated user + a Drizzle client pointed at their
// DB. Generic over the env subtype so route modules with extra
// bindings (R2, DO namespaces, etc.) can extend RouteEnv freely.
export async function withAuthedUserDb<E extends RouteEnv>(
  c: RouteCtx<E>,
  fn: (
    user: AuthedUser,
    db: Awaited<ReturnType<typeof getUserDb>>,
  ) => Promise<Response>,
): Promise<Response> {
  let user: AuthedUser;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return c.json({ error: e.message }, 401);
    }
    throw e;
  }

  const d1 = getD1Manager(c.env);
  let db: Awaited<ReturnType<typeof getUserDb>>;
  try {
    db = await getUserDb(user.id, c.env.liaoran_control, d1);
  } catch (e) {
    if (e instanceof UserNotProvisionedError) {
      await provisionUser(c.env.liaoran_control, d1, {
        userId: user.id,
        email: user.email,
        name: user.name,
      });
      db = await getUserDb(user.id, c.env.liaoran_control, d1);
    } else {
      throw e;
    }
  }
  return await fn(user, db);
}
