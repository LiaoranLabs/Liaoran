import { createAIWebSearch, type WebSearchSource } from "agents/websearch";
import type { TenantDb } from "../../db";
import type { AiMode } from "../ai-config";
import { assertCanStartAi, recordAiUsage } from "./ai-usage";
import { BillingLimitError } from "./errors";

export const WEB_SEARCH_COST_USD = 0.25 / 1_000;
const SEARCH_PROVIDER = "ceramic";

export function createBilledWebSearch(
  env: Env,
  db: TenantDb,
  agentTaskId: string,
  mode?: AiMode,
): WebSearchSource | null {
  if (!env.AI) return null;
  const source = createAIWebSearch({
    binding: env.AI,
    gateway: "default",
    provider: SEARCH_PROVIDER,
  });
  return {
    provider: source.provider,
    async search(request, options) {
      const now = new Date();
      await assertCanStartAi(env, db.userId, db, now, mode);
      const result = await source.search(request, options);
      const requestId = result.metadata.requestId || crypto.randomUUID();
      await recordAiUsage({
        env,
        db,
        agentTaskId,
        now,
        receiptId: `web_search:cloudflare:${SEARCH_PROVIDER}:${requestId}`,
        logTag: "web-search",
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cost: WEB_SEARCH_COST_USD,
          pricing: {
            kind: "web_search",
            status: "calculated",
            method: "calculated",
            provider: "cloudflare",
            model: `web-search/${SEARCH_PROVIDER}`,
            actualProvider: SEARCH_PROVIDER,
            endpoint: "websearch",
            version: "ceramic-2026-11-12",
            source: "cloudflare",
            requestId,
            requests: { count: 1, unitCostUsd: WEB_SEARCH_COST_USD },
            totalUsd: WEB_SEARCH_COST_USD,
          },
        },
      }).catch(() => {
        throw new BillingLimitError(
          "billing_entitlement_unavailable",
          "Search usage could not be settled",
          { agentTaskId, requestId },
        );
      });
      return result;
    },
  };
}
