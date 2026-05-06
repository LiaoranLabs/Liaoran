import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import * as transcriptService from "../services/transcript";

// 2e.2 — streaming run lifecycle. Worker creates an agent_task,
// spawns the Sandbox container, forwards each stdout line as an SSE
// event to the client, persists transcript + log to R2 + completes the
// agent_task on the final result line.
//
// Sandbox emits NDJSON: one `{kind:"event", type, ts}` per lifecycle
// event, then a final `{kind:"result", ...}` carrying the full
// transcript + usage. Worker forwards everything verbatim as SSE
// `data: <json>` frames, plus a synthetic `event: done` at the end.

type RunsEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
};

export const runsRouter = new Hono<{ Bindings: RunsEnv }>();

interface RunResult {
  kind: "result";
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

    const sandbox = getSandbox(c.env.Sandbox, `run-${agentTask.id}`);
    const r2 = c.env.liaoran_artifacts;
    const userId = user.id;
    const agentTaskId = agentTask.id;

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const sse = (frame: string) => controller.enqueue(encoder.encode(frame));
        sse(`data: {"kind":"start","agentTaskId":${JSON.stringify(agentTaskId)}}\n\n`);

        // Line-buffer stdout — chunks may not align on newline.
        let buf = "";
        let result: RunResult | null = null as RunResult | null;
        const onLine = (line: string) => {
          if (!line) return;
          // Forward verbatim as one SSE data frame.
          sse(`data: ${line}\n\n`);
          try {
            const parsed = JSON.parse(line);
            if (parsed && parsed.kind === "result") {
              result = parsed as RunResult;
            }
          } catch {
            // non-JSON line, already forwarded; ignore for parsing
          }
        };
        const drainBuffer = () => {
          let nl: number;
          // biome-ignore lint/suspicious/noAssignInExpressions: classic line splitter
          while ((nl = buf.indexOf("\n")) !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            onLine(line);
          }
        };

        try {
          const exec = await sandbox.exec("node /app/run-agent.mjs", {
            env: {
              OLLAMA_BASE_URL: "http://host.docker.internal:11434",
              MODEL:
                typeof body.model === "string"
                  ? body.model
                  : "qwen3.6:35b-a3b-nvfp4",
              PROMPT: body.prompt as string,
              SYSTEM_PROMPT:
                typeof body.systemPrompt === "string"
                  ? body.systemPrompt
                  : "You are a test agent. Reply briefly.",
            },
            stream: true,
            onOutput: (
              streamName: "stdout" | "stderr",
              data: string,
            ) => {
              if (streamName !== "stdout") return;
              buf += data;
              drainBuffer();
            },
          });
          if (buf.trim()) onLine(buf.trim());

          if (!exec.success || exec.exitCode !== 0) {
            const stderr = exec.stderr.trim().slice(0, 500);
            await agentTaskService.failAgentTask(
              db,
              agentTaskId,
              `exit ${exec.exitCode}: ${stderr}`,
            );
            sse(
              `event: done\ndata: ${JSON.stringify({ ok: false, agentTaskId, exitCode: exec.exitCode, stderr })}\n\n`,
            );
            controller.close();
            return;
          }

          if (!result || !result.ok) {
            await agentTaskService.failAgentTask(
              db,
              agentTaskId,
              result?.error ?? "agent reported failure",
            );
            sse(
              `event: done\ndata: ${JSON.stringify({ ok: false, agentTaskId, error: result?.error ?? "agent reported failure" })}\n\n`,
            );
            controller.close();
            return;
          }

          if (result.messages?.length) {
            await transcriptService.appendTranscript(
              r2,
              userId,
              agentTaskId,
              result.messages,
            );
          }
          if (result.events?.length) {
            await logService.appendLog(r2, userId, agentTaskId, result.events);
          }
          const summary = result.messages
            ? extractTextSummary(result.messages)
            : null;
          await agentTaskService.completeAgentTask(db, agentTaskId, {
            summary: summary ?? undefined,
            totalInputTokens: result.usage?.input ?? 0,
            totalOutputTokens: result.usage?.output ?? 0,
            totalCacheReadTokens: result.usage?.cacheRead ?? 0,
            totalCost: result.usage?.cost ?? 0,
            turnCount: result.usage?.turns ?? 0,
            modelId: result.modelId,
          });

          sse(
            `event: done\ndata: ${JSON.stringify({
              ok: true,
              agentTaskId,
              summary,
              usage: result.usage,
              messageCount: result.messages?.length ?? 0,
              eventCount: result.events?.length ?? 0,
            })}\n\n`,
          );
          controller.close();
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await agentTaskService.failAgentTask(
            db,
            agentTaskId,
            `sandbox error: ${msg}`,
          );
          sse(
            `event: done\ndata: ${JSON.stringify({ ok: false, agentTaskId, error: msg })}\n\n`,
          );
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        "x-accel-buffering": "no",
      },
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
