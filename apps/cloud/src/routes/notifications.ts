import { Hono } from "hono";
import { NotificationKindSchema } from "@liaoran/shared";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as notificationService from "../services/notification";

export const notificationsRouter = new Hono<{ Bindings: RouteEnv }>();

export function parseNotificationKindFilter(
  value: string | undefined,
): notificationService.NotificationKind | undefined {
  const parsed = NotificationKindSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

// Mounted at /api/notifications. apps/web hits:
//   GET    /                  → list (default: not dismissed)
//   GET    /unread-count
//   POST   /:id/read
//   POST   /:id/dismiss
//   POST   /read-all
//   POST   /dismiss-all
notificationsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const unreadOnlyParam = c.req.query("unread");
    const kindParam = c.req.query("kind");
    const limitParam = Number(c.req.query("limit"));
    const rows = await notificationService.listNotifications(db, {
      unreadOnly: unreadOnlyParam === "1" || unreadOnlyParam === "true",
      kind: parseNotificationKindFilter(kindParam),
      limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : undefined,
    });
    return c.json(rows);
  }),
);

notificationsRouter.get("/unread-count", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const count = await notificationService.countUnread(db);
    return c.json({ count });
  }),
);

notificationsRouter.post("/:id/read", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await notificationService.markRead(db, c.req.param("id"));
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "notification.read",
        id: c.req.param("id"),
      }),
    );
    return c.json({ ok: true });
  }),
);

notificationsRouter.post("/:id/dismiss", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await notificationService.dismiss(db, c.req.param("id"));
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "notification.dismissed",
        id: c.req.param("id"),
      }),
    );
    return c.json({ ok: true });
  }),
);

notificationsRouter.post("/read-all", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const count = await notificationService.markAllRead(db);
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "notification.read-all",
        count,
      }),
    );
    return c.json({ ok: true, count });
  }),
);

notificationsRouter.post("/dismiss-all", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const count = await notificationService.dismissAll(db);
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "notification.dismissed-all",
        count,
      }),
    );
    return c.json({ ok: true, count });
  }),
);
