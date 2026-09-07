import { getAgentByName } from "agents";
import { generateText } from "ai";
import { Hono } from "hono";
import type { UserWorkspace } from "../agent/user-workspace";
import {
  listModels,
  requireDispatchBinding,
  serverConfiguredModel,
} from "../lib/ai-providers";
import {
  assertCanStartAi,
  normalizeGenerateTextUsage,
  settleAgentTaskUsage,
} from "../lib/billing/ai-usage";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { log } from "../lib/log";
import { type RouteEnv, withAuthedTenantDb } from "../lib/with-auth";
import * as agentTaskService from "../services/agent-task";

export const aiRouter = new Hono<{ Bindings: RouteEnv }>();

const PROVIDER_CONFIG_MANAGED_RESPONSE = {
  error: "AI providers are configured by the deployment",
  code: "provider_config_managed",
} as const;

aiRouter.get("/providers/:provider/models", (c) =>
  withAuthedTenantDb(c, async (_user, _db) => {
    const provider = c.req.param("provider");
    const selected = requireDispatchBinding(c.env);
    if (!selected.ok) return c.json(selected.body, selected.status);
    if (selected.provider !== provider) {
      return c.json(PROVIDER_CONFIG_MANAGED_RESPONSE, 403);
    }
    try {
      const models = await listModels(provider, c.env);
      return c.json(models);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 500);
    }
  }),
);

aiRouter.post("/test-model", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const selected = requireDispatchBinding(c.env);
    if (!selected.ok) return c.json(selected.body, selected.status);

    let agentTaskId: string | null = null;
    try {
      const model = serverConfiguredModel(c.env);
      await assertCanStartAi(c.env, user.id, db);
      const row = await agentTaskService.createAgentTask(db, {
        agentId: "system",
        taskId: null,
        kind: "provider-test",
      });
      if (!row) {
        return c.json(
          { ok: false, error: "createAgentTask: insert returned no row" },
          500,
        );
      }
      agentTaskId = row.id;
      await agentTaskService.markAgentTaskRunning(db, row.id);

      const result = await generateText({
        model,
        system: "respond with exactly: pong",
        prompt: "ping",
      });
      const usage = normalizeGenerateTextUsage(result);
      if (usage) {
        await agentTaskService.addAgentTaskUsage(db, row.id, usage);
      }
      const trimmed = result.text.trim();
      if (!trimmed) {
        await agentTaskService.failAgentTask(
          db,
          row.id,
          "Model returned empty response — check your API key.",
        );
        if (usage) {
          await settleAgentTaskUsage({
            env: c.env,
            userId: user.id,
            db,
            agentTaskId: row.id,
          });
        }
        log.warn("ai", "model test empty response", {
          provider: selected.provider,
          model: selected.model,
          hint: "auth may have failed",
        });
        return c.json({
          ok: false,
          error: "Model returned empty response — check your API key.",
        });
      }
      await agentTaskService.completeAgentTask(db, row.id, {
        summary: trimmed,
      });
      if (usage) {
        await settleAgentTaskUsage({
          env: c.env,
          userId: user.id,
          db,
          agentTaskId: row.id,
        });
      }
      log.info("ai", "model test ok", {
        provider: selected.provider,
        model: selected.model,
        response: trimmed,
      });
      return c.json({ ok: true, response: trimmed });
    } catch (err) {
      if (err instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(err);
        return c.json(response.body, response.status);
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (agentTaskId) {
        await agentTaskService
          .failAgentTask(db, agentTaskId, msg)
          .catch((failErr) => {
            log.warn("ai", "model test ledger fail mark failed", {
              agentTaskId,
              error:
                failErr instanceof Error ? failErr.message : String(failErr),
            });
          });
      }
      log.warn("ai", "model test failed", {
        provider: selected.provider,
        model: selected.model,
        error: msg,
      });
      return c.json({ ok: false, error: msg });
    }
  }),
);

aiRouter.get("/mcp-servers", (c) =>
  withAuthedTenantDb(c, async (user, _db) => {
    const stub = (await getAgentByName(
      c.env.UserWorkspace,
      user.id,
    )) as unknown as UserWorkspace;
    return c.json(await stub.getUserMcpState());
  }),
);

aiRouter.post("/mcp-servers", (c) =>
  withAuthedTenantDb(c, async (user, _db) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      url?: string;
      headers?: Array<{ name?: string; value?: string }>;
      transportType?: "auto" | "sse" | "streamable-http";
    };
    if (!body.name?.trim() || !body.url?.trim()) {
      return c.json({ error: "name and url are required" }, 400);
    }
    if (body.headers && body.headers.length > 20) {
      return c.json({ error: "too many MCP headers" }, 400);
    }
    try {
      await assertCanUseBillingFeature({
        env: c.env,
        postgres: c.env.HYPERDRIVE,
        userId: user.id,
        feature: "mcpAccess",
      });
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }

    const stub = (await getAgentByName(
      c.env.UserWorkspace,
      user.id,
    )) as unknown as UserWorkspace;
    try {
      const result = await stub.connectMcpServer({
        name: body.name,
        url: body.url,
        callbackHost: new URL(c.req.url).origin,
        headers: (body.headers ?? []).map((header) => ({
          name: header.name ?? "",
          value: header.value ?? "",
        })),
        transportType: body.transportType,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  }),
);

aiRouter.post("/mcp-servers/:id/refresh", (c) =>
  withAuthedTenantDb(c, async (user, _db) => {
    const stub = (await getAgentByName(
      c.env.UserWorkspace,
      user.id,
    )) as unknown as UserWorkspace;
    const result = await stub.refreshMcpServer(c.req.param("id"));
    return c.json(result, result.ok ? 200 : 404);
  }),
);

aiRouter.delete("/mcp-servers/:id", (c) =>
  withAuthedTenantDb(c, async (user, _db) => {
    const stub = (await getAgentByName(
      c.env.UserWorkspace,
      user.id,
    )) as unknown as UserWorkspace;
    return c.json(await stub.removeUserMcpServer(c.req.param("id")));
  }),
);

aiRouter.get("/provider-settings", (c) =>
  withAuthedTenantDb(c, async (_user, _db) => {
    return c.json({});
  }),
);

aiRouter.put("/provider-settings/:provider", (c) =>
  withAuthedTenantDb(c, async (_user, _db) => {
    return c.json(PROVIDER_CONFIG_MANAGED_RESPONSE, 403);
  }),
);

aiRouter.delete("/provider-settings/:provider", (c) =>
  withAuthedTenantDb(c, async (_user, _db) => {
    return c.json(PROVIDER_CONFIG_MANAGED_RESPONSE, 403);
  }),
);
