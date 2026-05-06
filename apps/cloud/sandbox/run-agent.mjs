// 2e.2 — streaming output. One NDJSON line per lifecycle event, then
// a final `{kind:"result", ...}` line carrying the full transcript +
// usage for the worker to persist. The worker reads stdout via the
// sandbox SDK's onStdout callback and forwards each line as an SSE
// event to the client.
//
// Out of scope (later): execute_code, web_fetch, file ops, multi-turn
// steering, tool-result streaming subevents.

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Agent } from "@mariozechner/pi-agent-core";
import { streamSimpleOpenAICompletions } from "@mariozechner/pi-ai";
import { Type } from "@sinclair/typebox";

// Workspace bookend: when the worker has pre-staged a tarball at
// /tmp/ws.tar.gz, extract it into /workspace before the agent runs.
// On exit, tar /workspace back to /tmp/ws-out.tar.gz so the worker
// can push to R2. Missing /tmp/ws.tar.gz = empty fresh workspace.
const workspaceDir = process.env.WORKSPACE_DIR ?? "/workspace";
execSync(`mkdir -p ${workspaceDir}`);
if (existsSync("/tmp/ws.tar.gz")) {
  try {
    execSync(`tar xzf /tmp/ws.tar.gz -C ${workspaceDir}`);
  } catch (e) {
    process.stderr.write(
      `workspace extract failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
  }
}

const baseUrl =
  process.env.OLLAMA_BASE_URL ?? "http://host.docker.internal:11434";
const modelId = process.env.MODEL ?? "qwen3.6:35b-a3b-nvfp4";
const prompt = process.env.PROMPT ?? "List the files in /app.";
const systemPrompt =
  process.env.SYSTEM_PROMPT ??
  "You are a test agent. You have a `shell` tool you can call to run commands. Use it when asked to inspect the system; otherwise reply directly.";

const model = {
  id: modelId,
  name: modelId,
  api: "openai-completions",
  provider: "ollama",
  baseUrl: `${baseUrl}/v1`,
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

// One JSON object per line; `kind` discriminates between lifecycle
// events and the final result.
function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const shellTool = {
  name: "shell",
  label: "Run shell command",
  description:
    "Execute a shell command in the sandbox and return its stdout. Times out after 30s.",
  parameters: Type.Object({
    command: Type.String({ description: "Shell command to execute" }),
  }),
  execute: async (_toolCallId, { command }) => {
    try {
      const stdout = execSync(command, {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 32 * 1024,
        shell: "/bin/bash",
        cwd: workspaceDir,
      });
      return {
        content: [{ type: "text", text: stdout || "(no output)" }],
        details: { command, exitCode: 0 },
      };
    } catch (e) {
      const stdout = typeof e?.stdout === "string" ? e.stdout : "";
      const stderr = typeof e?.stderr === "string" ? e.stderr : "";
      const message = e?.message ?? String(e);
      return {
        content: [
          {
            type: "text",
            text: `command failed: ${message}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
          },
        ],
        details: {
          command,
          exitCode: typeof e?.status === "number" ? e.status : -1,
        },
      };
    }
  },
};

const events = [];

// 2f resume: when RESUME_MESSAGES is set, load the prior transcript
// into agent.state.messages before prompting. agent.prompt() appends a
// new user message and runs from there, so the prior context flows in.
//
// Capped at env-var-friendly size by the worker; large transcripts
// would fall back to a writeFile + RESUME_FILE pattern (not yet
// needed).
let resumeMessages = null;
if (process.env.RESUME_MESSAGES) {
  try {
    resumeMessages = JSON.parse(process.env.RESUME_MESSAGES);
  } catch (e) {
    process.stdout.write(
      `${JSON.stringify({ kind: "result", ok: false, error: `bad RESUME_MESSAGES: ${e instanceof Error ? e.message : String(e)}` })}\n`,
    );
    process.exit(1);
  }
}

const agent = new Agent({
  initialState: {
    systemPrompt,
    model,
    tools: [shellTool],
    messages: Array.isArray(resumeMessages) ? resumeMessages : [],
  },
  streamFn: streamSimpleOpenAICompletions,
  getApiKey: async () => "ollama",
});

agent.subscribe((event) => {
  const slim = { kind: "event", type: event.type, ts: Date.now() };
  events.push(slim);
  emit(slim);
});

try {
  await agent.prompt(prompt);
  await agent.waitForIdle();
} catch (e) {
  emit({
    kind: "result",
    ok: false,
    error: e instanceof Error ? e.message : String(e),
    events,
    messages: agent.state.messages ?? [],
  });
  process.exit(1);
}

const messages = agent.state.messages;
const usage = messages.reduce(
  (acc, m) => {
    if (m.role !== "assistant" || !m.usage) return acc;
    acc.input += m.usage.input ?? 0;
    acc.output += m.usage.output ?? 0;
    acc.cacheRead += m.usage.cacheRead ?? 0;
    acc.cost += m.usage.cost?.total ?? 0;
    acc.turns += 1;
    return acc;
  },
  { input: 0, output: 0, cacheRead: 0, cost: 0, turns: 0 },
);

// Tar workspace for the worker to push to R2. Empty workspace still
// produces a (small) tarball; worker uploads regardless.
try {
  execSync(`tar czf /tmp/ws-out.tar.gz -C ${workspaceDir} .`);
} catch (e) {
  process.stderr.write(
    `workspace tar failed: ${e instanceof Error ? e.message : String(e)}\n`,
  );
}

emit({
  kind: "result",
  ok: true,
  modelId: model.id,
  messages,
  events,
  usage,
});
