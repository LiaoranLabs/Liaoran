import type { BillingPlan } from "@liaoran/shared";
import { and, count, eq, isNull } from "drizzle-orm";

import * as schema from "../../db/user/schema";
import type { UserDb } from "../user-db";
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
  | "customAgents"
  | "sandbox";

export interface BillingPlanFeatures {
  maxTasks: number | null;
  maxProjects: number | null;
  skills: boolean;
  mcpAccess: boolean;
  customAgents: boolean;
  sandbox: boolean;
}

export const PLAN_FEATURES = {
  free: {
    maxTasks: 300,
    maxProjects: 5,
    skills: false,
    mcpAccess: false,
    customAgents: false,
    sandbox: false,
  },
  pro: {
    maxTasks: null,
    maxProjects: null,
    skills: true,
    mcpAccess: true,
    customAgents: true,
    sandbox: false,
  },
  max: {
    maxTasks: null,
    maxProjects: null,
    skills: true,
    mcpAccess: true,
    customAgents: true,
    sandbox: true,
  },
} as const satisfies Record<BillingPlan, BillingPlanFeatures>;

export function getPlanFeatures(plan: BillingPlan): BillingPlanFeatures {
  return PLAN_FEATURES[plan];
}

export function assertPlanFeature(
  plan: BillingPlan,
  feature: BillingFeature,
): void {
  if (PLAN_FEATURES[plan][feature]) return;
  throw new BillingLimitError(
    "feature_not_in_plan",
    `${feature} is not included in the ${plan} plan`,
    { plan, feature },
  );
}

export interface PlanFeatureGuardInput {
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
  return {
    entitlement,
    plan: entitlement.plan,
    features: getPlanFeatures(entitlement.plan),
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
  assertPlanFeature(context.plan, input.feature);
  return context;
}
