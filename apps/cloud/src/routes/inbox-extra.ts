import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as liaoranService from "../services/liaoran";

export const inboxExtraRouter = new Hono<{ Bindings: RouteEnv }>();

// Mounted at /api/inbox.
// apps/web hits GET /inbox/liaoran-runs to render the inbox banner —
// returns the latest gtd-inbox run summary (or null).
inboxExtraRouter.get("/liaoran-runs", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const run = await liaoranService.getLastLiaoranRunByKind(db, "gtd-inbox");
    return c.json(run ?? null);
  }),
);
