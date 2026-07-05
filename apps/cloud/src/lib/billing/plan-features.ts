import type { BillingPlan } from "@liaoran/shared";
import { and, count, eq, isNull } from "drizzle-orm";

import * as schema from "../../db/user/schema";
import { errorMessage, log } from "../log";
import type { UserDb } from "../user-db";
import {
  readPlanConfig,
  type BillingPlanFeatures,
} from "./config";
import {
  resolveUserEntitlement,
  type ResolvedUserEntitlement,
} from "./entitlements";
import {
  BillingLimitError,
  entitlementBillingError,
  errorDetails,
} from "./errors";

export type BillingFeature =
  | "skills"
  | "mcpAccess"
  | "codeExecution"
  | "webAccess"
  | "customAgents"
  | "sandbox";

export function getPlanFeatures(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
  plan: BillingPlan,
): BillingPlanFeatures {
  const config = readPlanConfig(env)[plan];
  return {
    maxTasks: config.maxTasks,
    maxProjects: config.maxProjects,
    skills: config.skills,
    mcpAccess: config.mcpAccess,
    codeExecution: config.codeExecution,
    webAccess: config.webAccess,
    customAgents: config.customAgents,
    sandbox: config.sandbox,
  };
}

/**
 * Resolve the user's plan features, failing CLOSED: any resolution
 * error returns null — callers treat null as "every gated feature
 * off" for their scope instead of failing the run. One control-D1
 * read; both agent DOs (parent beforeTurn and sub-agent beforeTurn)
 * funnel through here.
 */
export async function resolvePlanFeaturesOrNull(
  controlDb: D1Database,
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
  userId: string,
): Promise<BillingPlanFeatures | null> {
  try {
    const entitlement = await resolveUserEntitlement(controlDb, userId);
    return getPlanFeatures(env, entitlement.plan);
  } catch (error) {
    log.warn("billing", "plan feature resolution failed", {
      userId,
      error: errorMessage(error),
    });
    return null;
  }
}

export function assertPlanFeature(
  plan: BillingPlan,
  features: BillingPlanFeatures,
  feature: BillingFeature,
): void {
  if (features[feature]) return;
  throw new BillingLimitError(
    "feature_not_in_plan",
    `${feature} is not included in the ${plan} plan`,
    { plan, feature },
  );
}

export interface PlanFeatureGuardInput {
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  controlDb: D1Database;
  userId: string;
  db: UserDb;
  now?: Date;
}

export interface TaskPlanFeatureGuardInput extends PlanFeatureGuardInput {
  candidateTaskId?: string | null;
}

export interface PlanFeatureGuardContext {
  entitlement: ResolvedUserEntitlement;
  plan: BillingPlan;
  features: BillingPlanFeatures;
}

async function resolveGuardContext(
  input: Omit<PlanFeatureGuardInput, "db">,
): Promise<PlanFeatureGuardContext> {
  let entitlement: ResolvedUserEntitlement;
  try {
    entitlement = await resolveUserEntitlement(
      input.controlDb,
      input.userId,
      input.now,
    );
  } catch (error) {
    throw entitlementBillingError(input.userId, error);
  }
  let features: BillingPlanFeatures;
  try {
    features = getPlanFeatures(input.env, entitlement.plan);
  } catch (error) {
    throw entitlementBillingError(input.userId, error);
  }
  return {
    entitlement,
    plan: entitlement.plan,
    features,
  };
}

async function countLiveUserTasks(db: UserDb): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.kind, "user"), isNull(schema.tasks.deletedAt)));
  return row?.value ?? 0;
}

async function hasLiveTask(db: UserDb, taskId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, taskId), isNull(schema.tasks.deletedAt)))
    .limit(1);
  return !!row;
}

async function countLiveProjects(db: UserDb): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.projects)
    .where(isNull(schema.projects.deletedAt));
  return row?.value ?? 0;
}

export async function assertCanCreateTask(
  input: TaskPlanFeatureGuardInput,
): Promise<PlanFeatureGuardContext> {
  const context = await resolveGuardContext(input);
  const limit = context.features.maxTasks;
  if (limit == null) return context;

  if (input.candidateTaskId) {
    const existing = await hasLiveTask(input.db, input.candidateTaskId).catch(
      (error) => {
        throw new BillingLimitError(
          "billing_entitlement_unavailable",
          "Task quota metadata is unavailable",
          {
            userId: input.userId,
            taskId: input.candidateTaskId,
            ...errorDetails(error),
          },
        );
      },
    );
    if (existing) return context;
  }

  const current = await countLiveUserTasks(input.db).catch((error) => {
    throw new BillingLimitError(
      "billing_entitlement_unavailable",
      "Task quota metadata is unavailable",
      { userId: input.userId, ...errorDetails(error) },
    );
  });
  if (current >= limit) {
    throw new BillingLimitError(
      "task_count_exceeded",
      "This plan has reached its task limit",
      { userId: input.userId, plan: context.plan, current, limit },
    );
  }
  return context;
}

export async function assertCanCreateProject(
  input: PlanFeatureGuardInput,
): Promise<PlanFeatureGuardContext> {
  const context = await resolveGuardContext(input);
  const limit = context.features.maxProjects;
  if (limit == null) return context;

  const current = await countLiveProjects(input.db).catch((error) => {
    throw new BillingLimitError(
      "billing_entitlement_unavailable",
      "Project quota metadata is unavailable",
      { userId: input.userId, ...errorDetails(error) },
    );
  });
  if (current >= limit) {
    throw new BillingLimitError(
      "project_count_exceeded",
      "This plan has reached its project limit",
      { userId: input.userId, plan: context.plan, current, limit },
    );
  }
  return context;
}

export async function assertCanUseBillingFeature(
  input: Omit<PlanFeatureGuardInput, "db"> & { feature: BillingFeature },
): Promise<PlanFeatureGuardContext> {
  const context = await resolveGuardContext(input);
  assertPlanFeature(context.plan, context.features, input.feature);
  return context;
}
