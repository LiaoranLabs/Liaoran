import {
  BillingCheckoutRequestSchema,
  billingCreditBalance,
  BillingCreditCheckoutRequestSchema,
  BillingPlanQuota,
  type BillingPurchasedCredits,
  type BillingRedirectResponse,
  BillingUsageResponse,
  isInternalAuthEmail,
  type PublicPlanLimits,
  type RevenueCatBillingSyncResponse,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { Hono, type Context } from "hono";

import { BillingConfigError, readPlanQuotas } from "../lib/billing/config";
import {
  CreditTopupError,
  readPurchasedCreditBalance,
  reconcileCreditTopup,
  startCreditCheckout,
} from "../lib/billing/credits";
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
import { getPlanFeatures } from "../lib/billing/plan-features";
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
  findBillingProviderCustomerId,
  resolveBillingSubscriptionSummary,
} from "../lib/billing/subscriptions";
import {
  getOrCreateCurrentUsagePeriod,
  refreshWorkspaceUsageSnapshot,
} from "../lib/billing/usage-periods";
import { withAuthedTenantDb, withAuthedUser } from "../lib/with-auth";

type UsagePeriodRow = Awaited<ReturnType<typeof getOrCreateCurrentUsagePeriod>>;

export function getStripeCheckoutEmail(email: string): string | undefined {
  return email && !isInternalAuthEmail(email) ? email : undefined;
}

function toBillingUsageResponse(input: {
  entitlement: ResolvedUserEntitlement;
  quotas: BillingPlanQuota;
  features: BillingUsageResponse["features"];
  usage: UsagePeriodRow;
  purchasedCredits: BillingPurchasedCredits;
  workspaceBytes: number;
  stripeBillingConfigured: boolean;
  stripeCustomerId: string | null;
  subscription: BillingUsageResponse["billing"]["subscription"];
}): BillingUsageResponse {
  return {
    entitlement: {
      userId: input.entitlement.userId,
      plan: input.entitlement.plan,
      currentPeriodStart: input.entitlement.currentPeriodStart.toISOString(),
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
      aiPurchasedCreditsUsed: input.usage.aiPurchasedCreditsUsed,
      aiInputTokens: input.usage.aiInputTokens,
      aiOutputTokens: input.usage.aiOutputTokens,
      aiCacheReadTokens: input.usage.aiCacheReadTokens,
      aiCost: input.usage.aiCost,
      aiRunCount: input.usage.aiRunCount,
      aiDecisionCount: input.usage.aiDecisionCount,
      aiDecisionCost: input.usage.aiDecisionCost,
      aiDecisionCredits: input.usage.aiDecisionCredits,
      workspaceBytes: input.workspaceBytes,
      workspaceSnapshotAt: input.usage.workspaceSnapshotAt,
    },
    purchasedCredits: input.purchasedCredits,
    overLimit: {
      aiCredits:
        billingCreditBalance({
          quotas: input.quotas,
          usage: input.usage,
          purchasedCredits: input.purchasedCredits,
        }).available <= 0,
      workspaceBytes: input.workspaceBytes > input.quotas.workspaceBytes,
    },
  };
}

export const billingRouter = new Hono<{ Bindings: Env }>();

async function creditTopupResponse<T extends object>(
  c: Context<{ Bindings: Env }>,
  run: () => Promise<T>,
) {
  try {
    return c.json(await run());
  } catch (error) {
    if (error instanceof CreditTopupError)
      return c.json({ error: error.message }, error.status);
    throw error;
  }
}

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
  const limits = (quota: BillingPlanQuota): PublicPlanLimits => ({
    aiCredits: quota.aiCredits,
    workspaceBytes: quota.workspaceBytes,
    maxFileBytes: quota.maxFileBytes,
    agentAutoRunsPerDay: quota.agentAutoRunsPerDay,
  });

  return c.json({
    free: limits(quotas.free),
    pro: limits(quotas.pro),
    max: limits(quotas.max),
  });
});

billingRouter.get("/usage", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    try {
      const now = new Date();
      let entitlement: ResolvedUserEntitlement;
      try {
        entitlement = await resolveUserEntitlement(
          c.env.HYPERDRIVE,
          user.id,
          now,
        );
      } catch (error) {
        throw entitlementBillingError(user.id, error);
      }

      const quotas = resolvePlanQuota(c.env, entitlement);
      const planFeatures = getPlanFeatures(c.env, entitlement.plan);

      const workspace = await getAgentByName(c.env.UserWorkspace, user.id);
      const info = await workspace.getWorkspaceInfo();
      await refreshWorkspaceUsageSnapshot(
        db,
        entitlement.period,
        info.totalBytes,
        now,
      );

      const usage = await getOrCreateCurrentUsagePeriod(db, entitlement.period);
      const stripeBillingConfigured = hasStripeBillingConfig(c.env);
      const [stripeCustomerId, subscription, purchasedCredits] =
        await Promise.all([
          stripeBillingConfigured
            ? findBillingProviderCustomerId({
                postgres: c.env.HYPERDRIVE,
                userId: user.id,
                provider: "stripe",
              })
            : Promise.resolve(null),
          resolveBillingSubscriptionSummary({
            postgres: c.env.HYPERDRIVE,
            userId: user.id,
          }),
          readPurchasedCreditBalance(db),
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
          purchasedCredits,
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
  withAuthedTenantDb(c, async (user) => {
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
      c.env.HYPERDRIVE,
      user.id,
      now,
    );
    if (entitlement.plan !== "free") {
      return c.json({ error: "A paid subscription is already active" }, 409);
    }

    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await findBillingProviderCustomerId({
      postgres: c.env.HYPERDRIVE,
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

billingRouter.post("/credits/checkout", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const parsed = BillingCreditCheckoutRequestSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: "Invalid credit checkout request" }, 400);
    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await findBillingProviderCustomerId({
      postgres: c.env.HYPERDRIVE,
      userId: user.id,
      provider: "stripe",
    });
    return creditTopupResponse(c, () =>
      startCreditCheckout({
        db,
        config,
        ...parsed.data,
        userEmail: getStripeCheckoutEmail(user.email),
        stripeCustomerId,
      }),
    );
  }),
);

billingRouter.post("/credits/topups/:id/reconcile", (c) =>
  withAuthedTenantDb(c, async (user) => {
    const parsed = BillingCreditCheckoutRequestSchema.shape.requestId.safeParse(
      c.req.param("id"),
    );
    if (!parsed.success)
      return c.json({ error: "Credit purchase not found" }, 404);
    return creditTopupResponse(c, () =>
      reconcileCreditTopup({
        postgres: c.env.HYPERDRIVE,
        config: readStripeBillingConfig(c.env),
        userId: user.id,
        topupId: parsed.data,
      }),
    );
  }),
);

billingRouter.post("/portal", (c) =>
  withAuthedTenantDb(c, async (user) => {
    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await findBillingProviderCustomerId({
      postgres: c.env.HYPERDRIVE,
      userId: user.id,
      provider: "stripe",
    });
    if (!stripeCustomerId) {
      return c.json(
        { error: "No Stripe customer is linked to this user" },
        409,
      );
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
      postgres: c.env.HYPERDRIVE,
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
    postgres: c.env.HYPERDRIVE,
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
        error:
          error instanceof Error ? error.message : "Invalid Stripe webhook",
      },
      400,
    );
  }

  const result = await processStripeWebhookEvent({
    postgres: c.env.HYPERDRIVE,
    config,
    event,
  });

  return c.json({ received: true, processed: result.processed });
});
