import {
  BillingCheckoutRequestSchema,
  type BillingRedirectResponse,
  BillingUsageResponse,
  BillingPlanQuota,
  isInternalAuthEmail,
  type RevenueCatBillingSyncResponse,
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
  entitlementBillingError,
} from "../lib/billing/errors";
import { BillingConfigError, readPlanQuotas } from "../lib/billing/config";
import { getPlanFeatures } from "../lib/billing/plan-features";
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
import {
  readRevenueCatServerBillingConfig,
  resolveRevenueCatBillingConfigResponse,
  verifyRevenueCatWebhookAuthorization,
} from "../lib/billing/revenuecat-config";
import {
  constructRevenueCatWebhookEvent,
  processRevenueCatWebhookEvent,
  syncRevenueCatSubscriber,
} from "../lib/billing/revenuecat-webhook";
import {
  findBillingProviderCustomerId,
  resolveBillingSubscriptionSummary,
} from "../lib/billing/subscriptions";
import {
  CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
  getOrCreateCurrentUsagePeriod,
  refreshWorkspaceUsageSnapshot,
  syncCurrentUsageSnapshotToControlBestEffort,
} from "../lib/billing/usage-periods";
import { settleUnsettledCurrentPeriodAgentTasks } from "../lib/billing/ai-usage";
import { withAuthedUser, withAuthedUserDb } from "../lib/with-auth";

type UsagePeriodRow = Awaited<
  ReturnType<typeof getOrCreateCurrentUsagePeriod>
>;

export function getStripeCheckoutEmail(email: string): string | undefined {
  return email && !isInternalAuthEmail(email) ? email : undefined;
}

function toBillingUsageResponse(input: {
  entitlement: ResolvedUserEntitlement;
  quotas: BillingPlanQuota;
  features: BillingUsageResponse["features"];
  usage: UsagePeriodRow;
  workspaceBytes: number;
  stripeBillingConfigured: boolean;
  stripeCustomerId: string | null;
  subscription: BillingUsageResponse["billing"]["subscription"];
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
      subscription: input.subscription,
    },
    quotas: input.quotas,
    features: input.features,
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

// Public: the pricing/landing plan cards render storage/upload limits and
// the daily automated-run cap from the same BILLING_PLAN_QUOTAS_JSON config
// the server enforces, so the numbers can't drift from a hand-maintained
// copy in translations.
billingRouter.get("/plans", (c) => {
  let quotas: ReturnType<typeof readPlanQuotas>;
  try {
    quotas = readPlanQuotas(c.env);
  } catch (error) {
    if (error instanceof BillingConfigError) {
      return c.json({ error: error.message }, 500);
    }
    throw error;
  }
  const limits = (quota: BillingPlanQuota) => ({
    workspaceBytes: quota.workspaceBytes,
    maxFileBytes: quota.maxFileBytes,
    agentAutoRunsPerDay: quota.agentAutoRunsPerDay,
  });
  // No Cache-Control: the handler does no I/O (in-memory var + a tiny zod
  // parse), Workers don't edge-cache a bare header anyway, and react-query
  // already dedups client-side — caching only cost config-change freshness.
  return c.json({
    free: limits(quotas.free),
    pro: limits(quotas.pro),
    max: limits(quotas.max),
  });
});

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
      const planFeatures = getPlanFeatures(c.env, entitlement.plan);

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
      const [stripeCustomerId, subscription] = await Promise.all([
        stripeBillingConfigured
          ? findBillingProviderCustomerId({
              controlDb: c.env.liaoran_control,
              userId: user.id,
              provider: "stripe",
            })
          : Promise.resolve(null),
        resolveBillingSubscriptionSummary({
          controlDb: c.env.liaoran_control,
          userId: user.id,
        }),
      ]);

      return c.json(
        toBillingUsageResponse({
          entitlement,
          quotas,
          features: {
            skills: planFeatures.skills,
            mcpAccess: planFeatures.mcpAccess,
            codeExecution: planFeatures.codeExecution,
            webAccess: planFeatures.webAccess,
            customAgents: planFeatures.customAgents,
            sandbox: planFeatures.sandbox,
          },
          usage,
          workspaceBytes: info.totalBytes,
          stripeBillingConfigured,
          stripeCustomerId,
          subscription,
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
    const entitlement = await resolveUserEntitlement(
      c.env.liaoran_control,
      user.id,
      now,
    );
    if (entitlement.plan !== "free") {
      return c.json({ error: "A paid subscription is already active" }, 409);
    }

    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await findBillingProviderCustomerId({
      controlDb: c.env.liaoran_control,
      userId: user.id,
      provider: "stripe",
    });
    const url = await createStripeCheckoutSession(config, {
      userId: user.id,
      userEmail: getStripeCheckoutEmail(user.email),
      plan: parsed.data.plan,
      interval: parsed.data.interval,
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

billingRouter.get("/revenuecat/config", (c) =>
  withAuthedUser(c, async (user) =>
    c.json(resolveRevenueCatBillingConfigResponse(c.env, user.id)),
  ),
);

billingRouter.post("/revenuecat/sync", (c) =>
  withAuthedUser(c, async (user) => {
    const config = readRevenueCatServerBillingConfig(c.env);
    await syncRevenueCatSubscriber({
      controlDb: c.env.liaoran_control,
      config,
      userId: user.id,
    });
    return c.json({ synced: true } satisfies RevenueCatBillingSyncResponse);
  }),
);

billingRouter.post("/revenuecat/webhook", async (c) => {
  const config = readRevenueCatServerBillingConfig(c.env);
  if (
    !verifyRevenueCatWebhookAuthorization({
      actual: c.req.header("authorization"),
      expected: config.webhookAuthorization,
    })
  ) {
    return c.json({ error: "Invalid RevenueCat webhook authorization" }, 401);
  }

  let payload: ReturnType<typeof constructRevenueCatWebhookEvent>;
  try {
    payload = constructRevenueCatWebhookEvent(await c.req.json());
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error ? error.message : "Invalid RevenueCat webhook",
      },
      400,
    );
  }

  const result = await processRevenueCatWebhookEvent({
    controlDb: c.env.liaoran_control,
    config,
    payload,
  });

  return c.json({ received: true, processed: result.processed });
});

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
