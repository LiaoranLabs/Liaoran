import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import * as transcriptService from "../services/transcript";

// Background driver: spawn the sandbox, capture its stdout once, parse
// the final {kind:"result"} line, persist transcript + log to R2 +
// complete the agent_task. Standalone module so 2e.3.next (Queues
// consumer) and 2f (resume) can share the same lifecycle code.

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

interface RunInput {
  agentTaskId: string;
  prompt: string;
  model?: string;
  systemPrompt?: string;
  /**
   * Prior messages to pre-load into agent.state.messages before
   * prompting. Supplied by the worker after reading the prior run's
   * transcript from R2. JSON-encoded into the sandbox's RESUME_MESSAGES
   * env var; capped at ~64KB by sandbox env limits — long transcripts
   * would fall back to a writeFile pattern (not yet needed).
   */
  resumeMessages?: unknown[];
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

export async function executeRun(
  ns: DurableObjectNamespace<Sandbox>,
  r2: R2Bucket,
  // biome-ignore lint/suspicious/noExplicitAny: per-user db
  db: any,
  userId: string,
  input: RunInput,
): Promise<void> {
  const sandbox = getSandbox(ns, `run-${input.agentTaskId}`);

  let result: RunResult | null = null as RunResult | null;
  let buf = "";

  const drain = (force: boolean) => {
    let nl: number;
    // biome-ignore lint/suspicious/noAssignInExpressions: classic line splitter
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && parsed.kind === "result") {
          result = parsed as RunResult;
        }
      } catch {
        // ignore malformed lines
      }
    }
    if (force && buf.trim()) {
      try {
        const parsed = JSON.parse(buf.trim());
        if (parsed && parsed.kind === "result") {
          result = parsed as RunResult;
        }
      } catch {
        // ignore
      }
      buf = "";
    }
  };

  let exec: Awaited<ReturnType<typeof sandbox.exec>>;
  try {
    const env: Record<string, string> = {
      OLLAMA_BASE_URL: "http://host.docker.internal:11434",
      MODEL: input.model ?? "qwen3.6:35b-a3b-nvfp4",
      PROMPT: input.prompt,
      SYSTEM_PROMPT:
        input.systemPrompt ?? "You are a test agent. Reply briefly.",
    };
    if (input.resumeMessages?.length) {
      env.RESUME_MESSAGES = JSON.stringify(input.resumeMessages);
    }

    exec = await sandbox.exec("node /app/run-agent.mjs", {
      env,
      stream: true,
      onOutput: (streamName: "stdout" | "stderr", data: string) => {
        if (streamName !== "stdout") return;
        buf += data;
        drain(false);
      },
    });
    drain(true);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await agentTaskService.failAgentTask(
      db,
      input.agentTaskId,
      `sandbox error: ${msg}`,
    );
    return;
  }

  if (!exec.success || exec.exitCode !== 0) {
    await agentTaskService.failAgentTask(
      db,
      input.agentTaskId,
      `exit ${exec.exitCode}: ${exec.stderr.trim().slice(0, 500)}`,
    );
    return;
  }

  if (!result || !result.ok) {
    await agentTaskService.failAgentTask(
      db,
      input.agentTaskId,
      result?.error ?? "agent reported failure",
    );
    return;
  }

  if (result.messages?.length) {
    await transcriptService.appendTranscript(
      r2,
      userId,
      input.agentTaskId,
      result.messages,
    );
  }
  if (result.events?.length) {
    await logService.appendLog(r2, userId, input.agentTaskId, result.events);
  }

  const summary = result.messages
    ? extractTextSummary(result.messages)
    : null;
  await agentTaskService.completeAgentTask(db, input.agentTaskId, {
    summary: summary ?? undefined,
    totalInputTokens: result.usage?.input ?? 0,
    totalOutputTokens: result.usage?.output ?? 0,
    totalCacheReadTokens: result.usage?.cacheRead ?? 0,
    totalCost: result.usage?.cost ?? 0,
    turnCount: result.usage?.turns ?? 0,
    modelId: result.modelId,
  });
}
