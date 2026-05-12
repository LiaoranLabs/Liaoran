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
 */
import { generateText } from "ai";
import { Hono } from "hono";
import { log } from "../lib/log";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import {
  getProvider,
  invalidateModelCache,
  listModels,
  listProviders,
  readAiProviderDefault,
  resolveModel,
} from "../lib/ai-providers";
import { getAllToolDefs } from "../lib/ai-tools";
import {
  deleteProviderSetting,
  readMaskedProviderSettings,
  setProviderSetting,
} from "../lib/provider-settings";

export const aiRouter = new Hono<{ Bindings: RouteEnv }>();

// --- Providers + models ---------------------------------------------

aiRouter.get("/providers", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(await listProviders(db, c.env));
  }),
);

// Public, frontend-safe view of the AI_PROVIDER env default — only
// provider + model, never credentials. Used by the agent edit form to
// cover the provider/model picker when the deploy already supplies a
// default (the user only needs to expose the picker when they want to
// override it for a specific agent).
aiRouter.get("/provider-default", (c) =>
  withAuthedUserDb(c, async (_user, _db) => {
    return c.json(readAiProviderDefault(c.env));
  }),
);

aiRouter.get("/providers/:provider/models", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const provider = c.req.param("provider");
    try {
      const models = await listModels(provider, db, c.env);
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
      const models = await listModels(provider, db, c.env);
      return c.json({ ok: true, modelCount: models.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ ok: false, error: message });
    }
  }),
);

// --- Test a provider+model combo with a minimal LLM call ------------

aiRouter.post("/test-model", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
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

    try {
      const model = await resolveModel(body.provider, body.model, db, c.env);
      const { text } = await generateText({
        model,
        system: "respond with exactly: pong",
        prompt: "ping",
      });
      const trimmed = text.trim();
      if (!trimmed) {
        log.warn("ai", "model test empty response", {
          provider: body.provider,
          model: body.model,
          hint: "auth may have failed",
        });
        return c.json({
          ok: false,
          error: "Model returned empty response — check your API key.",
        });
      }
      log.info("ai", "model test ok", {
        provider: body.provider,
        model: body.model,
        response: trimmed,
      });
      return c.json({ ok: true, response: trimmed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.warn("ai", "model test failed", {
        provider: body.provider,
        model: body.model,
        error: msg,
      });
      return c.json({ ok: false, error: msg });
    }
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

    if (providerDef.auth === "managed") {
      // Workers AI is bound at the worker level — nothing to persist.
      // Confirms model listing works so the UI can show modelCount.
      try {
        const models = await listModels(providerName, db, c.env);
        return c.json({ ok: true, modelCount: models.length });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return c.json({ ok: false, error: msg });
      }
    } else if (providerDef.auth === "base-url") {
      await setProviderSetting(db, providerName, {
        baseUrl: body.baseUrl || "http://localhost:11434",
      });
    } else if (providerDef.auth === "api-key" && body.apiKey) {
      await setProviderSetting(db, providerName, { apiKey: body.apiKey });
    } else {
      return c.json({ error: `Missing config for ${providerName}` }, 400);
    }

    // Settings just changed — drop any cached catalog from the old
    // creds before the verification call repopulates it.
    invalidateModelCache(providerName);

    // Verify by listing models. For ollama this hits the live API;
    // for registry-backed providers this is a sanity check (the apiKey
    // is verified for real on first model call).
    try {
      const models = await listModels(providerName, db, c.env);
      return c.json({ ok: true, modelCount: models.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Roll back the saved settings on connection failure so the UI
      // doesn't show "configured" for a provider that isn't reachable.
      await deleteProviderSetting(db, providerName);
      invalidateModelCache(providerName);
      return c.json({ ok: false, error: msg });
    }
  }),
);

aiRouter.delete("/provider-settings/:provider", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const providerName = c.req.param("provider");
    await deleteProviderSetting(db, providerName);
    invalidateModelCache(providerName);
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

// OAuth providers (openai-codex, github-copilot) are intentionally not
// supported in cloud. The flow needs a localhost callback server (port
// 1455) which Workers can't bind, and the Codex API endpoint
// (chatgpt.com/backend-api) blocks workerd's TLS fingerprint regardless
// of valid credentials. Use these providers via apps/desktop / apps/server,
// where Node's runtime fingerprint is accepted.
