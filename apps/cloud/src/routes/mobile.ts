import { zValidator } from "@hono/zod-validator";
import { RegisterPushTokenInput, RevokePushTokenInput } from "@liaoran/shared";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUser } from "../lib/with-auth";
import {
  registerDevicePushToken,
  revokeDevicePushToken,
} from "../services/push-token";

export const mobileRouter = new Hono<{ Bindings: RouteEnv }>();

mobileRouter.post(
  "/push-tokens",
  zValidator("json", RegisterPushTokenInput),
  (c) =>
    withAuthedUser(c, async (user) => {
      const input = c.req.valid("json");
      const row = await registerDevicePushToken(
        c.env.HYPERDRIVE,
        user.id,
        input,
      );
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
    withAuthedUser(c, async (user) => {
      const input = c.req.valid("json");
      await revokeDevicePushToken(c.env.HYPERDRIVE, user.id, {
        token: decodeURIComponent(c.req.param("token")),
        deviceId: input.deviceId,
        claimId: input.claimId,
      });
      return c.json({ ok: true });
    }),
);
