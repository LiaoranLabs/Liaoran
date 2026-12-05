import type { AiTokenUsage } from "./pricing/calculate.ts";
import type { UsageCostContext, UsageCostSource } from "./provider.ts";
import type { AiMode } from "./types.ts";

export interface AiUsageReceipt {
  mode?: AiMode;
  usage?: AiTokenUsage;
  responseModel?: string | null;
  actualProvider?: string;
  providerMetadata?: unknown;
  requestId?: string;
}

interface NormalizedUsageReceipt {
  actualProvider: string | undefined;
  includesCacheWritesInNoCacheTokens: boolean;
  usage: AiTokenUsage | undefined;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function unsupportedUsageReason(
  usage: AiTokenUsage | undefined,
  metadata: unknown,
): string | null {
  const raw = asRecord(usage?.raw);
  const providers = asRecord(metadata);
  const anthropic = asRecord(providers?.anthropic);
  const openai = asRecord(providers?.openai);
  const serviceTier =
    raw?.service_tier ??
    asRecord(providers?.billing)?.serviceTier ??
    anthropic?.serviceTier ??
    openai?.serviceTier;
  if (
    serviceTier != null &&
    serviceTier !== "standard" &&
    serviceTier !== "default"
  )
    return "unsupported_service_tier";
  const creation = asRecord(raw?.cache_creation);
  if (
    typeof creation?.ephemeral_1h_input_tokens === "number" &&
    creation.ephemeral_1h_input_tokens > 0
  )
    return "unsupported_cache_duration";
  const tools = asRecord(raw?.server_tool_use);
  if (
    tools &&
    Object.values(tools).some((n) => typeof n === "number" && n > 0)
  )
    return "unsupported_server_tool_usage";
  if (
    (Array.isArray(raw?.iterations) && raw.iterations.length > 0) ||
    (Array.isArray(anthropic?.iterations) && anthropic.iterations.length > 0)
  )
    return "unsupported_provider_iterations";
  for (const name of [
    "prompt_tokens_details",
    "completion_tokens_details",
    "input_tokens_details",
    "output_tokens_details",
  ]) {
    const details = asRecord(raw?.[name]);
    if (typeof details?.audio_tokens === "number" && details.audio_tokens > 0)
      return "unsupported_audio_usage";
  }
  return null;
}

export async function storedPriceCostSource({
  usage,
  providerMetadata,
  loadModelPrice,
}: UsageCostContext): Promise<UsageCostSource> {
  return {
    ...(await loadModelPrice()),
    usageError: unsupportedUsageReason(usage, providerMetadata),
  };
}

export function normalizeUsageReceipt(
  receipt: AiUsageReceipt,
): NormalizedUsageReceipt {
  let usage = receipt.usage || undefined;
  let actualProvider = receipt.actualProvider ?? undefined;
  const providers = asRecord(receipt.providerMetadata);
  const openrouter = asRecord(providers?.openrouter);
  const billing = asRecord(providers?.billing);
  const anthropic = asRecord(providers?.anthropic);

  if (actualProvider === undefined) {
    if (typeof billing?.actualProvider === "string") {
      actualProvider = billing.actualProvider;
    } else if (typeof openrouter?.provider === "string") {
      actualProvider = openrouter.provider;
    }
  }

  if (usage) {
    usage = {
      ...usage,
      inputTokenDetails: {
        ...usage.inputTokenDetails,
        cacheReadTokens:
          usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens,
        cacheWriteTokens:
          usage.inputTokenDetails?.cacheWriteTokens ??
          (typeof anthropic?.cacheCreationInputTokens === "number"
            ? anthropic.cacheCreationInputTokens
            : undefined),
      },
    };
  }

  return {
    actualProvider,
    includesCacheWritesInNoCacheTokens: !!openrouter,
    usage,
  };
}
