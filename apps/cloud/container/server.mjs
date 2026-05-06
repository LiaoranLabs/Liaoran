import { serve } from "@hono/node-server";
import { Hono } from "hono";

const app = new Hono();

app.get("/health", (c) =>
  c.json({ ok: true, source: "container", ts: Date.now() }),
);

app.notFound((c) => c.json({ ok: false, error: "not found" }, 404));

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  console.log(`liaoran container listening on ${info.address}:${info.port}`);
});
