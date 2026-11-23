import { generateText } from "ai";
import { readAiConfiguration } from "../ai-config.ts";
import { errorMessage } from "../log.ts";
import { getAiProvider } from "./index.ts";
import type { AiBinding } from "./types.ts";

async function checkModel(binding: AiBinding): Promise<Error | null> {
  try {
    const { text } = await generateText({
      model: getAiProvider(binding.provider).createChatModel(binding),
      system: "respond with exactly: pong",
      prompt: "ping",
      timeout: 60_000,
    });
    if (!text.trim()) throw new Error("empty response");
    return null;
  } catch (error) {
    return new Error(
      `${binding.provider} ${binding.model}: ${errorMessage(error)}`,
    );
  }
}

export async function checkConfiguredModels(env: unknown): Promise<void> {
  const bindings = new Map<string, AiBinding>();
  for (const binding of Object.values(readAiConfiguration(env)))
    bindings.set(
      JSON.stringify([binding.provider, binding.model, binding.baseUrl]),
      binding,
    );
  const failures = (
    await Promise.all([...bindings.values()].map(checkModel))
  ).filter((failure) => failure !== null);
  if (failures.length)
    throw new AggregateError(
      failures,
      "Configured AI models failed a health check",
    );
}
