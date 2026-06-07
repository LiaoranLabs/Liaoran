import {
  BillingCheckoutRequestSchema,
  type BillingRedirectResponse,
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
  createStripeCheckoutSession,
  createStripePortalSession,
} from "../lib/billing/stripe-client";
import {
  hasStripeBillingConfig,
  readStripeBillingConfig,
} from "../lib/billing/stripe-config";
import {
  constructStripeWebhookEvent,
  processStripeWebhookEvent,
} from "../lib/billing/stripe-webhook";
import { findBillingProviderCustomerId } from "../lib/billing/subscriptions";
import {
  CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
  getOrCreateCurrentUsagePeriod,
  refreshWorkspaceUsageSnapshot,
  syncCurrentUsageSnapshotToControlBestEffort,
} from "../lib/billing/usage-periods";
import { settleUnsettledCurrentPeriodAgentTasks } from "../lib/billing/ai-usage";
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
  stripeBillingConfigured: boolean;
  stripeCustomerId: string | null;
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
    billing: {
      checkoutAvailable: input.stripeBillingConfigured,
      portalAvailable:
        input.stripeBillingConfigured && Boolean(input.stripeCustomerId),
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
        syncControlSnapshot: false,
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
      await syncCurrentUsageSnapshotToControlBestEffort({
        env: c.env,
        db,
        entitlement,
        workspaceBytes: info.totalBytes,
        now,
        minIntervalMs: CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
        trigger: "billing_usage_route",
      });

      const stripeBillingConfigured = hasStripeBillingConfig(c.env);
      const stripeCustomerId = stripeBillingConfigured
        ? await findBillingProviderCustomerId({
            controlDb: c.env.liaoran_control,
            userId: user.id,
            provider: "stripe",
          })
        : null;

      return c.json(
        toBillingUsageResponse({
          entitlement,
          quotas,
          usage,
          workspaceBytes: info.totalBytes,
          stripeBillingConfigured,
          stripeCustomerId,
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

billingRouter.post("/checkout", (c) =>
  withAuthedUserDb(c, async (user) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid checkout request" }, 400);
    }

    const parsed = BillingCheckoutRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid checkout request" }, 400);
    }

    const now = new Date();
    const config = readStripeBillingConfig(c.env);
    await resolveUserEntitlement(c.env.liaoran_control, user.id, now);
    const stripeCustomerId = await findBillingProviderCustomerId({
      controlDb: c.env.liaoran_control,
      userId: user.id,
      provider: "stripe",
    });
    const url = await createStripeCheckoutSession(config, {
      userId: user.id,
      userEmail: user.email,
      plan: parsed.data.plan,
      stripeCustomerId,
    });

    return c.json({ url } satisfies BillingRedirectResponse);
  }),
);

billingRouter.post("/portal", (c) =>
  withAuthedUserDb(c, async (user) => {
    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await findBillingProviderCustomerId({
      controlDb: c.env.liaoran_control,
      userId: user.id,
      provider: "stripe",
    });
    if (!stripeCustomerId) {
      return c.json({ error: "No Stripe customer is linked to this user" }, 409);
    }

    const url = await createStripePortalSession(config, stripeCustomerId);
    return c.json({ url } satisfies BillingRedirectResponse);
  }),
);

billingRouter.post("/stripe/webhook", async (c) => {
  const config = readStripeBillingConfig(c.env);
  const payload = await c.req.text();
  let event: Awaited<ReturnType<typeof constructStripeWebhookEvent>>;
  try {
    event = await constructStripeWebhookEvent({
      payload,
      signatureHeader: c.req.header("stripe-signature"),
      secret: config.webhookSecret,
    });
  } catch (error) {
    return c.json(
      {
        error: error instanceof Error ? error.message : "Invalid Stripe webhook",
      },
      400,
    );
  }

  const result = await processStripeWebhookEvent({
    controlDb: c.env.liaoran_control,
    config,
    event,
  });

  return c.json({ received: true, processed: result.processed });
});
