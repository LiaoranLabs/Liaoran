import { routeAgentRequest } from "agents";
import { Hono } from "hono";
import { adminRouter } from "./routes/admin";
import { agentsRouter } from "./routes/agents";
import { aiRouter } from "./routes/ai";
import { artifactsRouter } from "./routes/artifacts";
import { authRouter } from "./routes/auth";
import { commentsRouter } from "./routes/comments";
import { inboxExtraRouter } from "./routes/inbox-extra";
import { labelsRouter } from "./routes/labels";
import { liaoranRouter } from "./routes/liaoran";
import { meRouter } from "./routes/me";
import { personasRouter } from "./routes/personas";
import { projectsRouter } from "./routes/projects";
import { reviewRouter } from "./routes/review";
import { sectionsRouter } from "./routes/sections";
import { tasksRouter } from "./routes/tasks";
import { toReviewRouter } from "./routes/to-review";
import { usersRouter } from "./routes/users";
import { workspacesRouter } from "./routes/workspaces";

export { LocalD1Vault } from "./local-d1";
export { UserRoom } from "./user-room";
export { LiaoranTaskAgent } from "./agent/liaoran-task-agent";

type Env = {
  LOCAL_D1: DurableObjectNamespace<import("./local-d1").LocalD1Vault>;
  UserRoom: DurableObjectNamespace<import("./user-room").UserRoom>;
  LiaoranTaskAgent: DurableObjectNamespace<
    import("./agent/liaoran-task-agent").LiaoranTaskAgent
  >;
  liaoran_test: D1Database;
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
  ASSETS: Fetcher;
  AI?: Ai;
  CF_ACCOUNT_ID: string;
  CF_API_TOKEN?: string;
  IS_DEV?: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
};

const app = new Hono<{ Bindings: Env }>();

// ── Liveness probe ───────────────────────────────────────────────
app.get("/health", (c) =>
  c.json({ ok: true, source: "worker", ts: Date.now() }),
);

// ── Sub-routers (every route in the worker registers here) ───────
//
// Mount order matters when prefixes overlap or a router uses `*`. The
// /agents/* Think mount and the SPA fallback at the bottom must come
// after all named API routes.

// System surfaces — auth handler, /ws, /api/me/broadcast, /artifacts,
// /admin. Mounted at "/" because each defines its own absolute path.
app.route("/", authRouter);
app.route("/", meRouter);
app.route("/", artifactsRouter);
app.route("/", adminRouter);

// REST API — every router under /api/<resource>.
app.route("/api/ai", aiRouter);
app.route("/api/users", usersRouter);
app.route("/api/projects", projectsRouter);
app.route("/api/tasks", tasksRouter);
app.route("/api/sections", sectionsRouter);
app.route("/api/labels", labelsRouter);
app.route("/api/comments", commentsRouter);
app.route("/api/workspaces", workspacesRouter);
app.route("/api/agents", agentsRouter);
app.route("/api/personas", personasRouter);
app.route("/api/liaoran-runs", liaoranRouter);
app.route("/api/review", reviewRouter);
app.route("/api/inbox", inboxExtraRouter);
app.route("/api/to-review", toReviewRouter);

// Think DOs (LiaoranTaskAgent, etc.) at /agents/<binding-kebab>/<name>.
// routeAgentRequest forwards the WS upgrade to the right DO; returns
// null for any path it doesn't claim.
app.all("/agents/*", async (c) => {
  const res = await routeAgentRequest(c.req.raw, c.env);
  return res ?? c.text("Not found", 404);
});

// SPA fallback — must stay last. apps/web's static bundle from
// ../web/dist with `not_found_handling: single-page-application` so any
// non-API path lands on index.html and React Router takes over.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
