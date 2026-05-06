import { Hono } from "hono";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";

export const personasRouter = new Hono<{ Bindings: RouteEnv }>();

// `key` is the persona slug; the rest is the persona template body.
// Returns an array — apps/web's persona picker can flatten this; the
// legacy /agents/personas Record-shaped endpoint is preserved on the
// agents router for backwards compat with use-personas.ts.
personasRouter.get("/", (c) =>
  withAuthedUserDb(c, async () => {
    const list = Object.entries(DEFAULT_PERSONAS).map(([key, p]) => ({
      key,
      ...p,
    }));
    return c.json(list);
  }),
);
