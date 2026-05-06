/**
 * /api/ai/* — Settings, providers, models, tools, OAuth.
 *
 * Cloud rebuild port of apps/server/src/routes/ai.ts. Notable shape
 * preserved for apps/web parity:
 *   - GET /provider-settings: { [provider]: { configured, baseUrl?, maskedKey? } }
 *   - PUT /provider-settings/:provider: { ok, modelCount? } | { ok:false, error }
 *   - POST /test-model: { ok, response? } | { ok:false, error }
 *   - GET /providers/:provider/models: ProviderModel[] (200) or { error } (500)
 *
 * Stubs (returning safe-but-empty results) for surfaces the cloud
 * doesn't have a backend for yet:
 *   - GET /default-skills: per-user default skill discovery is
 *     filesystem-bound on apps/server (DEFAULTS_DIR walk). The cloud
 *     story is "skills live in workspace storage / R2"; not wired.
 *   - POST /test-model and OAuth flows: pi-ai is not depended on in
 *     apps/cloud (Workers can't run its node-bound provider modules).
 *     We stub the LLM round-trip and report a clear error so the UI
 *     can render. OAuth needs a per-user durable store with redirect
 *     plumbing — design pending.
 */
import { zValidator } from "@hono/zod-validator";
import { UpdateAppSettingsInput } from "@liaoran/shared";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import {
  getProvider,
  listModels,
  listProviders,
} from "../lib/ai-providers";
import { getAllToolDefs } from "../lib/ai-tools";
import {
  readAppSettings,
  writeAppSettings,
} from "../services/app-settings";
import {
  deleteProviderSetting,
  readMaskedProviderSettings,
  setProviderSetting,
} from "../services/provider-settings";

export const aiRouter = new Hono<{ Bindings: RouteEnv }>();

// --- App settings ----------------------------------------------------

aiRouter.get("/settings", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(await readAppSettings(db));
  }),
);

aiRouter.put("/settings", zValidator("json", UpdateAppSettingsInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const settings = await writeAppSettings(db, input);
    // No setSandboxEnabled side effect: per-process sandbox toggles
    // don't make sense in workers; the value lives in the DB and
    // run-driver reads it per-run.
    return c.json(settings);
  }),
);

// --- Providers + models ---------------------------------------------

aiRouter.get("/providers", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(await listProviders(db));
  }),
);

aiRouter.get("/providers/:provider/models", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const provider = c.req.param("provider");
    try {
      const models = await listModels(provider, db);
      return c.json(models);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 500);
    }
  }),
);

aiRouter.post("/providers/:provider/test", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const provider = c.req.param("provider");
    try {
      const models = await listModels(provider, db);
      return c.json({ ok: true, modelCount: models.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ ok: false, error: message });
    }
  }),
);

// --- Test a provider+model combo with a minimal LLM call ------------

aiRouter.post("/test-model", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: string;
      model?: string;
    };
    if (!body.provider || !body.model) {
      return c.json(
        { ok: false, error: "provider and model are required" },
        400,
      );
    }
    // TODO: wire a Workers-compatible LLM round-trip. The server uses
    // pi-ai's completeSimple with per-provider modules; pi-ai is a
    // node-only dependency and not on apps/cloud's package list.
    return c.json(
      {
        ok: false,
        error:
          "Model test not yet wired in cloud — pi-ai needs a Workers-compatible adapter. Save your key; the agent run path will validate it on first use.",
      },
      501,
    );
  }),
);

// --- Tools -----------------------------------------------------------

aiRouter.get("/tools", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    return c.json(await getAllToolDefs());
  }),
);

// --- Provider settings ----------------------------------------------

aiRouter.get("/provider-settings", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(await readMaskedProviderSettings(db));
  }),
);

aiRouter.put("/provider-settings/:provider", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const providerName = c.req.param("provider");
    const body = (await c.req.json().catch(() => ({}))) as {
      apiKey?: string;
      baseUrl?: string;
    };
    const providerDef = getProvider(providerName);
    if (!providerDef) {
      return c.json({ error: `Unknown provider: ${providerName}` }, 400);
    }

    if (providerDef.auth === "base-url") {
      await setProviderSetting(db, providerName, {
        baseUrl: body.baseUrl || "http://localhost:11434",
      });
    } else if (providerDef.auth === "api-key" && body.apiKey) {
      await setProviderSetting(db, providerName, { apiKey: body.apiKey });
    } else {
      return c.json({ error: `Missing config for ${providerName}` }, 400);
    }

    // Verify by listing models. For ollama this hits the live API;
    // for static-list providers this is essentially a sanity check
    // (the apiKey is verified for real on first agent run).
    try {
      const models = await listModels(providerName, db);
      return c.json({ ok: true, modelCount: models.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Roll back the saved settings on connection failure so the UI
      // doesn't show "configured" for a provider that isn't reachable.
      await deleteProviderSetting(db, providerName);
      return c.json({ ok: false, error: msg });
    }
  }),
);

aiRouter.delete("/provider-settings/:provider", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const providerName = c.req.param("provider");
    await deleteProviderSetting(db, providerName);
    return c.json({ ok: true });
  }),
);

// --- Default skills (stub) ------------------------------------------

aiRouter.get("/default-skills", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    // TODO: in apps/server this walks DEFAULTS_DIR on disk. Cloud
    // skill storage isn't wired yet (will live in R2 / per-user
    // workspace). Empty list keeps the agent-create form rendering.
    return c.json({ skills: [] });
  }),
);

// --- OAuth (stubs) ---------------------------------------------------

aiRouter.get("/oauth/:provider/status", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    // TODO: per-user OAuth credentials store + refresh. The server
    // backs this with `oauth-store.ts` on disk; the cloud equivalent
    // needs a durable per-user vault and design isn't done.
    return c.json({ connected: false, configured: false });
  }),
);

aiRouter.post("/oauth/:provider/login", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    // TODO: pi-ai's loginOpenAICodex / loginGitHubCopilot need Node
    // bindings that aren't available in Workers. Likely lives on the
    // sandbox container side and exchanges credentials back through R2.
    return c.json(
      { ok: false, error: "OAuth not yet wired in cloud" },
      501,
    );
  }),
);

aiRouter.post("/oauth/:provider/manual-code", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    // TODO: paired with the login flow above.
    return c.json(
      { ok: false, error: "OAuth not yet wired in cloud" },
      501,
    );
  }),
);

aiRouter.post("/oauth/:provider/logout", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    // TODO: clear the per-user OAuth store entry once it exists. Until
    // then this is a no-op so the apps/web "log out" button doesn't
    // hard-fail.
    return c.json({ ok: true });
  }),
);
