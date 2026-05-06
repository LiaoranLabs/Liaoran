// 2d.2 spike: prove pi-agent-core's Agent loop works inside the
// CF Sandbox container. Wired against Ollama via pi-ai's OpenAI
// completions provider (Ollama serves an OpenAI-compatible API at /v1).
//
// Out of scope (saved for 2d.3): tools, multi-turn steering, transcript
// persistence, hooks emission.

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

const eventTypes = [];

const agent = new Agent({
  initialState: {
    systemPrompt,
    model,
    tools: [],
  },
  streamFn: streamSimpleOpenAICompletions,
  // Ollama doesn't validate, but pi-ai still expects a non-empty key.
  getApiKey: async () => "ollama",
});

agent.subscribe((event) => {
  eventTypes.push(event.type);
});

try {
  await agent.prompt(prompt);
  await agent.waitForIdle();
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      eventTypes,
    }),
  );
  process.exit(1);
}

// Last assistant message's text content, joined.
const messages = agent.state.messages;
const last = messages[messages.length - 1];
const text =
  last?.content
    ?.filter((c) => c.type === "text")
    ?.map((c) => c.text)
    ?.join("\n") ?? "";

console.log(
  JSON.stringify({
    ok: true,
    eventTypes,
    text,
    messageCount: messages.length,
  }),
);
