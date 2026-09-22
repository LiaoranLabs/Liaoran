import {
  OpenAICompatibleChatLanguageModel,
  type MetadataExtractor,
} from "@ai-sdk/openai-compatible";
import { aiRequestHeaders, type AiBinding } from "./ai-config";

type ChatConfig = ConstructorParameters<
  typeof OpenAICompatibleChatLanguageModel
>[1];
type CallOptions = Parameters<
  OpenAICompatibleChatLanguageModel["doGenerate"]
>[0];
type StreamPart =
  Awaited<
    ReturnType<OpenAICompatibleChatLanguageModel["doStream"]>
  >["stream"] extends ReadableStream<infer Part>
    ? Part
    : never;
type Metadata = NonNullable<
  Awaited<ReturnType<MetadataExtractor["extractMetadata"]>>
>;
type JsonObject = Metadata[string];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Identity and price selection stay in ai-pricing. This only preserves response
// facts needed by billing, for the selected channel.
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

const convertUsage: NonNullable<ChatConfig["convertUsage"]> = (usage) => {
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
};

function reasoningDetails(value: unknown): JsonObject[] {
  const details = record(value).reasoning_details;
  return Array.isArray(details)
    ? details.filter(
        (detail): detail is JsonObject =>
          !!detail && typeof detail === "object" && !Array.isArray(detail),
      )
    : [];
}

function detailKey(detail: JsonObject): string {
  return detail.index != null || detail.id != null
    ? `${detail.type}:${detail.index ?? detail.id}`
    : JSON.stringify(detail);
}

function reasoningText(details: JsonObject[]): string {
  return details
    .map((detail) =>
      typeof detail.text === "string"
        ? detail.text
        : typeof detail.summary === "string"
          ? detail.summary
          : "",
    )
    .join("");
}

function withReasoning(
  metadata: Metadata | undefined,
  details: JsonObject[],
): Metadata {
  return {
    ...metadata,
    openrouter: { ...metadata?.openrouter, reasoning_details: details },
  };
}

// OpenRouter's opaque reasoning/signatures must survive the next tool turn.
// HTTP, SSE parsing, tools and token accounting still use the shared adapter.
class OpenRouterChatModel extends OpenAICompatibleChatLanguageModel {
  private withReasoningPrompt(options: CallOptions): CallOptions {
    return {
      ...options,
      prompt: options.prompt.map((message) => {
        if (message.role !== "assistant") return message;
        const details = [
          ...reasoningDetails(message.providerOptions?.openrouter),
          ...message.content.flatMap((part) =>
            reasoningDetails(part.providerOptions?.openrouter),
          ),
        ];
        if (!details.length) return message;
        const unique = [
          ...new Map(
            details.map((detail) => [detailKey(detail), detail]),
          ).values(),
        ];
        return {
          ...message,
          providerOptions: {
            ...message.providerOptions,
            openaiCompatible: {
              ...message.providerOptions?.openaiCompatible,
              reasoning_details: unique,
            },
          },
        };
      }),
    };
  }

  override async doGenerate(options: CallOptions) {
    const result = await super.doGenerate(this.withReasoningPrompt(options));
    const choices = record(result.response?.body).choices;
    const details = reasoningDetails(
      record(Array.isArray(choices) ? choices[0] : undefined).message,
    );
    if (details.length) {
      const text = reasoningText(details);
      if (text && !result.content.some((part) => part.type === "reasoning")) {
        result.content.unshift({ type: "reasoning", text });
      }
      const part =
        result.content.find((part) => part.type === "tool-call") ??
        result.content[0];
      if (part)
        part.providerMetadata = withReasoning(part.providerMetadata, details);
      result.providerMetadata = withReasoning(result.providerMetadata, details);
    }
    if (
      result.content.some((part) => part.type === "tool-call") &&
      result.finishReason.unified === "stop"
    ) {
      result.finishReason.unified = "tool-calls";
    }
    return result;
  }

  override async doStream(options: CallOptions) {
    const result = await super.doStream({
      ...this.withReasoningPrompt(options),
      includeRawChunks: true,
    });
    // Per invocation, never shared between concurrent model calls.
    const details: JsonObject[] = [];
    let hasToolCall = false;
    let reasoningId: string | undefined;
    let reasoningIndex = 0;
    return {
      ...result,
      stream: result.stream.pipeThrough(
        new TransformStream<StreamPart, StreamPart>({
          transform(part, controller) {
            if (part.type === "raw") {
              const choices = record(part.rawValue).choices;
              const chunk = record(
                record(Array.isArray(choices) ? choices[0] : undefined).delta,
              );
              const deltas = reasoningDetails(chunk);
              for (const delta of deltas) {
                const previous = details.find(
                  (item) =>
                    item.type === delta.type &&
                    (delta.index != null
                      ? item.index === delta.index
                      : item.id === delta.id),
                );
                if (!previous) details.push({ ...delta });
                else {
                  for (const [key, value] of Object.entries(delta)) {
                    previous[key] =
                      ["text", "summary", "data"].includes(key) &&
                      typeof previous[key] === "string" &&
                      typeof value === "string"
                        ? previous[key] + value
                        : value;
                  }
                }
              }
              const text =
                !chunk.reasoning && !chunk.reasoning_content
                  ? reasoningText(deltas)
                  : "";
              if (text) {
                if (!reasoningId) {
                  reasoningId = `openrouter-details-${reasoningIndex++}`;
                  controller.enqueue({
                    type: "reasoning-start",
                    id: reasoningId,
                  });
                }
                controller.enqueue({
                  type: "reasoning-delta",
                  id: reasoningId,
                  delta: text,
                });
              }
              if (options.includeRawChunks) controller.enqueue(part);
              return;
            }
            if (
              reasoningId &&
              [
                "text-start",
                "reasoning-start",
                "tool-input-start",
                "tool-call",
                "finish",
              ].includes(part.type)
            ) {
              controller.enqueue({
                type: "reasoning-end",
                id: reasoningId,
                providerMetadata: withReasoning(
                  undefined,
                  details.map((detail) => ({ ...detail })),
                ),
              });
              reasoningId = undefined;
            }
            if (
              details.length &&
              ["tool-call", "text-end", "reasoning-end", "finish"].includes(
                part.type,
              )
            ) {
              const enriched = part as Extract<
                StreamPart,
                { providerMetadata?: Metadata }
              >;
              enriched.providerMetadata = withReasoning(
                enriched.providerMetadata,
                details.map((detail) => ({ ...detail })),
              );
            }
            if (part.type === "tool-call") hasToolCall = true;
            if (
              part.type === "finish" &&
              hasToolCall &&
              part.finishReason.unified === "stop"
            ) {
              part.finishReason.unified = "tool-calls";
            }
            controller.enqueue(part);
          },
        }),
      ),
    };
  }
}

export function compatibleChatModel(
  binding: AiBinding,
): OpenAICompatibleChatLanguageModel {
  const openrouter = binding.provider === "openrouter";
  const Model = openrouter
    ? OpenRouterChatModel
    : OpenAICompatibleChatLanguageModel;
  const baseUrl = openrouter ? binding.baseUrl : `${binding.baseUrl}/v1`;
  return new Model(binding.model, {
    provider: `${binding.provider}.chat`,
    url: ({ path }) => `${baseUrl}${path}`,
    headers: () => aiRequestHeaders(binding),
    includeUsage: true,
    metadataExtractor: billingMetadata,
    convertUsage,
    ...(openrouter
      ? {
          transformRequestBody: (body: Record<string, unknown>) => ({
            ...body,
            messages: (body.messages as Record<string, unknown>[]).map(
              ({ reasoning_content, ...message }) => ({
                ...message,
                ...(reasoning_content && !message.reasoning_details
                  ? { reasoning: reasoning_content }
                  : {}),
              }),
            ),
          }),
        }
      : {}),
  });
}
