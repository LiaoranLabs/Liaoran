import {
  BillingCheckoutRequestSchema,
  billingCreditBalance,
  BillingCreditCheckoutRequestSchema,
  BillingPlanQuota,
  BillingPortalRequestSchema,
  type BillingPurchasedCredits,
  type BillingRedirectResponse,
  BillingUsageResponse,
  isInternalAuthEmail,
  type PublicPlanLimits,
  type BillingSyncResponse,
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
  findStripeBillingConfig,
  readStripeBillingConfig,
} from "../lib/billing/stripe-config";
import { StripeApiError } from "../lib/billing/stripe-client";
import {
  keepStripePlan,
  readStripeCustomerId,
  startStripePortal,
  startSubscriptionCheckout,
  SubscriptionCheckoutConflict,
  syncStripeSubscriptions,
} from "../lib/billing/stripe-subscriptions";
import {
  constructStripeWebhookEvent,
  processStripeWebhookEvent,
} from "../lib/billing/stripe-webhook";
import { readCurrentBillingSubscriptions } from "../lib/billing/reconcile-subscriptions";
import { readPendingStoreProducts } from "../lib/billing/revenuecat-v2";
import {
  type BillingSubscriptionRow,
  selectBillingSubscriptionSummary,
} from "../lib/billing/subscriptions";
import {
  getOrCreateCurrentUsagePeriod,
  refreshWorkspaceUsageSnapshot,
} from "../lib/billing/usage-periods";
import { errorMessage, log } from "../lib/log";
import { withAuthedTenantDb } from "../lib/with-auth";
import { assertTenantOwner } from "../lib/tenant-context";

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
        input.stripeBillingConfigured &&
        Boolean(input.entitlement.stripeCustomerId),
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
  withAuthedTenantDb(c, async (user, db, space) => {
    try {
      const now = new Date();
      let entitlement: ResolvedUserEntitlement;
      let subscriptions: BillingSubscriptionRow[];
      try {
        subscriptions = await readCurrentBillingSubscriptions(c.env, db.userId, now);
        entitlement = await resolveUserEntitlement(
          c.env.HYPERDRIVE,
          db.userId,
          now,
          { subscriptions },
        );
      } catch (error) {
        throw entitlementBillingError(db.userId, error);
      }

      const storeProducts = readPendingStoreProducts(c.env, subscriptions);
      const quotas = resolvePlanQuota(c.env, entitlement);
      const planFeatures = getPlanFeatures(c.env, entitlement.plan);

      const workspace = await getAgentByName(c.env.UserWorkspace, db.userId);
      const info = await workspace.getWorkspaceInfo();
      await refreshWorkspaceUsageSnapshot(
        db,
        entitlement.period,
        info.totalBytes,
        now,
      );

      const usage = await getOrCreateCurrentUsagePeriod(db, entitlement.period);
      const stripeConfig = findStripeBillingConfig(c.env);
      const stripeBillingConfigured =
        stripeConfig !== null && space.role === "owner";
      const subscription = selectBillingSubscriptionSummary(
        subscriptions,
        now,
        stripeConfig,
        await storeProducts,
      );
      const purchasedCredits = await readPurchasedCreditBalance(db);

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
  withAuthedTenantDb(c, async (user, db, space) => {
    assertTenantOwner(space);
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

    try {
      const url = await startSubscriptionCheckout({
        postgres: c.env.HYPERDRIVE,
        config: readStripeBillingConfig(c.env),
        userId: db.userId,
        userEmail: getStripeCheckoutEmail(user.email),
        ...parsed.data,
      });
      return c.json({ url } satisfies BillingRedirectResponse);
    } catch (error) {
      if (error instanceof SubscriptionCheckoutConflict)
        return c.json({ error: error.message }, 409);
      if (error instanceof StripeApiError) {
        log.warn("billing", "Stripe subscription checkout unavailable", {
          ...parsed.data,
          stripeStatus: error.status,
          error: error.message,
        });
        return c.json(
          { error: "This subscription option is temporarily unavailable." },
          503,
        );
      }
      throw error;
    }
  }),
);

billingRouter.post("/credits/checkout", (c) =>
  withAuthedTenantDb(c, async (user, db, space) => {
    assertTenantOwner(space);
    const parsed = BillingCreditCheckoutRequestSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: "Invalid credit checkout request" }, 400);
    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await readStripeCustomerId(
      c.env.HYPERDRIVE,
      db.userId,
    );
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
  withAuthedTenantDb(c, async (user, db, space) => {
    assertTenantOwner(space);
    const parsed = BillingCreditCheckoutRequestSchema.shape.requestId.safeParse(
      c.req.param("id"),
    );
    if (!parsed.success)
      return c.json({ error: "Credit purchase not found" }, 404);
    return creditTopupResponse(c, () =>
      reconcileCreditTopup({
        postgres: c.env.HYPERDRIVE,
        config: readStripeBillingConfig(c.env),
        userId: db.userId,
        topupId: parsed.data,
      }),
    );
  }),
);

billingRouter.post("/portal", (c) =>
  withAuthedTenantDb(c, async (user, db, space) => {
    assertTenantOwner(space);
    const parsed = BillingPortalRequestSchema.optional().safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return c.json({ error: "Invalid portal request" }, 400);
    }
    const config = readStripeBillingConfig(c.env);
    const stripeCustomerId = await readStripeCustomerId(
      c.env.HYPERDRIVE,
      db.userId,
    );
    if (!stripeCustomerId) {
      return c.json(
        { error: "No Stripe customer is linked to this user" },
        409,
      );
    }

    const url = await startStripePortal(config, stripeCustomerId, parsed.data);
    return c.json({ url } satisfies BillingRedirectResponse);
  }),
);

for (const [path, run] of [
  ["/stripe/sync", syncStripeSubscriptions],
  ["/stripe/keep-plan", keepStripePlan],
] as const) {
  billingRouter.post(path, (c) =>
    withAuthedTenantDb(c, async (user, db, space) => {
      assertTenantOwner(space);
      const customerId = await readStripeCustomerId(c.env.HYPERDRIVE, db.userId);
      if (customerId) {
        await run({
          postgres: c.env.HYPERDRIVE,
          config: readStripeBillingConfig(c.env),
          userId: db.userId,
          customerId,
        });
      }
      return c.json({ synced: true } satisfies BillingSyncResponse);
    }),
  );
}

billingRouter.get("/revenuecat/config", (c) =>
  withAuthedTenantDb(c, async (user, db, space) =>
    c.json(
      space.kind === "organization"
        ? { available: false, appUserId: db.userId, platformApiKeys: { ios: null, android: null } }
        : resolveRevenueCatBillingConfigResponse(c.env, db.userId),
    ),
  ),
);

billingRouter.post("/revenuecat/sync", (c) =>
  withAuthedTenantDb(c, async (user, db, space) => {
    assertTenantOwner(space);
    if (space.kind === "organization")
      return c.json({ error: "Team subscriptions are managed separately", code: "organization_billing_web" }, 409);
    const config = readRevenueCatServerBillingConfig(c.env);
    await syncRevenueCatSubscriber({
      postgres: c.env.HYPERDRIVE,
      config,
      userId: db.userId,
    });
    return c.json({ synced: true } satisfies BillingSyncResponse);
  }),
);

billingRouter.post("/revenuecat/webhook", async (c) => {
  if (
    !verifyRevenueCatWebhookAuthorization(c.env, c.req.header("authorization"))
  ) {
    return c.json({ error: "Invalid RevenueCat webhook authorization" }, 401);
  }

  let payload: ReturnType<typeof constructRevenueCatWebhookEvent>;
  try {
    payload = constructRevenueCatWebhookEvent(await c.req.json());
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 400);
  }

  await processRevenueCatWebhookEvent({
    postgres: c.env.HYPERDRIVE,
    config: readRevenueCatServerBillingConfig(c.env),
    payload,
  });

  return c.json({ received: true });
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
    const reason = errorMessage(error);
    log.warn("billing", "rejected Stripe webhook", { reason });
    return c.json({ error: reason }, 400);
  }

  await processStripeWebhookEvent({
    postgres: c.env.HYPERDRIVE,
    config,
    event,
  });

  return c.json({ received: true });
});
