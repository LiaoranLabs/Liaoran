import type {
  BillingUsageResponse,
  BillingPlanQuota,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { Hono } from "hono";

import type { ResolvedUserEntitlement } from "../lib/billing/entitlements";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../lib/billing/entitlements";
import {
  asBillingLimitError,
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { BillingConfigError } from "../lib/billing/config";
import {
  getOrCreateCurrentUsagePeriod,
  refreshWorkspaceUsageSnapshot,
} from "../lib/billing/usage-periods";
import { syncControlUsageSnapshot } from "../lib/billing/control-usage-snapshots";
import { settleUnsettledCurrentPeriodAgentTasks } from "../lib/billing/ai-usage";
import { log } from "../lib/log";
import { withAuthedUserDb } from "../lib/with-auth";

type UsagePeriodRow = Awaited<
  ReturnType<typeof getOrCreateCurrentUsagePeriod>
>;

function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      message: error.message,
    };
  }

  return { message: String(error) };
}

function entitlementBillingError(
  userId: string,
  error: unknown,
): BillingLimitError {
  const isConfigError =
    error instanceof BillingConfigError &&
    !/unavailable/i.test(error.message);
  const code = isConfigError
    ? "billing_config_invalid"
    : "billing_entitlement_unavailable";

  return new BillingLimitError(
    code,
    isConfigError
      ? "Billing entitlement configuration is invalid"
      : "Billing entitlement is unavailable",
    {
      userId,
      ...errorDetails(error),
    },
  );
}

function toBillingUsageResponse(input: {
  entitlement: ResolvedUserEntitlement;
  quotas: BillingPlanQuota;
  usage: UsagePeriodRow;
  workspaceBytes: number;
}): BillingUsageResponse {
  return {
    entitlement: {
      userId: input.entitlement.userId,
      plan: input.entitlement.plan,
      currentPeriodStart:
        input.entitlement.currentPeriodStart.toISOString(),
      currentPeriodEnd: input.entitlement.currentPeriodEnd.toISOString(),
      quotaOverride: input.entitlement.quotaOverride,
    },
    quotas: input.quotas,
    usage: {
      aiCreditsUsed: input.usage.aiCreditsUsed,
      aiInputTokens: input.usage.aiInputTokens,
      aiOutputTokens: input.usage.aiOutputTokens,
      aiCacheReadTokens: input.usage.aiCacheReadTokens,
      aiCost: input.usage.aiCost,
      aiRunCount: input.usage.aiRunCount,
      workspaceBytes: input.workspaceBytes,
      workspaceSnapshotAt: input.usage.workspaceSnapshotAt,
    },
    overLimit: {
      aiCredits: input.usage.aiCreditsUsed >= input.quotas.aiCredits,
      workspaceBytes: input.workspaceBytes > input.quotas.workspaceBytes,
    },
  };
}

export const billingRouter = new Hono<{ Bindings: Env }>();

billingRouter.get("/usage", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    try {
      const now = new Date();
      let entitlement: ResolvedUserEntitlement;
      try {
        entitlement = await resolveUserEntitlement(
          c.env.liaoran_control,
          user.id,
          now,
        );
      } catch (error) {
        throw entitlementBillingError(user.id, error);
      }

      const quotas = resolvePlanQuota(c.env, entitlement);

      await settleUnsettledCurrentPeriodAgentTasks({
        env: c.env,
        userId: user.id,
        db,
        entitlement,
        now,
      });

      const workspace = await getAgentByName(c.env.UserWorkspace, user.id);
      const info = await workspace.getWorkspaceInfo();
      await refreshWorkspaceUsageSnapshot(
        db,
        entitlement.period,
        info.totalBytes,
        now,
      );

      const usage = await getOrCreateCurrentUsagePeriod(
        db,
        entitlement.period,
      );
      try {
        await syncControlUsageSnapshot({
          controlDb: c.env.liaoran_control,
          entitlement,
          usage,
          workspaceBytes: info.totalBytes,
          now,
        });
      } catch (error) {
        log.warn("billing", "control usage snapshot sync failed", {
          userId: user.id,
          periodStart: entitlement.period.start.toISOString(),
          periodEnd: entitlement.period.end.toISOString(),
          error: error instanceof Error ? error.message : String(error),
        });
      }

      return c.json(
        toBillingUsageResponse({
          entitlement,
          quotas,
          usage,
          workspaceBytes: info.totalBytes,
        }),
      );
    } catch (error) {
      const billingError =
        asBillingLimitError(error) ??
        (error instanceof BillingConfigError
          ? new BillingLimitError("billing_config_invalid", error.message)
          : null);
      if (billingError) {
        const response = billingLimitErrorToHttpResponse(billingError);
        return c.json(response.body, response.status);
      }
      throw error;
    }
  }),
);
