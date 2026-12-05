import {
  Think,
  type StepContext,
  type ToolCallContext,
  type ToolCallDecision,
  type TurnConfig,
  type TurnContext,
} from "@cloudflare/think";
import { getAgentByName } from "agents";
import type { LanguageModel, UIMessage } from "ai";

import { buildToolSet, type ToolDeps } from "../lib/agent-tools";
import { createEnvelopedWorkspaceTools } from "../lib/agent-tools/workspace-tools";
import type { AiMode } from "../lib/ai-config";
import { serverConfiguredModel } from "../lib/ai-providers";
import { assertCanStartAi, persistStepUsage } from "../lib/billing/ai-usage";
import { createBilledWebSearch } from "../lib/billing/web-search-usage";
import type { BillingPlanFeatures } from "../lib/billing/config";
import { resolvePlanFeaturesOrNull } from "../lib/billing/plan-features";

import { broadcastToUser } from "../lib/broadcast";

import { getTenantDb, type TenantDb } from "../db";
import * as agentTaskService from "../services/agent-task";
import { createTaskDispatcher } from "../services/agent-dispatch";
import {
  assertAgentTaskNotHandedOff,
  TaskOwnerHandoffError,
} from "../services/task-owner-handoff";
import {
  isPlanGateOpen,
  PLAN_GATED_TOOLS,
  planGateLabel,
} from "./plan-gated-tools";
import { getWorkspace } from "@cloudflare/computer";
import type { UserWorkspace } from "./user-workspace";
import { SAFETY_RULES } from "./prompt/core";
import { currentTimeLine, withTurnContext } from "./runtime-context";

export interface SubTaskInput {
  brief: string;
  title?: string;

  userId: string;
  agentId: string;
  parentAgentTaskId: string;
  taskId: string | null;

  recurringTaskScopeId?: string;

  blockedCommentTaskId?: string;
  aiMode?: AiMode;
  provider: string;
  model: string;
  responseLanguage?: string;
  userTimezone: string;
  runtimeContext: string;

  allowedTools: string[];
}

const SUB_META_KEY = "sub-meta";

export class LiaoranSubAgent extends Think<Env> {
  private workspaceOwner: DurableObjectStub<UserWorkspace> | null = null;
  override workspace = getWorkspace(() => this.getWorkspaceOwner());

  private async getWorkspaceOwner(): Promise<DurableObjectStub<UserWorkspace>> {
    if (this.workspaceOwner) return this.workspaceOwner;
    const meta =
      this.subMeta ?? (await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY));
    if (!meta)
      throw new Error("Sub-agent workspace is unavailable before dispatch");
    this.workspaceOwner = await getAgentByName<Env, UserWorkspace>(
      this.env.UserWorkspace,
      meta.userId,
    );
    return this.workspaceOwner;
  }

  override maxSteps = 15;

  private subMeta: SubTaskInput | null = null;

  private subDb: TenantDb | null = null;

  private turnPlanFeatures: BillingPlanFeatures | null = null;

  protected override formatAgentToolInput(input: unknown): UIMessage {
    const envelope = input as SubTaskInput;
    this.subMeta = envelope;
    this.ctx.waitUntil(this.ctx.storage.put(SUB_META_KEY, envelope));
    return {
      id: crypto.randomUUID(),
      role: "user",
      parts: [{ type: "text", text: envelope.brief }],
    };
  }

  override getModel(): LanguageModel {
    return serverConfiguredModel(this.env, this.subMeta?.aiMode);
  }

  override async beforeTurn(ctx: TurnContext): Promise<TurnConfig> {
    const meta =
      this.subMeta ??
      (await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY)) ??
      null;
    if (!meta) {
      throw new Error("LiaoranSubAgent.beforeTurn ran before dispatch");
    }
    this.subMeta = meta;

    const [[db, model, parentRow], userStub, planFeatures, nativeWorkspace] =
      await Promise.all([
        getTenantDb(meta.userId, this.env, {
          agentTaskId: meta.parentAgentTaskId,
        }).then(async (tenantDb) => {
          await tenantDb.sqlTransaction((sql) =>
            assertAgentTaskNotHandedOff(sql, meta.parentAgentTaskId),
          );
          const row = await agentTaskService.getAgentTask(
            tenantDb,
            meta.parentAgentTaskId,
          );
          return [tenantDb, serverConfiguredModel(this.env, meta.aiMode), row] as const;
        }),
        this.getWorkspaceOwner(),
        resolvePlanFeaturesOrNull(this.env.HYPERDRIVE, this.env, meta.userId),
        Promise.resolve(this.workspace),
      ]);
    this.turnPlanFeatures = planFeatures;
    this.subDb = db;

    if (!parentRow) {
      throw new Error(
        "Sub-agent envelope rejected: parentAgentTaskId not found in the user's DB",
      );
    }

    await assertCanStartAi(this.env, meta.userId, db, new Date(), meta.aiMode);
    const allowedTools = meta.allowedTools.filter((name) =>
      isPlanGateOpen(name, this.turnPlanFeatures),
    );
    const deps: ToolDeps = {
      db,
      billingEnv: this.env,
      postgres: this.env.HYPERDRIVE,
      workspace: userStub,
      nativeWorkspace,
      userId: meta.userId,
      userName: null,
      userTimezone: meta.userTimezone,
      agentId: meta.agentId,
      agentName: null,
      agentTaskId: meta.parentAgentTaskId,
      taskId: meta.taskId ?? undefined,
      recurringTaskScopeId: meta.recurringTaskScopeId,
      agentTaskKind: "sub-task",
      requireExplicitTaskId: meta.taskId == null,
      blockedCommentTaskId: meta.blockedCommentTaskId,

      linkCommentsToRun: false,
      broadcast: (event) =>
        broadcastToUser(this.env.UserData, meta.userId, event),
      webSearch: createBilledWebSearch(
        this.env,
        db,
        meta.parentAgentTaskId,
        meta.aiMode,
      ),
      dispatchTask: createTaskDispatcher(this.env, db, {
        userId: meta.userId,
        agentId: meta.agentId,
        responseLanguage: meta.responseLanguage,
      }),
    };

    const system = [
      "You are a sub-agent executing ONE focused subtask delegated by a coordinating agent.",
      "Do exactly what the brief asks using the available tools — no scope beyond it, no questions back (there is no user in this conversation; make reasonable calls and note them).",
      ...(meta.recurringTaskScopeId
        ? [
            `Do not act on any recurring task other than ${meta.recurringTaskScopeId}.`,
          ]
        : []),
      "Finish with a concise result the coordinating agent can use verbatim: what you did, ids you touched, anything it must know.",
      ...(meta.responseLanguage
        ? [`Respond in ${meta.responseLanguage}.`]
        : []),
    ].join("\n");

    return {
      model,
      system: [system, SAFETY_RULES, meta.runtimeContext].join("\n\n"),
      messages: withTurnContext(ctx.messages, [
        currentTimeLine(new Date(), meta.userTimezone),
      ]),
      tools: {
        ...createEnvelopedWorkspaceTools(nativeWorkspace),
        ...buildToolSet(deps, allowedTools),
      },
    };
  }

  override async beforeToolCall(ctx: ToolCallContext): Promise<ToolCallDecision | void> {
    const meta = this.subMeta ?? await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY);
    if (meta) {
      const db = this.subDb ?? await getTenantDb(meta.userId, this.env);
      try {
        await db.sqlTransaction((sql) =>
          assertAgentTaskNotHandedOff(sql, meta.parentAgentTaskId),
        );
      } catch (error) {
        if (!(error instanceof TaskOwnerHandoffError)) throw error;
        this.cancelAllChats();
        return { action: "block", reason: error.message };
      }
    }
    const feature = PLAN_GATED_TOOLS[ctx.toolName];
    if (!feature || this.turnPlanFeatures?.[feature]) return;
    return {
      action: "block",
      reason: `${planGateLabel(feature)} is not included in the user's plan. Complete the subtask without it and note the limitation in your result.`,
    };
  }

  override async onStepFinish(ctx: StepContext): Promise<void> {
    const meta =
      this.subMeta ?? (await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY));
    if (!meta) return;
    const db = this.subDb ?? (await getTenantDb(meta.userId, this.env));
    await persistStepUsage(
      db,
      meta.parentAgentTaskId,
      ctx,
      "LiaoranSubAgent",
      this.env,
      meta.aiMode,
    );
  }
}
