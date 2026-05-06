import { Hono } from "hono";

type Env = {
  // Bindings land here as we add them: D1, R2, Containers, DOs, secrets.
};

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) =>
  c.json({ ok: true, service: "@liaoran/cloud", ts: Date.now() }),
);

export default app;
