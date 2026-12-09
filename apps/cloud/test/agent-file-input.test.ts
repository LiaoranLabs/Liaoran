import { generateText, stepCountIs } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createModelWorkspaceTools } from "../src/lib/agent-tools/workspace-tools";
import { serverConfiguredModel } from "../src/lib/ai-providers";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function workspace(files: Record<string, Uint8Array>) {
  const stat = async (path: string) => {
    if (!files[path]) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return { isFile: true, size: files[path].byteLength };
  };
  const fs = {
    stat,
    lstat: stat,
    readFile: async (
      path: string,
      { byteOffset = 0, byteLength }: { byteOffset?: number; byteLength?: number } = {},
    ) =>
      new Blob([
        files[path].slice(
          byteOffset,
          byteLength == null ? undefined : byteOffset + byteLength,
        ),
      ]).stream(),
  };
  return { fs, sessionId: "test" } as never;
}

function env() {
  return {
    AI_PROVIDER: JSON.stringify({
      low: {
        provider: "custom",
        model: "test-model",
        apiKey: "test-key",
        baseUrl: "https://model.example/v1",
      },
    }),
  };
}

function completion(message: Record<string, unknown>) {
  return Response.json({
    id: "chat",
    object: "chat.completion",
    created: 0,
    model: "test-model",
    choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

async function readThroughModel() {
  const bodies: Array<{ messages: Array<Record<string, unknown>> }> = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return bodies.length === 1
      ? completion({
          content: null,
          tool_calls: [
            { id: "call_1", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "/workspace/shot.png" }) } },
          ],
        })
      : completion({ content: "done" });
  });
  const result = await generateText({
    model: serverConfiguredModel(env()),
    tools: createModelWorkspaceTools(
      workspace({ "/workspace/shot.png": PNG }),
    ),
    stopWhen: stepCountIs(2),
    prompt: "look",
  });
  return { messages: bodies[1].messages, result };
}

afterEach(() => vi.unstubAllGlobals());

describe("agent file input", () => {
  it("sends an image the read tool returned as a user message", async () => {
    const { messages, result } = await readThroughModel();
    const tool = messages.find((message) => message.role === "tool");
    expect(typeof tool?.content).toBe("string");
    expect(String(tool?.content)).toContain("shot.png is attached in the next message.");
    expect(String(tool?.content)).not.toContain(Buffer.from(PNG).toString("base64"));
    const attached = messages.at(-1) as { role: string; content: Array<Record<string, unknown>> };
    expect(attached.role).toBe("user");
    expect(attached.content[1]).toEqual({
      type: "image_url",
      image_url: { url: `data:image/png;base64,${Buffer.from(PNG).toString("base64")}` },
    });
    const stored = result.steps[0].toolResults[0].output as { data: Record<string, unknown> };
    expect(stored.data).toEqual({
      kind: "image",
      path: "/workspace/shot.png",
      name: "shot.png",
      mediaType: "image/png",
      sizeBytes: PNG.byteLength,
    });
  });
});
