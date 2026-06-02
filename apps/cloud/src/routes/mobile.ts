import { zValidator } from "@hono/zod-validator";
import { RegisterPushTokenInput } from "@liaoran/shared";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import {
  registerDevicePushToken,
  revokeDevicePushToken,
} from "../services/push-token";

export const mobileRouter = new Hono<{ Bindings: RouteEnv }>();

mobileRouter.post(
  "/push-tokens",
  zValidator("json", RegisterPushTokenInput),
  (c) =>
    withAuthedUserDb(c, async (_user, db) => {
      const input = c.req.valid("json");
      const row = await registerDevicePushToken(db, input);
      return c.json({ ok: true, id: row.id });
    }),
);

mobileRouter.delete("/push-tokens/:token", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    await revokeDevicePushToken(db, decodeURIComponent(c.req.param("token")));
    return c.json({ ok: true });
  }),
);
