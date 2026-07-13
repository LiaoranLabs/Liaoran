import { zValidator } from "@hono/zod-validator";
import {
  RegisterPushTokenInput,
  RevokePushTokenInput,
} from "@liaoran/shared";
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
    withAuthedUserDb(c, async (user, db) => {
      const input = c.req.valid("json");
      const row = await registerDevicePushToken(
        c.env.liaoran_control,
        user.id,
        db,
        input,
      );
      if (row.deviceId === null || row.claimId === null) {
        throw new Error("push registration claim was not persisted");
      }
      return c.json({
        ok: true,
        id: row.id,
        deviceId: row.deviceId,
        claimId: row.claimId,
      });
    }),
);

mobileRouter.delete(
  "/push-tokens/:token",
  zValidator("json", RevokePushTokenInput),
  (c) =>
    withAuthedUserDb(c, async (user, db) => {
      const input = c.req.valid("json");
      await revokeDevicePushToken(c.env.liaoran_control, user.id, db, {
        token: decodeURIComponent(c.req.param("token")),
        deviceId: input.deviceId,
        claimId: input.claimId,
      });
      return c.json({ ok: true });
    }),
);
