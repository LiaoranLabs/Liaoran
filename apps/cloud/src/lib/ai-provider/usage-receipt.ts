import type { AiTokenUsage } from "./pricing/calculate.ts";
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
