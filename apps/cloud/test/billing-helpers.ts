import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { createGlobalDb } from "../src/db";

import * as globalSchema from "../src/db/schema/global";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";

import { provisionUser } from "../src/lib/provision";

export async function createBillingFixture(sessionId: string): Promise<{
  userId: string;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const token = await signAccessToken(env, {
    userId,
    sessionId,
  });
  return { userId, token };
}

export async function setQuotaOverride(
  userId: string,
  override: Record<string, unknown> | null,
): Promise<void> {
  const postgres = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  await postgres
    .update(globalSchema.userEntitlements)
    .set({
      overrideJson: override == null ? null : JSON.stringify(override),
      updatedAt: new Date(),
    })
    .where(eq(globalSchema.userEntitlements.userId, userId));
}

export function routeEnv(
  providerEnv: Record<string, string>,
  overrides: Partial<Env> = {},
): Env {
  return {
    ...env,
    ...providerEnv,
    ...overrides,
  } as unknown as Env;
}

export function authedGet(token: string): RequestInit {
  return {
    method: "GET",
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
    },
  };
}

export function authedPost(token: string, body?: unknown): RequestInit {
  return {
    method: "POST",
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
