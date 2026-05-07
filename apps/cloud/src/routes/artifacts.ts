/**
 * Generic R2 blob upload/download under /artifacts/<key>. Used as a
 * dumping ground for ad-hoc artifacts the rest of the worker doesn't
 * own a typed surface for.
 */
import { Hono } from "hono";
import type { RouteEnv } from "../lib/with-auth";

type ArtifactsEnv = RouteEnv & {
  liaoran_artifacts: R2Bucket;
};

export const artifactsRouter = new Hono<{ Bindings: ArtifactsEnv }>();

artifactsRouter.put("/artifacts/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const body = await c.req.arrayBuffer();
  await c.env.liaoran_artifacts.put(key, body, {
    httpMetadata: {
      contentType: c.req.header("content-type") ?? "application/octet-stream",
    },
  });
  return c.json({ ok: true, key, size: body.byteLength });
});

artifactsRouter.get("/artifacts/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const obj = await c.env.liaoran_artifacts.get(key);
  if (!obj) return c.json({ ok: false, error: "not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type":
        obj.httpMetadata?.contentType ?? "application/octet-stream",
      "x-r2-etag": obj.etag,
    },
  });
});
