import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as liaoranService from "../services/liaoran";

export const liaoranRouter = new Hono<{ Bindings: RouteEnv }>();

// Mounted at /api/liaoran-runs.
// apps/web hits:
//   GET    /liaoran-runs                          → list (this router GET /)
//   POST   /liaoran-runs/:runId/dismiss
//   POST   /liaoran-runs/dismiss-all
liaoranRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const runs = await liaoranService.listLiaoranRunsForUser(db, user.id);
    return c.json(runs);
  }),
);

liaoranRouter.post("/:runId/dismiss", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await liaoranService.dismissLiaoranRun(db, user.id, c.req.param("runId"));
    return c.json({ ok: true });
  }),
);

liaoranRouter.post("/dismiss-all", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const count = await liaoranService.dismissAllLiaoranRunsForUser(
      db,
      user.id,
    );
    // best-effort fanout — apps/web's inbox cache invalidates on this
    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "liaoran.dismissed-all",
      count,
    });
    return c.json({ ok: true, count });
  }),
);
