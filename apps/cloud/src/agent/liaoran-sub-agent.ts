/**
 * LiaoranSubAgent — facet child spawned by LiaoranTaskAgent via
 * `runAgentTool`. One focused brief in, one bounded turn, result back
 * to the parent's turn (the agents SDK owns the lifecycle: facet per
 * runId, cancel on parent abort, interruption reconciliation).
 *
 * Deliberately slim: no D1 rows of its own (the parent transcript
 * carries the outcome and usage bills to the PARENT agent_task), no
 * skills / MCP / memory block / compaction, no plan-gated tools (the
 * parent passes its entitlement-filtered tool-name list), and no
 * chatRecovery — an interrupted child surfaces as `interrupted` on the
 * parent, which is the honest outcome for a crashed subtask.
 */
import { Workspace, type WorkspaceFsLike } from "@cloudflare/shell";
import {
  Think,
  type StepContext,
  type ToolCallContext,
  type ToolCallDecision,
  type TurnConfig,
} from "@cloudflare/think";
import { getAgentByName } from "agents";
import type { LanguageModel, UIMessage } from "ai";

import { buildToolSet, type ToolDeps } from "../lib/agent-tools";
import { assertCanStartAi, persistStepUsage } from "../lib/billing/ai-usage";
import type { BillingPlanFeatures } from "../lib/billing/config";
import { resolvePlanFeaturesOrNull } from "../lib/billing/plan-features";
import { serverConfiguredModel } from "../lib/ai-providers";

import { broadcastToUser } from "../lib/broadcast";
import { getUserDataManager } from "../lib/user-data-manager";
import * as agentTaskService from "../services/agent-task";
import { getUserDb, type UserDb } from "../lib/user-db";
import {
  createSwitchableWorkspace,
  type SwitchableWorkspace,
} from "./switchable-workspace";
import {
  isPlanGateOpen,
  PLAN_GATED_TOOLS,
  planGateLabel,
} from "./plan-gated-tools";

export interface SubTaskInput {
  /** Model-authored: complete, self-contained subtask instructions. */
  brief: string;
  title?: string;
  /** Server-injected by the parent — never model-controlled. */
  userId: string;
  agentId: string;
  parentAgentTaskId: string;
  taskId: string | null;
  /** Quiet coordinators may delegate target work, but their child must not
   * write no-op/progress comments back onto the recurring control task. */
  blockedCommentTaskId?: string;
  provider: string;
  model: string;
  responseLanguage?: string;
  /** Parent's entitlement-filtered cloud tool names. */
  allowedTools: string[];
}

const SUB_META_KEY = "sub-meta";

export class LiaoranSubAgent extends Think<Env> {
  // Same late-binding trick as the parent: Think captures `workspace`
  // into its file-tool closures before beforeTurn runs; the proxy lets
  // beforeTurn retarget it to the shared UserWorkspace stub.
  override workspace = createSwitchableWorkspace(
    // Throws on any use before beforeTurn binds it — setup bug, not a
    // runtime condition.
    {} as unknown as WorkspaceFsLike,
  ) as unknown as Workspace;

  /** A subtask is a bounded errand, not an open-ended run. */
  override maxSteps = 15;

  /** Interrupted children report `interrupted` to the parent instead
   * of self-recovering — the parent's turn already moved on. */
  override chatRecovery = false;

  private subMeta: SubTaskInput | null = null;

  /** beforeTurn-resolved per-user DB handle, reused by the per-step
   * billing hook; fresh-resolve fallback after eviction. */
  private subDb: UserDb | null = null;

  /** Set by beforeTurn (see the re-derivation rationale there). */
  private turnPlanFeatures: BillingPlanFeatures | null = null;

  /**
   * runAgentTool delivers the envelope here (sync hook). Keep it on
   * the instance for the turn and mirror it to storage as the
   * eviction fallback — beforeTurn re-reads when the instance is
   * fresh.
   */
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

  /** Sync side-call model; beforeTurn enforces this same AI_PROVIDER tuple. */
  override getModel(): LanguageModel {
    return serverConfiguredModel(this.env);
  }

  override async beforeTurn(): Promise<TurnConfig> {
    const meta =
      this.subMeta ??
      (await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY)) ??
      null;
    if (!meta) {
      throw new Error("LiaoranSubAgent.beforeTurn ran before dispatch");
    }
    this.subMeta = meta;

    const userData = getUserDataManager(this.env);
    // Plan features are re-derived HERE rather than trusting the
    // parent's pre-filtered allowedTools: a second dispatch path (or a
    // future bug) must not turn the envelope into a plan-gate bypass.
    // Fail-closed: null = every gate stays closed.
    const [[db, model, parentRow], userStub, planFeatures] = await Promise.all(
      [
        getUserDb(meta.userId, userData).then(async (userDb) => {
          // Stored TaskMeta provider/model are audit snapshots, not runtime
          // authority: always resolve the current deployment tuple so
          // provider rotations do not brick existing runs.
          const row = await agentTaskService.getAgentTask(
            userDb,
            meta.parentAgentTaskId,
          );
          return [userDb, serverConfiguredModel(this.env), row] as const;
        }),
        getAgentByName(this.env.UserWorkspace, meta.userId),
        resolvePlanFeaturesOrNull(
          this.env.liaoran_control,
          this.env,
          meta.userId,
        ),
      ],
    );
    this.turnPlanFeatures = planFeatures;
    this.subDb = db;

    // Envelope ownership check: the userId picks the per-user DB, so
    // the parent run existing THERE proves the userId↔parentAgentTaskId
    // pairing. Today the only dispatch path is the parent's own
    // delegate tool; this guards any future second path from becoming
    // a cross-tenant workspace/billing redirect.
    if (!parentRow) {
      throw new Error(
        "Sub-agent envelope rejected: parentAgentTaskId not found in the user's DB",
      );
    }

    // Same admission gate as the parent's beforeTurn: a fan-out wave
    // must not run inference for a user who is already over their AI
    // budget. Throwing here fails the child turn; the parent surfaces
    // it as the delegate tool result.
    await assertCanStartAi(this.env, meta.userId, db);
    const allowedTools = meta.allowedTools.filter((name) =>
      isPlanGateOpen(name, this.turnPlanFeatures),
    );
    (this.workspace as unknown as SwitchableWorkspace).switchTo(
      userStub as unknown as Workspace,
    );

    const deps: ToolDeps = {
      db,
      billingEnv: this.env,
      controlDb: this.env.liaoran_control,
      workspace: this.workspace,
      userId: meta.userId,
      userName: null,
      agentId: meta.agentId,
      agentName: null,
      agentTaskId: meta.parentAgentTaskId,
      taskId: meta.taskId ?? undefined,
      agentTaskKind: "sub-task",
      requireExplicitTaskId: meta.taskId == null,
      blockedCommentTaskId: meta.blockedCommentTaskId,
      // See ToolDeps.linkCommentsToRun — a run-linked child comment
      // would suppress the parent's own closing question comment.
      linkCommentsToRun: false,
      broadcast: (event) =>
        broadcastToUser(this.env.UserData, meta.userId, event),
      braveSearchApiKey:
        (this.env as { BRAVE_SEARCH_API_KEY?: string })
          .BRAVE_SEARCH_API_KEY ?? null,
    };

    const system = [
      "You are a sub-agent executing ONE focused subtask delegated by a coordinating agent.",
      "Do exactly what the brief asks using the available tools — no scope beyond it, no questions back (there is no user in this conversation; make reasonable calls and note them).",
      "Finish with a concise result the coordinating agent can use verbatim: what you did, ids you touched, anything it must know.",
      ...(meta.responseLanguage
        ? [`Respond in ${meta.responseLanguage}.`]
        : []),
    ].join("\n");

    return {
      model,
      system,
      tools: buildToolSet(deps, allowedTools),
    };
  }

  /**
   * Final plan-gate backstop, mirroring the parent: even if a gated
   * tool ever gets registered on a child (future built-ins, new
   * dispatch paths), the call is denied here. The reason is
   * child-appropriate — there is no user in this conversation to ask
   * about upgrading, so the directive is "finish without it".
   */
  override beforeToolCall(ctx: ToolCallContext): ToolCallDecision | void {
    const feature = PLAN_GATED_TOOLS[ctx.toolName];
    if (!feature || this.turnPlanFeatures?.[feature]) return;
    return {
      action: "block",
      reason: `${planGateLabel(feature)} is not included in the user's plan. Complete the subtask without it and note the limitation in your result.`,
    };
  }

  /**
   * Bill the child's inference to the PARENT agent_task, one atomic
   * SQL increment per step (see persistStepUsage — the parent bills
   * through the same helper, so the two agents can't drift). The
   * parent's settle path converts row totals to credits; no separate
   * settlement here.
   */
  override async onStepFinish(ctx: StepContext): Promise<void> {
    const meta =
      this.subMeta ?? (await this.ctx.storage.get<SubTaskInput>(SUB_META_KEY));
    if (!meta) return;
    const db =
      this.subDb ?? (await getUserDb(meta.userId, getUserDataManager(this.env)));
    await persistStepUsage(db, meta.parentAgentTaskId, ctx, "LiaoranSubAgent");
  }
}
