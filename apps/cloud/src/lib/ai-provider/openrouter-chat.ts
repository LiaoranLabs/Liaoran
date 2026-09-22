import { OpenAICompatibleChatLanguageModel } from "@ai-sdk/openai-compatible";
import { record, type JsonObject, type Metadata } from "./compatible-chat.ts";

type CallOptions = Parameters<
  OpenAICompatibleChatLanguageModel["doGenerate"]
>[0];
type StreamPart =
  Awaited<
    ReturnType<OpenAICompatibleChatLanguageModel["doStream"]>
  >["stream"] extends ReadableStream<infer Part>
    ? Part
    : never;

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
    .map((detail) => {
      if (typeof detail.text === "string") return detail.text;
      if (typeof detail.summary === "string") return detail.summary;
      return "";
    })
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
export class OpenRouterChatModel extends OpenAICompatibleChatLanguageModel {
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

  override async doGenerate(
    options: CallOptions,
  ): ReturnType<OpenAICompatibleChatLanguageModel["doGenerate"]> {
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

  override async doStream(
    options: CallOptions,
  ): ReturnType<OpenAICompatibleChatLanguageModel["doStream"]> {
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
