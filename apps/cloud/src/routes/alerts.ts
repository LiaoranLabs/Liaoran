import { Hono } from "hono";
import { emailAdminAlert } from "../lib/admin-alerts";
import { timingSafeEqual } from "../lib/timing-safe-equal";
import type { RouteEnv } from "../lib/with-auth";

export const alertsRouter = new Hono<{ Bindings: RouteEnv }>();

alertsRouter.post("/cloudflare", async (c) => {
  const secret = (
    c.env as { ALERT_WEBHOOK_SECRET?: string }
  ).ALERT_WEBHOOK_SECRET?.trim();
  const provided = c.req.header("cf-webhook-auth");
  const encoder = new TextEncoder();
  if (
    !secret ||
    !provided ||
    !timingSafeEqual(encoder.encode(provided), encoder.encode(secret))
  )
    return c.json({ error: "Invalid alert webhook authorization" }, 401);

  const alert: unknown = await c.req.json().catch(() => null);
  if (!alert || typeof alert !== "object" || Array.isArray(alert))
    return c.json({ error: "Invalid alert payload" }, 400);

  const sent = await emailAdminAlert(c.env, alert as Record<string, unknown>);
  if (!sent) return c.json({ error: "No admin received the alert" }, 503);
  return c.json({ received: true, sent });
});
