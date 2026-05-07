/**
 * Run driver — orchestrates one agent_task end-to-end inside the worker.
 *
 * Architecture:
 *   1. Pull the project workspace tarball from R2 into the per-run
 *      sandbox (only when projectId is set).
 *   2. Build a pi-agent-core Agent in the worker. Tools (DB-bound and
 *      sandbox-bound) come from buildAgentTools(); the agent loop runs
 *      here, no callbacks back from the sandbox.
 *   3. After the run, push the (possibly modified) workspace tarball
 *      back to R2 and persist transcript + log to R2.
 *   4. Mark the agent_task completed (or failed) in D1.
 *
 * The previous shape (sandbox runs node /app/run-agent.mjs which talks
 * to an LLM and shells back stdout) is gone. The sandbox is now used
 * only for shell/file primitives via @cloudflare/sandbox.
 */
import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type StreamFn,
} from "@mariozechner/pi-agent-core";
import {
  streamSimpleOpenAICompletions,
  type AssistantMessage,
  type Model,
  type Message,
} from "@mariozechner/pi-ai";
import { buildAgentTools } from "./agent-tools";
import { broadcastToUser } from "./broadcast";
import { readProviderSettings } from "../services/provider-settings";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import * as transcriptService from "../services/transcript";
import * as workspaceService from "../services/workspace";
import type { UserRoom } from "../user-room";

interface RunInput {
  agentTaskId: string;
  prompt: string;
  /** Override the agent's bound model id. Optional. */
  model?: string;
  /** Override the agent's bound systemPrompt. Optional. */
  systemPrompt?: string;
  /**
   * Prior messages to pre-load into agent.state.messages before
   * prompting. Supplied by the caller after reading the prior run's
   * transcript from R2.
   */
  resumeMessages?: unknown[];
  /**
   * Project workspace. When set, the worker pulls
   * workspaces/{userId}/{projectId}.tar.gz from R2 into the sandbox
   * before the run, and pushes it back after.
   */
  projectId?: string;
}

interface RunEnv {
  UserRoom: DurableObjectNamespace<UserRoom>;
  /** Required for the workers-ai provider; passed through to baseUrl. */
  CF_ACCOUNT_ID?: string;
  /** Required for the workers-ai provider; sent as the bearer token. */
  CF_API_TOKEN?: string;
}

function extractTextSummary(messages: AgentMessage[]): string | null {
  const last = messages
    .slice()
    .reverse()
    .find(
      (m): m is AssistantMessage => (m as { role?: string }).role === "assistant",
    );
  if (!last || !Array.isArray(last.content)) return null;
  const text = last.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();
  return text.length > 0 ? text : null;
}

function aggregateUsage(messages: AgentMessage[]) {
  return messages.reduce(
    (acc, m) => {
      if ((m as { role?: string }).role !== "assistant") return acc;
      const usage = (m as AssistantMessage).usage;
      if (!usage) return acc;
      acc.input += usage.input ?? 0;
      acc.output += usage.output ?? 0;
      acc.cacheRead += usage.cacheRead ?? 0;
      acc.cost += usage.cost?.total ?? 0;
      acc.turns += 1;
      return acc;
    },
    { input: 0, output: 0, cacheRead: 0, cost: 0, turns: 0 },
  );
}

interface BotConfig {
  provider?: string;
  model?: string;
  systemPrompt?: string;
  ollamaBaseUrl?: string;
  tools?: string[];
}

/**
 * Build the pi-ai Model object from the agent's botConfig. Wired
 * providers: workers-ai (default for new agents), ollama (local dev).
 * Other api-key providers (claude/openai/openrouter) take the same
 * openai-completions path with their own baseUrl + apiKey from the
 * per-user provider-settings row.
 */
function resolveModel(
  botConfig: BotConfig,
  ollamaFallbackBaseUrl: string,
  env: RunEnv,
): Model<"openai-completions"> {
  const provider = botConfig.provider ?? "workers-ai";
  const modelId =
    botConfig.model ?? "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

  let baseUrl: string;
  if (provider === "workers-ai") {
    if (!env.CF_ACCOUNT_ID) {
      throw new Error("workers-ai requires CF_ACCOUNT_ID env var");
    }
    baseUrl = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/v1`;
  } else if (provider === "ollama") {
    const ollamaBase = botConfig.ollamaBaseUrl ?? ollamaFallbackBaseUrl;
    baseUrl = `${ollamaBase.replace(/\/$/, "")}/v1`;
  } else {
    // openai/claude/openrouter take baseUrl from pi-ai's defaults via the
    // openai-completions adapter; the apiKey is read in resolveApiKey.
    baseUrl = botConfig.ollamaBaseUrl ?? ollamaFallbackBaseUrl;
  }

  return {
    id: modelId,
    name: modelId,
    api: "openai-completions",
    provider: provider as Model<"openai-completions">["provider"],
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: provider === "workers-ai" ? 128_000 : 32_768,
    maxTokens: 4_096,
  };
}

async function resolveApiKey(
  // biome-ignore lint/suspicious/noExplicitAny: per-user db
  db: any,
  provider: string,
  env: RunEnv,
): Promise<string> {
  if (provider === "workers-ai") return env.CF_API_TOKEN ?? "";
  if (provider === "ollama") return "ollama";
  const settings = await readProviderSettings(db);
  return settings[provider]?.apiKey ?? "";
}

async function pullWorkspaceToSandbox(
  sandbox: ReturnType<typeof getSandbox<Sandbox>>,
  r2: R2Bucket,
  userId: string,
  projectId: string,
  agentTaskId: string,
): Promise<void> {
  const debugPullKey = `debug/ws-pull/${agentTaskId}.txt`;
  try {
    const obj = await workspaceService.readWorkspaceTar(r2, userId, projectId);
    if (!obj) {
      await r2.put(debugPullKey, "no prior workspace");
      return;
    }
    const buf = await obj.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binaryString = "";
    for (let i = 0; i < bytes.length; i++) {
      binaryString += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binaryString);
    await sandbox.writeFile("/tmp/ws.tar.gz", base64, { encoding: "base64" });
    await sandbox.exec("mkdir -p /workspace && tar xzf /tmp/ws.tar.gz -C /workspace");
    await r2.put(debugPullKey, `ok ${bytes.byteLength} bytes`);
  } catch (e) {
    await r2.put(
      debugPullKey,
      e instanceof Error
        ? `${e.name}: ${e.message}\n${e.stack ?? ""}`
        : String(e),
    );
  }
}

async function pushWorkspaceFromSandbox(
  sandbox: ReturnType<typeof getSandbox<Sandbox>>,
  r2: R2Bucket,
  userId: string,
  projectId: string,
  agentTaskId: string,
): Promise<void> {
  const debugKey = `debug/ws-push/${agentTaskId}.txt`;
  try {
    await sandbox.exec("tar czf /tmp/ws-out.tar.gz -C /workspace .");
    const result = await sandbox.readFile("/tmp/ws-out.tar.gz", {
      encoding: "base64",
    });
    const binary = atob(result.content);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    await workspaceService.writeWorkspaceTar(r2, userId, projectId, bytes);
    await r2.put(debugKey, `ok ${bytes.byteLength} bytes`);
  } catch (e) {
    await r2.put(
      debugKey,
      e instanceof Error
        ? `${e.name}: ${e.message}\n${e.stack ?? ""}`
        : String(e),
    );
  }
}

/**
 * Run a single agent_task to completion. Updates the row + persists
 * artifacts; never throws (failures are recorded as failAgentTask).
 *
 * Caller is expected to invoke via ctx.waitUntil so the worker stays
 * alive past the response. Note: the ~30s additional Worker lifetime
 * cap still applies; the AgentRun DO refactor lifts that later.
 */
export async function executeRun(
  ns: DurableObjectNamespace<Sandbox>,
  r2: R2Bucket,
  // biome-ignore lint/suspicious/noExplicitAny: per-user db
  db: any,
  userId: string,
  input: RunInput,
  env: RunEnv,
): Promise<void> {
  const sandbox = getSandbox(ns, `run-${input.agentTaskId}`);

  const agentTask = (await agentTaskService.getAgentTask(
    db,
    input.agentTaskId,
  )) as
    | {
        id: string;
        agentId: string;
        taskId?: string | null;
        kind?: string;
      }
    | null;
  if (!agentTask) return;

  const agent = await agentService.getAgent(db, agentTask.agentId);
  if (!agent) {
    await agentTaskService.failAgentTask(
      db,
      input.agentTaskId,
      `agent ${agentTask.agentId} not found`,
    );
    return;
  }
  const botConfig: BotConfig = (agent.botConfig as BotConfig | null) ?? {};

  const workspaceDir = input.projectId ? "/workspace" : "/tmp";

  // Workspace pre-flight (project runs only).
  if (input.projectId) {
    await pullWorkspaceToSandbox(
      sandbox,
      r2,
      userId,
      input.projectId,
      input.agentTaskId,
    );
  } else {
    try {
      await sandbox.exec(`mkdir -p ${workspaceDir}`);
    } catch {
      // sandbox may not be warm yet; the first sandbox.exec below will
      // surface a clearer error if the box is unreachable.
    }
  }

  // Resolve model + api key. modelOverride wins over botConfig.
  const provider = botConfig.provider ?? "ollama";
  const ollamaFallback =
    botConfig.ollamaBaseUrl ?? "http://host.docker.internal:11434";
  const modelOverride = input.model
    ? { ...botConfig, model: input.model }
    : botConfig;
  const model = resolveModel(modelOverride, ollamaFallback, env);
  const apiKey = await resolveApiKey(db, provider, env);

  // Build tools bound to this run's context.
  const tools = buildAgentTools(
    {
      db,
      sandbox,
      userId,
      agentId: agentTask.agentId,
      agentTaskId: input.agentTaskId,
      taskId: agentTask.taskId ?? undefined,
      agentTaskKind: agentTask.kind,
      projectId: input.projectId,
      workspaceDir,
      broadcast: (event) => broadcastToUser(env.UserRoom, userId, event),
    },
    botConfig.tools,
  );

  const piAgent = new Agent({
    initialState: {
      systemPrompt:
        input.systemPrompt ??
        botConfig.systemPrompt ??
        "You are a helpful assistant.",
      model,
      tools,
      messages: Array.isArray(input.resumeMessages)
        ? (input.resumeMessages as AgentMessage[])
        : [],
    },
    streamFn: streamSimpleOpenAICompletions as StreamFn,
    getApiKey: async () => apiKey,
  });

  // AgentStepLog shape that apps/web's terminal + log store consume.
  // Keep the field set in lockstep with packages/shared/src/ws-types.ts
  // (`agent.log` payload).
  interface StepLog {
    step: number;
    type: string;
    toolName?: string;
    args?: Record<string, unknown>;
    result?: string;
    text?: string;
    timestamp: string;
  }

  const events: StepLog[] = [];
  let stepCounter = 0;

  function extractAssistantText(message: AgentMessage): string {
    if ((message as { role?: string }).role !== "assistant") return "";
    const content = (message as AssistantMessage).content;
    if (!Array.isArray(content)) return "";
    return content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n")
      .trim();
  }

  piAgent.subscribe((event: AgentEvent) => {
    let log: StepLog | null = null;
    const base = { step: stepCounter, timestamp: new Date().toISOString() };

    switch (event.type) {
      case "tool_execution_start":
        log = {
          ...base,
          type: event.type,
          toolName: event.toolName,
          args:
            typeof event.args === "object" && event.args !== null
              ? (event.args as Record<string, unknown>)
              : { value: event.args },
        };
        break;
      case "tool_execution_end": {
        const result = event.result;
        const resultText =
          typeof result === "string"
            ? result
            : (() => {
                try {
                  return JSON.stringify(result);
                } catch {
                  return String(result);
                }
              })();
        log = {
          ...base,
          type: event.type,
          toolName: event.toolName,
          result: resultText,
        };
        break;
      }
      case "message_end": {
        const text = extractAssistantText(event.message);
        if (text) log = { ...base, type: event.type, text };
        else log = { ...base, type: event.type };
        break;
      }
      default:
        log = { ...base, type: event.type };
    }

    if (!log) return;
    stepCounter++;
    events.push(log);

    // Fire-and-forget live broadcast so apps/web's terminal renders the
    // event within ~ms instead of waiting for the next /agents/tasks/:id
    // poll. UserRoom.fetch is internal — failures are silent (broadcastToUser
    // already swallows them).
    void broadcastToUser(env.UserRoom, userId, {
      type: "agent.log",
      agentTaskId: input.agentTaskId,
      taskId: agentTask.taskId ?? "",
      agentId: agentTask.agentId,
      log,
    });
  });

  try {
    await piAgent.prompt(input.prompt);
    await piAgent.waitForIdle();
  } catch (e) {
    const messages = piAgent.state.messages;
    if (messages.length > 0) {
      await transcriptService.appendTranscript(
        r2,
        userId,
        input.agentTaskId,
        messages as unknown[],
      );
    }
    if (events.length > 0) {
      await logService.appendLog(r2, userId, input.agentTaskId, events);
    }
    if (input.projectId) {
      await pushWorkspaceFromSandbox(
        sandbox,
        r2,
        userId,
        input.projectId,
        input.agentTaskId,
      );
    }
    await agentTaskService.failAgentTask(
      db,
      input.agentTaskId,
      e instanceof Error ? e.message : String(e),
    );
    return;
  }

  // Persist transcript + log.
  const messages = piAgent.state.messages;
  if (messages.length > 0) {
    await transcriptService.appendTranscript(
      r2,
      userId,
      input.agentTaskId,
      messages as unknown[],
    );
  }
  if (events.length > 0) {
    await logService.appendLog(r2, userId, input.agentTaskId, events);
  }

  // Workspace post-flight (project runs only).
  if (input.projectId) {
    await pushWorkspaceFromSandbox(
      sandbox,
      r2,
      userId,
      input.projectId,
      input.agentTaskId,
    );
  }

  const summary = extractTextSummary(messages);
  const usage = aggregateUsage(messages);
  await agentTaskService.completeAgentTask(db, input.agentTaskId, {
    summary: summary ?? undefined,
    totalInputTokens: usage.input,
    totalOutputTokens: usage.output,
    totalCacheReadTokens: usage.cacheRead,
    totalCost: usage.cost,
    turnCount: usage.turns,
    modelId: model.id,
  });
}

// Message is re-exported only so callers don't have to chase pi-ai for
// the (transcript) message shape.
export type { Message };
