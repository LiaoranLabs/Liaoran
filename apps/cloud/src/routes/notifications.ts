/**
 * Bell notifications over plain HTTP. Notifications are device-fanout
 * state derived from agent activity — they left the local-first entity
 * sync (they were ~half of sync_ops and all of its daily churn), so
 * the bell reads this API and refreshes on WS `notification.changed`.
 */
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as notificationService from "../services/notification";

export const notificationsRouter = new Hono<{ Bindings: RouteEnv }>();

notificationsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const rows = await notificationService.listNotifications(db, {
      limit: 100,
    });
    return c.json({ notifications: rows });
  }),
);

notificationsRouter.post("/dismiss-all", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await notificationService.dismissAll(db);
    // Other devices' bells refresh too, not just the mutating one.
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, user.id, {
        type: "notification.changed",
      }),
    );
    return c.json({ ok: true });
  }),
);

notificationsRouter.post("/:id/dismiss", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await notificationService.dismiss(db, c.req.param("id"));
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, user.id, {
        type: "notification.changed",
      }),
    );
    return c.json({ ok: true });
  }),
);
