// 2e.1 → 2d.3 — pi-agent-core run inside the Sandbox container, now
// with a shell tool. Execution stays inside the same container so the
// sandbox itself is the isolation boundary; no callbacks back to the
// worker for tool execution.
//
// Out of scope: execute_code, web_fetch, file ops (later in 2d.3 or
// when actually needed), tool-result streaming, multi-turn steering.

import { execSync } from "node:child_process";
import { Agent } from "@mariozechner/pi-agent-core";
import { streamSimpleOpenAICompletions } from "@mariozechner/pi-ai";
import { Type } from "@sinclair/typebox";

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

// Minimal shell tool — no workspace resolution, no safety patterns
// beyond what the sandbox container already provides. Stdout capped at
// 32 KB so a runaway command can't blow the response.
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

const agent = new Agent({
  initialState: {
    systemPrompt,
    model,
    tools: [shellTool],
  },
  streamFn: streamSimpleOpenAICompletions,
  getApiKey: async () => "ollama",
});

agent.subscribe((event) => {
  events.push({ type: event.type, ts: Date.now() });
});

try {
  await agent.prompt(prompt);
  await agent.waitForIdle();
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      events,
      messages: agent.state.messages ?? [],
    }),
  );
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

console.log(
  JSON.stringify({
    ok: true,
    modelId: model.id,
    messages,
    events,
    usage,
  }),
);
