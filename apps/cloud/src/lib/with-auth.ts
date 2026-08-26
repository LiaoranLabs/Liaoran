import type { Context } from "hono";
import { UnauthenticatedError, resolveAuth } from "./auth";
import type { AuthedUser } from "./auth-server";
import { BackofficeHttpError } from "./backoffice/admin";
import { getUserDataManager } from "./user-data-manager";
import {
  type UserDb,
  getUserDbByUserDataId,
} from "./user-db";



export type RouteEnv = Env;

export type RouteCtx<E extends RouteEnv = RouteEnv> = Context<{
  Bindings: E;
}>;



async function withResolvedAuth<E extends RouteEnv>(
  c: RouteCtx<E>,
  fn: (auth: Awaited<ReturnType<typeof resolveAuth>>) => Promise<Response>,
): Promise<Response> {
  try {
    const auth = await resolveAuth(c.env, c.req.raw.headers);
    return await fn(auth);
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return c.json({ error: e.message }, 401);
    }
    if (e instanceof BackofficeHttpError) {
      return c.json({ error: e.message }, e.status);
    }
    throw e;
  }
}



export async function withAuthedUser<E extends RouteEnv>(
  c: RouteCtx<E>,
  fn: (user: AuthedUser) => Promise<Response>,
): Promise<Response> {
  return withResolvedAuth(c, (auth) => fn(auth.user));
}





export async function withAuthedUserDb<E extends RouteEnv>(
  c: RouteCtx<E>,
  fn: (
    user: AuthedUser,
    db: UserDb,
  ) => Promise<Response>,
): Promise<Response> {
  return withResolvedAuth(c, async (auth) => {
    const userData = getUserDataManager(c.env);
    const db = await getUserDbByUserDataId(userData, auth.user.id);
    return await fn(auth.user, db);
  });
}
