import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import * as transcriptService from "../services/transcript";

// 2e.1 dispatch: sync HTTP-triggered run. Worker creates an agent_task,
// spawns the Sandbox container, captures stdout in one batch, persists
// transcript + logs to R2, marks the agent_task done. No queue, no DO,
// no streaming yet — those come in 2e.2/2e.3.

type RunsEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
};

export const runsRouter = new Hono<{ Bindings: RunsEnv }>();

interface RunOutput {
  ok: boolean;
  modelId?: string;
  messages?: unknown[];
  events?: unknown[];
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cost: number;
    turns: number;
  };
  error?: string;
}

function extractTextSummary(messages: unknown[]): string | null {
  // Last assistant text content, joined.
  const last = messages
    .slice()
    .reverse()
    .find(
      (m): m is { role: string; content: unknown[] } =>
        typeof m === "object" &&
        m !== null &&
        "role" in m &&
        (m as { role: unknown }).role === "assistant",
    );
  if (!last || !Array.isArray(last.content)) return null;
  const text = last.content
    .filter(
      (c): c is { type: string; text?: string } =>
        typeof c === "object" &&
        c !== null &&
        "type" in c &&
        (c as { type: unknown }).type === "text",
    )
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();
  return text.length > 0 ? text : null;
}

runsRouter.post("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const body = await c.req
      .json<{
        agentId?: unknown;
        prompt?: unknown;
        model?: unknown;
        systemPrompt?: unknown;
        taskId?: unknown;
        kind?: unknown;
      }>()
      .catch(() => ({}) as Record<string, never>);

    if (typeof body.agentId !== "string" || typeof body.prompt !== "string") {
      return c.json(
        { error: "agentId (string) and prompt (string) required" },
        400,
      );
    }

    const agentTask = await agentTaskService.createAgentTask(db, {
      agentId: body.agentId,
      taskId: typeof body.taskId === "string" ? body.taskId : null,
      kind: typeof body.kind === "string" ? body.kind : "execution",
    });
    if (!agentTask) {
      return c.json({ error: "createAgentTask: insert returned no row" }, 500);
    }

    // Sandbox IDs are capped at 63 chars; agent_task.id is a uuid (36)
    // which is unique enough on its own.
    const sandbox = getSandbox(c.env.Sandbox, `run-${agentTask.id}`);

    let exec: Awaited<ReturnType<typeof sandbox.exec>>;
    try {
      exec = await sandbox.exec("node /app/run-agent.mjs", {
        env: {
          OLLAMA_BASE_URL: "http://host.docker.internal:11434",
          MODEL:
            typeof body.model === "string"
              ? body.model
              : "qwen3.6:35b-a3b-nvfp4",
          PROMPT: body.prompt,
          SYSTEM_PROMPT:
            typeof body.systemPrompt === "string"
              ? body.systemPrompt
              : "You are a test agent. Reply briefly.",
        },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await agentTaskService.failAgentTask(db, agentTask.id, `sandbox: ${msg}`);
      return c.json(
        { error: `sandbox spawn failed: ${msg}`, agentTaskId: agentTask.id },
        500,
      );
    }

    if (!exec.success || exec.exitCode !== 0) {
      await agentTaskService.failAgentTask(
        db,
        agentTask.id,
        `exit ${exec.exitCode}: ${exec.stderr.trim().slice(0, 500)}`,
      );
      return c.json(
        {
          error: "sandbox exited non-zero",
          exitCode: exec.exitCode,
          stderr: exec.stderr,
          agentTaskId: agentTask.id,
        },
        500,
      );
    }

    let parsed: RunOutput;
    try {
      parsed = JSON.parse(exec.stdout) as RunOutput;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await agentTaskService.failAgentTask(
        db,
        agentTask.id,
        `bad sandbox stdout: ${msg}`,
      );
      return c.json(
        { error: "sandbox stdout not JSON", stdout: exec.stdout, agentTaskId: agentTask.id },
        500,
      );
    }

    if (!parsed.ok) {
      await agentTaskService.failAgentTask(
        db,
        agentTask.id,
        parsed.error ?? "agent reported failure",
      );
      return c.json(
        { error: parsed.error ?? "agent failed", agentTaskId: agentTask.id },
        500,
      );
    }

    if (parsed.messages?.length) {
      await transcriptService.appendTranscript(
        c.env.liaoran_artifacts,
        user.id,
        agentTask.id,
        parsed.messages,
      );
    }
    if (parsed.events?.length) {
      await logService.appendLog(
        c.env.liaoran_artifacts,
        user.id,
        agentTask.id,
        parsed.events,
      );
    }

    const summary = parsed.messages
      ? extractTextSummary(parsed.messages)
      : null;
    await agentTaskService.completeAgentTask(db, agentTask.id, {
      summary: summary ?? undefined,
      totalInputTokens: parsed.usage?.input ?? 0,
      totalOutputTokens: parsed.usage?.output ?? 0,
      totalCacheReadTokens: parsed.usage?.cacheRead ?? 0,
      totalCost: parsed.usage?.cost ?? 0,
      turnCount: parsed.usage?.turns ?? 0,
      modelId: parsed.modelId,
    });

    return c.json({
      ok: true,
      agentTaskId: agentTask.id,
      summary,
      usage: parsed.usage,
      messageCount: parsed.messages?.length ?? 0,
      eventCount: parsed.events?.length ?? 0,
    });
  }),
);

runsRouter.get("/:agentTaskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const transcript = await transcriptService.readTranscript(
      c.env.liaoran_artifacts,
      user.id,
      agentTaskId,
    );
    const logs = await logService.readLogs(
      c.env.liaoran_artifacts,
      user.id,
      agentTaskId,
    );
    return c.json({ agentTask: row, transcript, logs });
  }),
);
