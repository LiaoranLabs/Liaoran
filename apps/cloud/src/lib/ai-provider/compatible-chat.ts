import {
  OpenAICompatibleChatLanguageModel,
  type MetadataExtractor,
} from "@ai-sdk/openai-compatible";
import type { AiBinding } from "./types.ts";

type ChatConfig = ConstructorParameters<
  typeof OpenAICompatibleChatLanguageModel
>[1];
type ConvertUsage = NonNullable<ChatConfig["convertUsage"]>;
export type Metadata = NonNullable<
  Awaited<ReturnType<MetadataExtractor["extractMetadata"]>>
>;
export type JsonObject = Metadata[string];

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Preserve response facts for the provider usage-cost pipeline.
// Chat transport does not select prices or settle charges.
function readBillingMetadata(value: unknown): JsonObject {
  const body = record(value);
  return {
    ...(typeof body.provider === "string"
      ? { actualProvider: body.provider }
      : {}),
    ...(typeof body.service_tier === "string"
      ? { serviceTier: body.service_tier }
      : {}),
  };
}

const billingMetadata: MetadataExtractor = {
  async extractMetadata({ parsedBody }) {
    return { billing: readBillingMetadata(parsedBody) };
  },
  createStreamExtractor() {
    const billing: JsonObject = {};
    return {
      processChunk(chunk) {
        Object.assign(billing, readBillingMetadata(chunk));
      },
      buildMetadata: () => ({ billing }),
    };
  },
};

function convertUsage(
  usage: Parameters<ConvertUsage>[0],
): ReturnType<ConvertUsage> {
  const input = usage?.prompt_tokens ?? undefined;
  const output = usage?.completion_tokens ?? undefined;
  const cacheRead = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage?.prompt_tokens_details?.cache_write_tokens ?? 0;
  const reasoning = usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  // Do not invent zero totals or clamp inconsistent details: billing must reject
  // missing/invalid usage instead of treating it as a successful free request.
  const write = typeof cacheWrite === "number" ? cacheWrite : Number.NaN;
  return {
    inputTokens: {
      total: input,
      noCache: input == null ? undefined : input - cacheRead - write,
      cacheRead,
      cacheWrite: write,
    },
    outputTokens: {
      total: output,
      text: output == null ? undefined : output - reasoning,
      reasoning,
    },
    raw: (usage as JsonObject | undefined) ?? undefined,
  };
}

export function compatibleChatConfig(
  binding: AiBinding,
  baseUrl: string,
  headers: Record<string, string>,
): ChatConfig {
  return {
    provider: `${binding.provider}.chat`,
    url: ({ path }) => `${baseUrl}${path}`,
    headers: () => headers,
    includeUsage: true,
    metadataExtractor: billingMetadata,
    convertUsage,
  };
}
