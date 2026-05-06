import type { Context } from "hono";

export class UnauthenticatedError extends Error {
  constructor() {
    super("authentication required");
    this.name = "UnauthenticatedError";
  }
}

// Stub authentication for steps 3–4. Reads X-User-Id directly so we
// can exercise per-tenant routing without yak-shaving OAuth first.
// Step 5 replaces this with a Better-Auth session lookup that returns
// the same `string` userId.
export function getAuthedUserId(c: Context): string {
  const userId = c.req.header("x-user-id");
  if (!userId) throw new UnauthenticatedError();
  return userId;
}
