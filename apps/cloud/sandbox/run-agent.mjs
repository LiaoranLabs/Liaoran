// 2e.1 — full run output: messages, events, token usage. The worker
// captures stdout once when sandbox.exec completes and feeds the
// payload into transcript + log + agent_task services.
//
// Streaming variant comes in 2e.2; for now the worker waits for
// completion and writes everything in one batch.

import { Agent } from "@mariozechner/pi-agent-core";
import { streamSimpleOpenAICompletions } from "@mariozechner/pi-ai";

const baseUrl =
  process.env.OLLAMA_BASE_URL ?? "http://host.docker.internal:11434";
const modelId = process.env.MODEL ?? "qwen3.6:35b-a3b-nvfp4";
const prompt = process.env.PROMPT ?? "Reply with one word.";
const systemPrompt =
  process.env.SYSTEM_PROMPT ?? "You are a test agent. Reply briefly.";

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

const events = [];

const agent = new Agent({
  initialState: {
    systemPrompt,
    model,
    tools: [],
  },
  streamFn: streamSimpleOpenAICompletions,
  getApiKey: async () => "ollama",
});

agent.subscribe((event) => {
  // Slim per-event payload — full event objects are huge and
  // mostly redundant with the messages array. 2e.2 will choose
  // exactly which fields to persist; for now type + timestamp.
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
