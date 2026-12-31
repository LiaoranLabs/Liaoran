import { AsyncLocalStorage } from "node:async_hooks";
import {
  defaultContextOverflowClassifier,
  Session,
  Think,
  skills,
  type ChatErrorClassification,
  type ChatErrorContext,
  type ChatRecoveryConfig,
  type ChatRecoveryContext,
  type ChatRecoveryOptions,
  type ContextOverflowConfig,
  type StepContext,
  type ThinkSubmissionInspection,
  type ToolCallContext,
  type ToolCallDecision,
  type TurnConfig,
  type TurnContext,
} from "@cloudflare/think";
import { kindDef } from "@liaoran/agent-core";
import { DAY_MS } from "@liaoran/shared";
import { BRIEF_MESSAGE_METADATA } from "@liaoran/shared/agent/brief-display";
import {
  historyContextAt,
  type AgentHistoryPage,
} from "@liaoran/shared/agent/history";
import { Type } from "@sinclair/typebox";
import { getAgentByName, type AgentToolRunStatus, type Connection, type ConnectionContext } from "agents";
import { createCompactFunction } from "agents/sessions";
import type { ContextConfig } from "agents/context";
import { Browser, browserRun } from "agents/browser";
import { browserTool } from "agents/browser/ai-sdk";
import {
  generateText,
  tool,
  type LanguageModel,
  type ToolSet,
  type UIMessage,
} from "ai";

import { postAgentComment } from "../lib/agent-comment";
import {
  latestUserTextFromMessages,
  normalizeResponseLanguage,
  resolveResponseLanguage,
  shouldUseStoredLanguagePreference,
} from "../lib/agent-language";
import { buildToolSet, type ToolDeps } from "../lib/agent-tools";
import {
  buildMcpToolSet,
  MCP_TOOL_TOGGLE,
  shouldEnableMcpTools,
} from "../lib/agent-tools/mcp";
import { typeboxSchema } from "../lib/agent-tools/schema";
import { SKILL_TOOL_NAMES } from "../lib/agent-tools/skill-tools";
import {
  createEnvelopedWorkspaceTools,
  createModelWorkspaceTools,
} from "../lib/agent-tools/workspace-tools";
import type { AiMode } from "../lib/ai-config";
import { serverConfiguredModel } from "../lib/ai-providers";
import { assertTenantAvailable } from "../lib/account-state";
import { resolveAuth } from "../lib/auth";
import { assertTenantRequestAllowed, getTenantContextById, TenantAccessError, tenantContextForUser } from "../lib/tenant-context";
import { agentActorForTurn, needsDispatchMarker } from "./actor";
import { CLOUD_TOOL_NAMES } from "../lib/ai-tools";
import { assertCanStartAi, persistStepUsage } from "../lib/billing/ai-usage";
import { createBilledWebSearch } from "../lib/billing/web-search-usage";
import type { BillingPlanFeatures } from "../lib/billing/config";
import { BillingLimitError } from "../lib/billing/errors";
import {
  assertCanUseBillingFeature,
  resolvePlanFeaturesOrNull,
  type BillingFeature,
} from "../lib/billing/plan-features";
import { broadcastToUser } from "../lib/broadcast";
import { persistBlockedAiTurn } from "./billing-block";
import { LiaoranSubAgent, type SubTaskInput } from "./liaoran-sub-agent";
import { loadProjectMemory, writeProjectMemory } from "./memory-context";
import {
  isPlanGateOpen,
  PLAN_GATED_TOOLS,
  planGateUserQuestion,
} from "./plan-gated-tools";
import { sandboxKeyForUser } from "./sandbox/provision";
import { snapshotSandbox } from "./sandbox/snapshot";
import {
  agentSandboxEnabled,
  createSandboxToolDeps,
  getSandboxCommandJob,
} from "./sandbox/tool-deps";
import { commandJobOutcome, commandJobPending } from "./sandbox/command-job";
import {
  planGateRunPolicy,
  quietScheduledAutomationForMessage,
  scheduledRunCompletion,
  SCHEDULED_RUN_FINISH_TOOL,
  settledRunSummary,
  shouldSettleTaskStep,
  shouldStampTaskForReview,
  taskAutomationSettlementPolicy,
} from "./scheduled-automation";

import type { SkillSource } from "agents/skills";
import { runner } from "agents/skills/runner";
import { WORKSPACE_SKILLS_DIR } from "@liaoran/shared/files/workspace-skills";
import { createComputerWorkspace } from "./computer-workspace";
import { getWorkspace } from "@cloudflare/computer";
import { createGlobalDb, getTenantDb, type TenantDb } from "../db";
import * as globalSchema from "../db/schema/global";
import { errorMessage, log } from "../lib/log";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import { AGENT_SCHEDULES } from "../scheduling/definitions";
import * as agentService from "../services/agent";
import {
  assertAgentTaskNotHandedOff,
  TaskOwnerHandoffError,
} from "../services/task-owner-handoff";
import {
  commentTriggeredBrief,
  createTaskDispatcher,
  readTaskAiMode,
} from "../services/agent-dispatch";
import {
  ensureTaskQuestionComment,
  resolvePersistedTaskComments,
  settleTaskRunQuestion,
  type PostedTaskComment,
  type TaskRunQuestionSettlement,
} from "../services/agent-question-settlement";
import * as agentTaskService from "../services/agent-task";
import type { MemoryWorkspace } from "../services/memory-reference";
import * as projectService from "../services/project";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import { rollRecurrenceAfterExecutionRun } from "../services/task-workflow";
import {
  installTerminalHistory,
  readTerminalHistory,
  terminalHistoryFrame,
} from "./terminal-history";
import * as userService from "../services/user";
import { listUserLabelNames } from "../services/label";
import { getUserLanguagePreference } from "../services/user-language-preference";
import { getUserTimezonePreference } from "../services/user-timezone-preference";
import {
  assembleSystemPrompt,
  buildTurnContextLines,
  buildWorkspacePrimer,
  SANDBOX_BLOCKED_REASON,
} from "./prompt/assemble";
import { buildRuntimeContext, withTurnContext } from "./runtime-context";
import type { UserWorkspace } from "./user-workspace";

export interface TaskMeta {
  userId: string;
  initiatedByUserId?: string;
  delegatedAutomation?: boolean;
  agentId: string;
  agentTaskId: string;

  taskId: string | null;

  kind: string;

  brief: string;

  scheduledAutomation?: boolean;

  quietScheduledAutomation?: boolean;
  aiMode?: AiMode;
  provider: string;
  model: string;
  responseLanguage?: string;

  responseLanguageObservedAt?: number;
  startedAt: number;
}

const META_KEY = "meta";
const TURN_POSTED_COMMENTS_KEY = "turn-posted-comments";

const DISPATCH_TURN_PREFIX = "dispatch-turn:";
const SANDBOX_JOB_WAIT_PREFIX = "sandbox-job-wait:";

interface SandboxJobWait {
  scheduleId: string;
  dispatchTurn: boolean;
  actorUserId?: string;
  cancelRequested?: boolean;
}

interface TurnPostedCommentsState {
  agentTaskId: string;
  turnOrdinal: number;
  userMessageId: string;
  comments: PostedTaskComment[];
}

const GC_STALE_LIMIT_MS = 730 * DAY_MS;

const COMPACT_AFTER_TOKENS = 100_000;

const LIVE_SUB_AGENT_STATUSES: readonly AgentToolRunStatus[] = [
  "starting",
  "running",
];
type SubAgentReapScope = "live" | "terminal" | "all";

function errorCauseDetail(err: unknown): string | undefined {
  const cause = err instanceof Error ? err.cause : undefined;
  if (cause == null) return undefined;
  try {
    return JSON.stringify(cause, Object.getOwnPropertyNames(cause)).slice(
      0,
      4000,
    );
  } catch {
    return String(cause).slice(0, 4000);
  }
}

function isRunLive(status: string | null | undefined): boolean {
  return status === "pending" || status === "running";
}

function extractAssistantText(message: UIMessage): string {
  return message.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
}

function latestUserMessage(messages: readonly UIMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user" && message.id) return message;
  }
}

export class LiaoranTaskAgent extends Think<Env> {
  private readonly messageActor = new AsyncLocalStorage<string>();
  private workspaceOwner: DurableObjectStub<UserWorkspace> | null = null;
  private purgedForAccountDeletion = false;
  override workspace = getWorkspace(() => this.getWorkspaceOwner());
  private codeTools: ToolSet = {};
  private readonly computer = createComputerWorkspace(
    this.ctx.storage,
    this.env.LOADER,
    () => this.codeTools,
    this.workspace,
  );

  private readonly browser = new Browser({
    provider: browserRun(this.env.BROWSER),
  });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.lifecycle.use(this.browser);
    const onConnect = this.onConnect.bind(this);
    this.onConnect = async (connection: Connection, context: ConnectionContext) => {
      const access = await this.authorizeRequest(context.request);
      connection.setState({ ...(connection.state as Record<string, unknown> | null), liaoranAccess: { actorUserId: access.actorUserId, tenantId: access.tenantId } });
      await this.env.UserData.get(this.env.UserData.idFromName(access.tenantId)).registerAgentConnection(access.tenantId, this.name, access.actorUserId);
      await onConnect(connection, context);
    };
    const onClose = this.onClose.bind(this);
    this.onClose = async (connection, code, reason, wasClean) => {
      await onClose(connection, code, reason, wasClean);
      const identity = (connection.state as { liaoranAccess?: { actorUserId: string; tenantId: string } } | null)?.liaoranAccess;
      if (!identity) return;
      const others = [...this.getConnections<{ liaoranAccess?: { actorUserId: string } }>()].some((other) => other.id !== connection.id && other.state?.liaoranAccess?.actorUserId === identity.actorUserId);
      if (!others) await this.env.UserData.get(this.env.UserData.idFromName(identity.tenantId)).unregisterAgentConnection(identity.tenantId, this.name, identity.actorUserId);
    };
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      if (new URL(request.url).searchParams.get("__agents_transport") === "capnweb")
        return Response.json({ error: "Unsupported agent transport" }, { status: 400 });
      const access = await this.authorizeRequest(request);
      return await this.messageActor.run(access.actorUserId, () => super.fetch(request));
    } catch (error) {
      if (error instanceof TenantAccessError) return error.getResponse();
      throw error;
    }
  }

  private async authorizeRequest(request: Request) {
    const headers = new Headers(request.headers);
    const token = new URL(request.url).searchParams.get("token");
    if (token && !headers.has("authorization")) headers.set("authorization", `Bearer ${token}`);
    const auth = await resolveAuth(this.env, headers);
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) throw new TenantAccessError(404, "agent_task_missing", "Agent task not found");
    const context = await tenantContextForUser(this.env.HYPERDRIVE, auth.user, meta.userId);
    assertTenantRequestAllowed(context, request);
    return context;
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    const connection = [...this.getConnections<{ liaoranAccess?: { actorUserId: string; tenantId: string } }>()].find((candidate) => candidate === ws);
    const identity = connection?.state?.liaoranAccess;
    if (!identity) {
      ws.close(1008, "Authentication required");
      return;
    }
    try {
      const context = await getTenantContextById(this.env.HYPERDRIVE, identity.actorUserId, identity.tenantId);
      if (context.role === "viewer") {
        let type: unknown;
        if (typeof message === "string") {
          try { type = JSON.parse(message)?.type; } catch {}
        }
        if (type !== "stream-resume-request" && type !== "stream-resume-ack") {
          ws.close(1008, "Read-only space");
          return;
        }
      }
      await this.messageActor.run(identity.actorUserId, () => this.lifecycle.webSocketMessage(ws, message));
    } catch (error) {
      if (error instanceof TenantAccessError) {
        ws.close(1008, "Space access changed");
        return;
      }
      throw error;
    }
  }

  async disconnectMember(actorUserId?: string): Promise<void> {
    for (const connection of this.getConnections<{ liaoranAccess?: { actorUserId: string } }>())
      if (!actorUserId || connection.state?.liaoranAccess?.actorUserId === actorUserId)
        connection.close(1008, "Space access changed");
  }

  private getRunDb(meta: TaskMeta): Promise<TenantDb> {
    return getTenantDb(meta.userId, this.env, { agentTaskId: meta.agentTaskId });
  }

  private async getWorkspaceOwner(): Promise<DurableObjectStub<UserWorkspace>> {
    if (this.workspaceOwner) return this.workspaceOwner;
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) throw new Error("Workspace is unavailable before dispatch");
    this.workspaceOwner = await getAgentByName<Env, UserWorkspace>(
      this.env.UserWorkspace,
      meta.userId,
    );
    return this.workspaceOwner;
  }

  override maxSteps = 50;

  maxConcurrentAgentTools = 4;

  override async onStart() {
    await super.onStart();
    installTerminalHistory(this);
  }

  override broadcast(
    message: string | ArrayBuffer | ArrayBufferView,
    without?: string[],
  ) {
    super.broadcast(terminalHistoryFrame(message, this.messages), without);
  }

  async getTerminalHistory(before?: string): Promise<AgentHistoryPage> {
    return readTerminalHistory(this.session, this.messages, before);
  }

  override chatRecovery: ChatRecoveryConfig = {
    maxAttempts: 3,
    onExhausted: async (ctx) => {
      const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
      if (!meta) return;
      log.warn("LiaoranTaskAgent", "chat recovery exhausted", {
        agentTaskId: meta.agentTaskId,
        reason: ctx.reason,
        attempt: ctx.attempt,
        requestId: ctx.requestId,
      });
      await this.failStartTaskIfStillActive(
        meta,
        new Error(`turn recovery exhausted: ${ctx.reason}`),
      );
    },
  };

  override contextOverflow: ContextOverflowConfig = {
    reactive: true,
    maxRetries: 1,
  };

  override classifyChatError(error: unknown): ChatErrorClassification | void {
    return defaultContextOverflowClassifier(error);
  }

  private turnPostedTaskComments: PostedTaskComment[] = [];
  private turnOrdinal = 0;

  private turnUserMessageId = "";

  private ensuredProjectDirs = new Set<string>();

  private turnPlanFeatures: BillingPlanFeatures | null = null;

  private turnMeta: TaskMeta | null = null;

  private turnQuietScheduledAutomation = false;
  private turnContext: { userMessageId: string; lines: string[] } | null = null;

  private turnScheduledAutomation = false;

  private turnRecurringTask = false;

  private get turnAnyScheduledAutomation(): boolean {
    return this.turnScheduledAutomation || this.turnQuietScheduledAutomation;
  }

  private blockedCommentTaskIdFor(meta: TaskMeta): string | undefined {
    return this.turnQuietScheduledAutomation
      ? (meta.taskId ?? undefined)
      : undefined;
  }

  private clearTurnAutomationMarkers(): void {
    if (!this.turnUserMessageId) return;
    this.ctx.waitUntil(
      this.ctx.storage
        .delete(`${DISPATCH_TURN_PREFIX}${this.turnUserMessageId}`)
        .catch(() => {}),
    );
  }

  private turnDb: TenantDb | null = null;

  private turnPlanGateWarned = false;

  private turnPlanGateParked = false;

  override async getSkills(): Promise<SkillSource[]> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return [];
    const allowed = await assertCanUseBillingFeature({
      env: this.env,
      postgres: this.env.HYPERDRIVE,
      userId: meta.userId,
      feature: "skills",
    })
      .then(() => true)
      .catch((error) => {
        if (error instanceof BillingLimitError) return false;
        throw error;
      });
    return allowed
      ? [
          skills.workspace(this.workspace, {
            root: WORKSPACE_SKILLS_DIR,
            id: "liaoran-user-workspace",
          }),
        ]
      : [];
  }

  override getSkillScriptRunner() {
    return runner({
      loader: this.env.LOADER,
      workspace: "read-write",
      workspaceInstance: this.workspace,
      tools: () => this.codeTools,
    });
  }

  override configureSession(session: Session): Session {
    const originalAppend = session.appendMessage.bind(session);
    session.appendMessage = (message, parentId) => {
      const meta = (message as { metadata?: unknown }).metadata;
      const existing =
        meta && typeof meta === "object"
          ? (meta as Record<string, unknown>)
          : {};
      const actorUserId = message.role === "user" ? this.messageActor?.getStore() : undefined;
      const stamped = {
        ...message,
        metadata: {
          ...existing,
          ...(actorUserId ? { actorUserId } : {}),
          createdAt:
            typeof existing.createdAt === "string"
              ? existing.createdAt
              : new Date().toISOString(),
          terminalContext: historyContextAt(this.messages),
        },
      };

      if (stamped.role === "user") {
        this.ctx.waitUntil(
          this.captureChatTitle(stamped).catch((err: unknown) => {
            log.warn("LiaoranTaskAgent", "captureChatTitle failed", {
              error: err instanceof Error ? err.message : String(err),
            });
          }),
        );
      }

      return originalAppend(stamped, parentId);
    };

    return session
      .onCompaction(
        createCompactFunction({
          summarize: async (prompt) => {
            const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
            if (!meta)
              throw new Error("Compaction requires task billing context");
            const db = this.turnDb ?? (await this.getRunDb(meta));
            const mode = meta.taskId ? await readTaskAiMode(this.env, db, meta.taskId) : meta.aiMode;
            await assertCanStartAi(this.env, meta.userId, db, new Date(), mode);
            const result = await generateText({
              model: serverConfiguredModel(this.env, mode),
              prompt,
              onStepFinish: (step) =>
                persistStepUsage(
                  db,
                  meta.agentTaskId,
                  step,
                  "LiaoranTaskAgent",
                  this.env,
                  mode,
                ),
            });
            return result.text;
          },
        }),
      )
      .compactAfter(COMPACT_AFTER_TOKENS);
  }

  override configureContext(): ContextConfig[] {
    return [
      {
        label: "memory",
        description:
          "Curated long-term memory for this run's project — shared across runs and agents. Keep it a current, deduplicated digest.",
        provider: {
          get: async () => {
            const target = await this.resolveMemoryTarget();
            return target ? loadProjectMemory(target.workspace, target) : null;
          },
          set: async (content: string) => {
            const target = await this.resolveMemoryTarget();
            if (!target)
              throw new Error(
                "memory block unavailable: this run has no project binding",
              );
            await writeProjectMemory(target.workspace, target, content);
          },
        },
      },
    ];
  }

  private async resolveMemoryTarget(): Promise<{
    workspace: MemoryWorkspace;
    projectId: string;
    projectName: string;
  } | null> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta?.taskId) return null;
    const db = await this.getRunDb(meta);
    const task = await taskService.getTask(db, meta.taskId).catch(() => null);
    if (!task?.projectId) return null;
    const project = await projectService
      .getProject(db, task.projectId)
      .catch(() => null);
    if (!project?.name) return null;
    const stub = await this.getWorkspaceOwner();
    return {
      workspace: stub as unknown as MemoryWorkspace,
      projectId: task.projectId,
      projectName: project.name,
    };
  }

  private async captureChatTitle(message: {
    parts: ReadonlyArray<{ type: string; text?: string }>;
  }) {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta || meta.kind !== "chat") return;

    const text = message.parts
      .flatMap((p) =>
        p.type === "text" && typeof p.text === "string" ? [p.text] : [],
      )
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return;

    const title = text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;

    const db = await this.getRunDb(meta);
    await agentTaskService.setSummaryIfNull(db, meta.agentTaskId, title);
  }

  override getModel(): LanguageModel {
    return serverConfiguredModel(this.env, this.turnMeta?.aiMode);
  }

  override getSystemPrompt() {
    return "";
  }

  override async beforeTurn(ctx: TurnContext): Promise<TurnConfig> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) {
      throw new Error("LiaoranTaskAgent.beforeTurn ran before startTask");
    }

    const db = await this.getRunDb(meta);
    this.turnDb = db;
    if (meta.taskId) meta.aiMode = await readTaskAiMode(this.env, db, meta.taskId);
    await db.sqlTransaction((sql) =>
      assertAgentTaskNotHandedOff(sql, meta.agentTaskId),
    );

    try {
      await assertCanStartAi(this.env, meta.userId, db, new Date(), meta.aiMode);
    } catch (error) {
      if (error instanceof BillingLimitError) {
        log.warn("LiaoranTaskAgent", "AI start blocked by billing", {
          agentTaskId: meta.agentTaskId,
          taskId: meta.taskId,
          userId: meta.userId,
          code: error.code,
          details: error.details,
        });
        await persistBlockedAiTurn({
          db,
          meta,
          error,
          broadcastFailure: (event) =>
            broadcastToUser(this.env.UserData, meta.userId, event),
          waitUntil: (promise) => this.ctx.waitUntil(promise),
        });
      }
      throw error;
    }

    const running = await agentTaskService.markAgentTaskRunning(
      db,
      meta.agentTaskId,
    );
    // Existing sockets or queued submissions can outlive a soft deletion.
    if (!running) throw new Error("Agent task not found or deleted");

    if (running?.previousStatus === "pending") {
      log.info("LiaoranTaskAgent", "run started", {
        agentTaskId: meta.agentTaskId,
        kind: meta.kind,
        pendingMs: Date.now() - new Date(running.createdAt).getTime(),
      });
    }

    await this.scheduleEvery(
      AGENT_SCHEDULES.heartbeat.intervalSeconds,
      AGENT_SCHEDULES.heartbeat.callback,
    );
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, meta.userId, {
        type: "agent.started",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
        taskId: meta.taskId,
      }),
    );

    const globalDb = createGlobalDb(this.env.HYPERDRIVE, {
      schema: globalSchema,
    });

    const model = serverConfiguredModel(this.env, meta.aiMode);
    const [
      userRow,
      agent,
      task,
      planFeatures,
      languagePreference,
      [timezonePreference, projects, labelNames, snapshotRows],
      nativeWorkspace,
    ] = await Promise.all([
      userService.getCurrentUser(globalDb, meta.userId).catch(() => null),
      agentService.getAgent(db, meta.agentId),
      meta.taskId
        ? taskService.getTask(db, meta.taskId).catch(() => null)
        : Promise.resolve(null),
      resolvePlanFeaturesOrNull(this.env.HYPERDRIVE, this.env, meta.userId),
      getUserLanguagePreference(db).catch((error) => {
        log.warn("LiaoranTaskAgent", "user language preference read failed", {
          agentTaskId: meta.agentTaskId,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }),
      db
        .sqlTransaction(() =>
          Promise.all([
            getUserTimezonePreference(db),
            projectService.listUserProjects(db),
            listUserLabelNames(db),
            taskService.listOpenTaskSnapshotRows(db),
          ]),
        )
        .catch(
          () =>
            [
              null,
              [],
              { label: [] as string[], context: [] as string[] },
              [],
            ] as const,
        ),
      Promise.resolve(this.workspace),
    ]);
    const userTimezone = timezonePreference ?? task?.timezone ?? "UTC";
    const runtimeContext = buildRuntimeContext({
      timezone: userTimezone,
      planFeatures,
      projects: projects.map((project) => project.name),
      labels: labelNames.label,
      contexts: labelNames.context,
    });

    const projectDir = task?.projectId
      ? await projectWorkspaceService.resolveProjectDir(db, task.projectId)
      : null;

    const userStub = await this.getWorkspaceOwner();

    if (projectDir && !this.ensuredProjectDirs.has(projectDir)) {
      await userStub
        .mkdir(projectDir, { recursive: true })
        .then(() => this.ensuredProjectDirs.add(projectDir))
        .catch(() => {});
    }
    log.info("LiaoranTaskAgent", "beforeTurn", {
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId,
      userId: meta.userId,
    });

    const turnOrdinal = (running?.turnCount ?? 0) + 1;
    this.turnOrdinal = turnOrdinal;
    const userMessage = latestUserMessage(this.messages);
    const userMessageId = userMessage?.id ?? `${meta.startedAt}:${turnOrdinal}`;
    this.turnUserMessageId = userMessageId;
    const sandboxWaitKey = `${SANDBOX_JOB_WAIT_PREFIX}${userMessageId}`;
    await this.ctx.storage.delete(sandboxWaitKey);

    const dispatchTurn =
      needsDispatchMarker(meta) &&
      (await this.ctx.storage.get<boolean>(
        `${DISPATCH_TURN_PREFIX}${userMessageId}`,
      )) === true;
    this.turnScheduledAutomation =
      dispatchTurn && meta.scheduledAutomation === true;
    const actor = agentActorForTurn(meta, userMessage?.metadata, dispatchTurn);
    const actorUserId = actor?.kind === "member" ? actor.userId : undefined;
    this.turnQuietScheduledAutomation = quietScheduledAutomationForMessage({
      quietRun: meta.quietScheduledAutomation === true,
      quietMessage: dispatchTurn,
    });
    this.turnRecurringTask = meta.kind === "task" && task?.recurrence != null;

    const storedTurnComments =
      await this.ctx.storage.get<TurnPostedCommentsState>(
        TURN_POSTED_COMMENTS_KEY,
      );
    const storedTurnMatches =
      storedTurnComments?.agentTaskId === meta.agentTaskId &&
      storedTurnComments.turnOrdinal === turnOrdinal &&
      storedTurnComments.userMessageId === userMessageId &&
      Array.isArray(storedTurnComments.comments);
    this.turnPostedTaskComments = storedTurnMatches
      ? storedTurnComments.comments
      : [];
    const deps: ToolDeps = {
      userTimezone,
      noteCommentIntent: async (comment) => {
        await this.recordTurnCommentIntent(meta, comment);
      },
      db,
      billingEnv: this.env,
      postgres: this.env.HYPERDRIVE,
      workspace: userStub,
      nativeWorkspace,
      userId: meta.userId,
      actorUserId,
      userName: userRow?.name ?? null,
      agentId: meta.agentId,
      agentName: agent?.name ?? null,
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId ?? undefined,
      agentTaskKind: meta.kind,
      requireExplicitTaskId: meta.taskId == null,
      blockedCommentTaskId: this.blockedCommentTaskIdFor(meta),
      broadcast: (event) =>
        broadcastToUser(this.env.UserData, meta.userId, event),

      webSearch: createBilledWebSearch(
        this.env,
        db,
        meta.agentTaskId,
        meta.aiMode,
      ),
      dispatchTask: createTaskDispatcher(this.env, db, {
        userId: meta.userId,
        actor,
        agentId: meta.agentId,
        responseLanguage: meta.responseLanguage,
      }),
      browser:
        this.env.BROWSER && this.env.LOADER
          ? browserTool({ browser: this.browser, loader: this.env.LOADER })
          : undefined,
    };

    const configuredTools = agent?.botConfig?.tools ?? [];
    const configuredToolSet =
      configuredTools.length > 0 ? new Set(configuredTools) : null;
    const latestUserText =
      latestUserTextFromMessages(ctx.messages) ?? meta.brief;
    const mcpEnabled = shouldEnableMcpTools(configuredTools, latestUserText);
    const baseAllowedTools = configuredToolSet
      ? configuredTools.filter((name) => name !== MCP_TOOL_TOGGLE)
      : undefined;

    const mcpAllowed = planFeatures?.mcpAccess ?? false;

    const codeExecutionAllowed =
      Boolean(this.env.LOADER) && (planFeatures?.codeExecution ?? false);

    const sandboxAllowed =
      Boolean(this.env.Sandbox) && agentSandboxEnabled(configuredTools);
    const sandboxDir = sandboxAllowed ? projectDir : null;

    this.turnPlanFeatures = planFeatures;
    this.turnMeta = meta;
    this.turnPlanGateWarned = false;
    this.turnPlanGateParked = false;

    if (!ctx.continuation) {
      this.ctx.waitUntil(this.releaseSubAgents("live"));
    }

    const workspacePrimer = buildWorkspacePrimer({
      projectDir,
      codeExecutionAllowed,
      sandboxAllowed,
    });

    const hasMemory = Boolean(
      task?.projectId && this.context.getBlock("memory")?.content.trim(),
    );

    const hasSkills = SKILL_TOOL_NAMES.some((name) => name in ctx.tools);
    let mcpToolSet: ToolSet = {};
    if (mcpEnabled && mcpAllowed) {
      const mcpManager = userStub as unknown as Pick<
        UserWorkspace,
        "listReadyMcpTools" | "callMcpTool"
      >;
      const mcpTools = await mcpManager.listReadyMcpTools().catch((err) => {
        log.warn("LiaoranTaskAgent", "listReadyMcpTools failed", {
          agentTaskId: meta.agentTaskId,
          error: err instanceof Error ? err.message : String(err),
        });
        return [];
      });
      mcpToolSet = buildMcpToolSet(mcpTools, (params) =>
        mcpManager.callMcpTool(params, actor),
      );
    }
    const mcpToolNames = Object.keys(mcpToolSet);

    const allowedCloudTools = baseAllowedTools
      ? [...baseAllowedTools, ...(sandboxAllowed ? ["sandbox_job"] : [])]
      : [...CLOUD_TOOL_NAMES];
    const scheduledAutomation = this.turnAnyScheduledAutomation;
    const completion = scheduledRunCompletion(scheduledAutomation);
    const scheduledOutputTools = scheduledAutomation
      ? ["task_comment", SCHEDULED_RUN_FINISH_TOOL]
      : [];
    const activeTools =
      configuredTools.length > 0
        ? Array.from(
            new Set([
              ...allowedCloudTools,

              ...(hasSkills ? SKILL_TOOL_NAMES : []),

              ...(hasMemory ? ["set_context"] : []),

              ...(this.env.LOADER ? ["execute_code"] : []),

              "delegate",

              ...scheduledOutputTools,
              ...mcpToolNames,
            ]),
          )
        : undefined;

    const responseLanguageObservedAt =
      meta.responseLanguageObservedAt ?? meta.startedAt;
    const useStoredLanguagePreference =
      languagePreference != null &&
      shouldUseStoredLanguagePreference({
        preferenceUpdatedAt: languagePreference.updatedAt,
        responseLanguage: meta.responseLanguage,
        responseLanguageObservedAt,
      });
    const responseLanguage = resolveResponseLanguage({
      preferredLocale: useStoredLanguagePreference
        ? languagePreference.locale
        : null,
      responseLanguage: meta.responseLanguage,
      messages: ctx.messages,
      fallbackText: [task?.title, task?.description, meta.brief]
        .filter(Boolean)
        .join("\n"),
    });

    this.turnMeta = { ...meta, responseLanguage };

    const subordinateToolNames = allowedCloudTools.filter(
      (name) =>
        name !== "execute_code" &&
        name !== "browser" &&
        !SKILL_TOOL_NAMES.some((skill) => skill === name) &&
        isPlanGateOpen(name, planFeatures),
    );
    const workspaceTools = createEnvelopedWorkspaceTools(nativeWorkspace);
    this.codeTools = {
      ...Object.fromEntries(
        Object.entries(workspaceTools).filter(
          ([name]) => !configuredToolSet || configuredToolSet.has(name),
        ),
      ),
      ...buildToolSet(deps, subordinateToolNames),
    };

    const cloudTools = buildToolSet(
      {
        ...deps,
        ...(this.env.LOADER
          ? {
              codemode: {
                runtime: this.computer.runtime,
                tools: this.codeTools,
              },
            }
          : {}),

        ...(sandboxDir
          ? {
              sandbox: createSandboxToolDeps({
                env: this.env,
                db,
                userId: meta.userId,
                projectDir: sandboxDir,
                commandJobs: {
                  agentTaskId: meta.agentTaskId,
                  watch: (id) => this.watchSandboxJob(id, dispatchTurn, actorUserId),
                },
              }),
            }
          : sandboxAllowed
            ? { sandbox: { blockedReason: SANDBOX_BLOCKED_REASON } }
            : {}),
        skillTools: ctx.tools,
      },

      Array.from(
        new Set([
          ...allowedCloudTools,
          ...scheduledOutputTools,
          "execute_code",
          ...SKILL_TOOL_NAMES,
        ]),
      ),
    );

    const delegateTools: ToolSet = {
      delegate: tool({
        description: `Run ONE focused subtask on a parallel sub-agent and get its result back. For many independent items (e.g. inbox triage), call delegate several times in the SAME message to fan out — at most ${this.maxConcurrentAgentTools} at a time (further calls in the same wave are rejected); issue the next batch after results return. Do NOT delegate when there are fewer than ~3 independent items — each sub-agent has fixed overhead; just handle those directly. The sub-agent has the same GTD tools but no conversation context — write a complete, self-contained brief.`,
        inputSchema: typeboxSchema(
          Type.Object({
            brief: Type.String({
              description:
                "Complete, self-contained instructions for the subtask (ids, exact actions, done-criteria).",
            }),
            title: Type.Optional(
              Type.String({
                description: "Short label shown in the activity feed.",
              }),
            ),
          }),
        ),
        execute: async ({ brief, title }, options) => {
          const input: SubTaskInput = {
            brief,
            title,
            userId: meta.userId,
            actor,
            agentId: meta.agentId,
            parentAgentTaskId: meta.agentTaskId,
            taskId: meta.taskId,
            blockedCommentTaskId: this.blockedCommentTaskIdFor(meta),
            aiMode: meta.aiMode,
            provider: meta.provider,
            model: meta.model,
            responseLanguage,
            userTimezone,
            runtimeContext,
            allowedTools: subordinateToolNames,
          };
          const result = await this.runAgentTool(LiaoranSubAgent, {
            input,
            inputPreview: title ?? brief.slice(0, 80),

            runId: options.toolCallId,
            parentToolCallId: options.toolCallId,

            signal: options.abortSignal,
          });
          return result.status === "completed"
            ? (result.summary ?? "(sub-agent returned no text)")
            : `Sub-agent ${result.status}: ${result.error ?? result.reason ?? "no detail"}`;
        },
      }),
    };

    const reuseTurnContext =
      ctx.continuation && this.turnContext?.userMessageId === userMessageId;
    const now = new Date();
    const turnContextLines = reuseTurnContext
      ? this.turnContext!.lines
      : buildTurnContextLines({
          now,
          timezone: userTimezone,
          snapshotRows,
          chat: meta.kind === "chat",
          agentId: meta.agentId,
          task,
          showCurrentTask: !this.turnQuietScheduledAutomation,
          projects,
        });
    this.turnContext = { userMessageId, lines: turnContextLines };

    return {
      model,
      system: assembleSystemPrompt({
        personaPrompt: agent?.botConfig?.systemPrompt,
        scheduledAutomation: this.turnScheduledAutomation,
        quietScheduledAutomation: this.turnQuietScheduledAutomation,
        responseLanguage,
        context: ctx.system,
        workspacePrimer,
        runtimeContext,
      }),
      messages: withTurnContext(ctx.messages, turnContextLines),
      tools: {
        ...createModelWorkspaceTools(nativeWorkspace),
        ...cloudTools,
        ...mcpToolSet,
        ...delegateTools,
        ...completion.tools,
      },
      ...(completion.stopWhen ? { stopWhen: completion.stopWhen } : {}),
      ...(activeTools ? { activeTools } : {}),
    };
  }

  override async beforeStep() {
    const meta = this.turnMeta;
    if (!meta?.taskId) return;
    const db = this.turnDb ?? (await this.getRunDb(meta));
    const mode = await readTaskAiMode(this.env, db, meta.taskId);
    if (mode !== meta.aiMode) {
      await assertCanStartAi(this.env, meta.userId, db, new Date(), mode);
      this.turnMeta = { ...meta, aiMode: mode };
    }
    // Always override: the turn default may differ from the preceding step.
    return { model: serverConfiguredModel(this.env, mode) };
  }

  override async beforeToolCall(
    ctx: ToolCallContext,
  ): Promise<ToolCallDecision | void> {
    const meta = this.turnMeta ?? await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (meta) {
      const db = this.turnDb ?? (await this.getRunDb(meta));
      try {
        await db.sqlTransaction((sql) =>
          assertAgentTaskNotHandedOff(sql, meta.agentTaskId),
        );
      } catch (error) {
        if (!(error instanceof TaskOwnerHandoffError)) throw error;
        this.cancelAllChats();
        return { action: "block", reason: error.message };
      }
    }
    const feature = PLAN_GATED_TOOLS[ctx.toolName];
    if (!feature || this.turnPlanFeatures?.[feature]) return;

    const alreadyWarned = this.turnPlanGateWarned;
    this.turnPlanGateWarned = true;
    const policy = planGateRunPolicy(feature, {
      alreadyWarned,
      quietScheduledAutomation: this.turnQuietScheduledAutomation,
    });

    if (policy.parkForUserDecision) {
      if (!this.turnPlanGateParked) {
        this.turnPlanGateParked = true;
        try {
          const shouldCancel = await this.parkPlanGatedRun(
            feature,
            ctx.toolCallId,
          );
          if (shouldCancel) this.cancelAllChats();
        } catch (err) {
          this.turnPlanGateParked = false;
          log.warn("LiaoranTaskAgent", "plan-gate park failed", {
            agentTaskId: this.turnMeta?.agentTaskId,
            error: errorMessage(err),
          });
        }
      }
    }
    return { action: "block", reason: policy.reason };
  }

  private async failQuestionParking(
    meta: TaskMeta,
    db: TenantDb,
    error: unknown,
    phase: string,
  ): Promise<void> {
    const failure =
      "Unable to post the clarification question to task comments.";
    log.warn("LiaoranTaskAgent", "question comment persistence failed", {
      agentTaskId: meta.agentTaskId,
      phase,
      error: errorMessage(error),
    });
    const failed = await agentTaskService.failAgentTaskIfRunning(
      db,
      meta.agentTaskId,
      failure,
    );
    if (!failed) return;
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, meta.userId, {
        type: "agent.failed",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
        taskId: meta.taskId,
        error: failure,
      }),
    );
  }

  private async recordTurnCommentIntent(
    meta: TaskMeta,
    comment: PostedTaskComment,
  ): Promise<void> {
    const existingIndex = this.turnPostedTaskComments.findIndex(
      (candidate) => candidate.commentId === comment.commentId,
    );
    if (existingIndex >= 0) {
      this.turnPostedTaskComments[existingIndex] = comment;
    } else {
      this.turnPostedTaskComments.push(comment);
    }

    await this.ctx.storage.put<TurnPostedCommentsState>(
      TURN_POSTED_COMMENTS_KEY,
      {
        agentTaskId: meta.agentTaskId,
        turnOrdinal: this.turnOrdinal,
        userMessageId: this.turnUserMessageId,
        comments: this.turnPostedTaskComments,
      },
    );
  }

  private async parkPlanGatedRun(
    feature: BillingFeature,
    toolCallId: string,
  ): Promise<boolean> {
    const meta = this.turnMeta;
    if (!meta) return false;
    const db = await this.getRunDb(meta);

    const preferChinese =
      normalizeResponseLanguage(meta.responseLanguage) ===
      "Simplified Chinese (zh-CN)";
    const question = planGateUserQuestion(feature, preferChinese);

    if (meta.taskId) {
      try {
        const commentId = await deriveStableEntityId(
          "agent-plan-gate-comment",
          meta.agentTaskId,
          feature,
          toolCallId,
        );
        await this.recordTurnCommentIntent(meta, {
          commentId,
          taskId: meta.taskId,
          text: question,
        });
        await ensureTaskQuestionComment(db, {
          agentTaskId: meta.agentTaskId,
          agentId: meta.agentId,
          ownerUserId: meta.userId,
          taskId: meta.taskId,
          commentId,
          text: question,
          broadcast: (event) =>
            broadcastToUser(this.env.UserData, meta.userId, event),
        });
      } catch (error) {
        await this.failQuestionParking(meta, db, error, "plan-gate-question");
        return true;
      }
    }
    const parked = await agentTaskService.markAgentTaskDiscussing(
      db,
      meta.agentTaskId,
      { summary: question, expectedStatus: "running" },
    );
    if (!parked) return false;
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, meta.userId, {
        type: "agent.discussion",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
      }),
    );
    log.info("LiaoranTaskAgent", "plan-gate hard stop: run parked", {
      agentTaskId: meta.agentTaskId,
      feature,
    });
    return true;
  }

  async abort(options: { retryCleanup?: boolean } = {}): Promise<{ aborted: true }> {
    this.cancelAllChats();
    let drainError: unknown;
    try {
      await this.cancelSandboxJobs();
    } catch (error) {
      drainError = error;
      log.warn("LiaoranTaskAgent", "abort: sandbox job cleanup failed", {
        agentTaskId: this.name,
        error: errorMessage(error),
      });
    }
    try {
      const queued = await this.listSubmissions({
        status: ["pending", "running"],
      });
      const failures = await Promise.all(
        queued.map((sub) =>
          this.cancelSubmission(sub.submissionId, "stopped by user").then(
            () => undefined,
            (error: unknown) => error ?? new Error("Cancel failed"),
          ),
        ),
      );
      drainError ??= failures.find((failure) => failure !== undefined);
    } catch (err) {
      drainError ??= err;
      log.warn("LiaoranTaskAgent", "abort: submission drain failed", {
        agentTaskId: this.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    await this.releaseSubAgents("live", options.retryCleanup);
    if (drainError && options.retryCleanup) throw drainError;
    log.info("LiaoranTaskAgent", "abort", { agentTaskId: this.name });
    return { aborted: true };
  }

  private async watchSandboxJob(id: string, dispatchTurn: boolean, actorUserId?: string) {
    const schedule = await this.scheduleEvery(5, "resumeSandboxJob", id);
    await this.ctx.storage.put(`${SANDBOX_JOB_WAIT_PREFIX}${id}`, {
      scheduleId: schedule.id,
      dispatchTurn,
      actorUserId,
    } satisfies SandboxJobWait);
  }

  async resumeSandboxJob(id: string, schedule: { id: string }) {
    const key = `${SANDBOX_JOB_WAIT_PREFIX}${id}`;
    const [wait, meta] = await Promise.all([
      this.ctx.storage.get<SandboxJobWait>(key),
      this.ctx.storage.get<TaskMeta>(META_KEY),
    ]);
    if (!wait || !meta) {
      await this.cancelSchedule(schedule.id);
      return;
    }
    const db = await this.getRunDb(meta);
    const run = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (wait.cancelRequested || run?.status !== "running") {
      await this.cancelSandboxJobs();
      return;
    }

    const job = await getSandboxCommandJob(this.env, meta.userId, meta.agentTaskId, id);
    if (job && commandJobPending(job)) return;
    if (wait.dispatchTurn) await this.ctx.storage.put(`${DISPATCH_TURN_PREFIX}${id}`, true);
    const current = await this.ctx.storage.get<SandboxJobWait>(key);
    if (!current || current.cancelRequested) return;
    const outcome = commandJobOutcome(job);
    const notice = !job
      ? `Sandbox job ${id} is no longer available. Continue the original task. Treat the command outcome as unknown.`
      : outcome
        ? `Sandbox job ${id} finished (status ${outcome.status}, exit code ${outcome.exitCode ?? "unknown"}). Read its result with sandbox_job and continue the original task.`
        : `Sandbox job ${id} ended and its outcome is unknown. Read its result with sandbox_job and continue the original task.`;
    await this.submitMessages([{
      id,
      role: "user",
      metadata: { ...BRIEF_MESSAGE_METADATA, notice: true, actorUserId: wait.actorUserId },
      parts: [{
        type: "text",
        text: job?.stoppedByUser === true
          ? `${notice} The user requested that this command stop. Leave it stopped until the user asks to run it again.`
          : notice,
      }],
    }], { idempotencyKey: `sandbox-job:${id}` });
    await this.cancelSchedule(schedule.id);
    this.ctx.waitUntil(broadcastToUser(this.env.UserData, meta.userId, {
      type: "sandbox.exec.done",
      agentTaskId: meta.agentTaskId,
      exitCode: outcome?.exitCode ?? null,
    }));
  }

  private cancelSandboxJobsSoon(after: "abort" | "error") {
    this.ctx.waitUntil(this.cancelSandboxJobs().catch((error) =>
      log.warn("LiaoranTaskAgent", `sandbox job cleanup after ${after} failed`, { error: errorMessage(error) }),
    ));
  }

  private async cancelSandboxJobs() {
    const jobs = await this.ctx.storage.list<SandboxJobWait>({ prefix: SANDBOX_JOB_WAIT_PREFIX });
    if (jobs.size === 0) return;
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    await this.ctx.storage.put(Object.fromEntries(
      [...jobs].map(([key, wait]) => [key, { ...wait, cancelRequested: true }]),
    ));
    await Promise.all([...jobs].map(async ([key, wait]) => {
      if (meta) {
        await getSandboxCommandJob(this.env, meta.userId, meta.agentTaskId, key.slice(SANDBOX_JOB_WAIT_PREFIX.length), true);
      }
      await this.ctx.storage.delete(key);
      await this.cancelSchedule(wait.scheduleId);
    }));
  }

  protected override async onChatRecovery(
    ctx: ChatRecoveryContext,
  ): Promise<ChatRecoveryOptions | void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return { persist: true, continue: false };
    const db = await this.getRunDb(meta);
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (isRunLive(row?.status)) {
      return;
    }
    log.info("LiaoranTaskAgent", "recovery skipped: run not live", {
      agentTaskId: meta.agentTaskId,
      status: row?.status ?? "(row deleted)",
      requestId: ctx.requestId,
    });
    return { persist: true, continue: false };
  }

  protected override async onSubmissionStatus(
    submission: ThinkSubmissionInspection,
  ): Promise<void> {
    if (submission.status !== "error") return;
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;
    await this.failStartTaskIfStillActive(
      meta,
      new Error(submission.error ?? "submission failed"),
    );
  }

  async startTask(
    input: Omit<TaskMeta, "startedAt"> & {
      dispatchId?: string;
    },
  ): Promise<{
    accepted: true;
  }> {
    const { dispatchId, ...rest } = input;
    await assertTenantAvailable(this.env.HYPERDRIVE, input.userId);
    const meta: TaskMeta = { ...rest, startedAt: Date.now() };
    await this.ctx.storage.put(META_KEY, meta);

    log.info("LiaoranTaskAgent", "startTask", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      taskId: meta.taskId,
    });

    const messageId = crypto.randomUUID();

    if (needsDispatchMarker(meta)) {
      await this.ctx.storage.put(`${DISPATCH_TURN_PREFIX}${messageId}`, true);
    }
    await this.submitMessages(
      [
        {
          id: messageId,
          role: "user",
          metadata: BRIEF_MESSAGE_METADATA,
          parts: [{ type: "text", text: meta.brief }],
        },
      ],
      {
        idempotencyKey: `start-task:${meta.agentTaskId}:${dispatchId ?? crypto.randomUUID()}`,
      },
    );

    await this.schedule(
      AGENT_SCHEDULES.pendingDiagnostic.delaySeconds,
      AGENT_SCHEDULES.pendingDiagnostic.callback,
      undefined,
      { idempotent: true },
    );

    return { accepted: true };
  }

  async diagnoseStuckPending(): Promise<void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;
    const db = await this.getRunDb(meta);
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (!row || row.status !== "pending") return;

    const [submissions, alarmState] = await Promise.all([
      this.listSubmissions({ limit: 20 }).catch(() => []),
      this.debugAlarmState().catch(() => ({
        alarm: null as string | null,
        schedules: [] as Awaited<
          ReturnType<LiaoranTaskAgent["debugAlarmState"]>
        >["schedules"],
      })),
    ]);
    log.error("LiaoranTaskAgent", "run stuck pending: turn never fired", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      taskId: meta.taskId,
      pendingMs: Date.now() - new Date(row.createdAt).getTime(),
      alarm: alarmState.alarm,
      schedules: alarmState.schedules,
      submissions: submissions.map((s) => ({
        submissionId: s.submissionId,
        status: s.status,
        error: s.error,
        idempotencyKey: s.idempotencyKey,
        createdAt: s.createdAt,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
      })),
    });
  }

  async debugAlarmState(): Promise<{
    alarm: string | null;
    schedules: Array<{
      id: string;
      callback: string | null;
      type: string;
      nextAt: string | null;
      intervalSeconds: number | null;
    }>;
  }> {
    const alarm = await this.ctx.storage.getAlarm();
    const schedules = (await this.listSchedules()).map((schedule) => ({
      id: schedule.id,
      callback: schedule.callback ?? null,
      type: schedule.type,
      nextAt:
        schedule.time == null
          ? null
          : new Date(
              schedule.time > 1e12 ? schedule.time : schedule.time * 1000,
            ).toISOString(),
      intervalSeconds:
        schedule.type === "interval" ? schedule.intervalSeconds : null,
    }));
    return {
      alarm: alarm == null ? null : new Date(alarm).toISOString(),
      schedules,
    };
  }

  async steerUserComment(input: {
    commentId: string;
    text: string;
    actorUserId: string;
  }): Promise<{ accepted: boolean }> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta?.taskId) return { accepted: false };
    await this.submitMessages(
      [
        {
          id: crypto.randomUUID(),
          role: "user",
          metadata: { ...BRIEF_MESSAGE_METADATA, actorUserId: input.actorUserId },
          parts: [
            {
              type: "text",
              text: commentTriggeredBrief({
                taskId: meta.taskId,
                trigger: "comment",
                text: input.text,
              }),
            },
          ],
        },
      ],
      { idempotencyKey: `steer-comment:${input.commentId}` },
    );
    log.info("LiaoranTaskAgent", "steerUserComment", {
      agentTaskId: meta.agentTaskId,
      commentId: input.commentId,
    });
    return { accepted: true };
  }

  async startChat(
    input: Omit<TaskMeta, "startedAt" | "brief">,
  ): Promise<{ accepted: true }> {
    await assertTenantAvailable(this.env.HYPERDRIVE, input.userId);
    const meta: TaskMeta = { ...input, brief: "", startedAt: Date.now() };
    await this.ctx.storage.put(META_KEY, meta);

    await this.scheduleEvery(
      AGENT_SCHEDULES.heartbeat.intervalSeconds,
      AGENT_SCHEDULES.heartbeat.callback,
    );
    log.info("LiaoranTaskAgent", "startChat", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      agentId: meta.agentId,
    });
    return { accepted: true };
  }

  private async snapshotWorkbench(
    db: TenantDb,
    meta: Pick<TaskMeta, "userId" | "taskId">,
  ): Promise<void> {
    if (!this.env.Sandbox) return;
    try {
      const projectId = meta.taskId
        ? ((await taskService.getTask(db, meta.taskId).catch(() => null))
            ?.projectId ?? null)
        : null;
      if (!projectId) return;
      await snapshotSandbox(this.env, db, await sandboxKeyForUser(meta.userId));
    } catch {}
  }

  private async releaseSubAgents(scope: SubAgentReapScope, retryCleanup = false): Promise<void> {
    try {
      const rows = this.sql`
        SELECT run_id, status FROM cf_agent_tool_runs
        WHERE agent_type = ${LiaoranSubAgent.name}
      ` as Array<{ run_id: string; status: AgentToolRunStatus }>;
      const targets = rows.filter((row) => {
        if (scope === "all") return true;
        const isLive = LIVE_SUB_AGENT_STATUSES.includes(row.status);
        return scope === "live" ? isLive : !isLive;
      });

      const results = await Promise.allSettled(
        targets.map(async (row) => {
          await this.deleteSubAgent(LiaoranSubAgent, row.run_id);
          this.sql`DELETE FROM cf_agent_tool_runs WHERE run_id = ${row.run_id}`;
        }),
      );
      const failed = results.filter((r) => r.status === "rejected");
      if (failed.length > 0) {
        log.warn("LiaoranTaskAgent", "sub-agent release failed", {
          agentTaskId: this.name,
          failedCount: failed.length,
          error: errorMessage((failed[0] as PromiseRejectedResult).reason),
        });
        if (retryCleanup) throw (failed[0] as PromiseRejectedResult).reason;
      }
    } catch (err) {
      log.warn("LiaoranTaskAgent", "sub-agent release failed", {
        agentTaskId: this.name,
        error: errorMessage(err),
      });
      if (retryCleanup) throw err;
    }
  }

  private subAgentRowCounts(): Record<string, number> {
    try {
      const rows = this.sql`
        SELECT status, COUNT(*) AS n FROM cf_agent_tool_runs
        WHERE agent_type = ${LiaoranSubAgent.name} GROUP BY status
      ` as Array<{ status: string; n: number }>;
      return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    } catch {
      return {};
    }
  }

  async wipe(): Promise<{ wiped: true }> {
    log.info("LiaoranTaskAgent", "wipe", {
      agentTaskId: this.name,
    });
    await this.cancelSandboxJobs();
    await this.releaseSubAgents("all");

    await this.schedule(
      AGENT_SCHEDULES.destroy.delaySeconds,
      AGENT_SCHEDULES.destroy.callback,
      undefined,
      { idempotent: true },
    );
    return { wiped: true };
  }

  async purgeForAccountDeletion(): Promise<void> {
    if (this.purgedForAccountDeletion) return;
    await this.lifecycle.disableAlarms();
    await this.disconnectMember();
    await this.abort();
    await this.releaseSubAgents("all");
    await this.lifecycle.dispose();
    await this.ctx.storage.deleteAll();
    this.purgedForAccountDeletion = true;
  }

  async gcDestroy(): Promise<void> {
    await this.destroy();
  }

  async _testHasMeta(): Promise<boolean> {
    return (await this.ctx.storage.get<TaskMeta>(META_KEY)) != null;
  }

  async gcHeartbeat(): Promise<void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;

    const db = await this.getRunDb(meta);
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId, {
      includeDeleted: true,
    });
    // A hidden task still owns its stored conversation; do not treat it as orphaned.
    if (row?.deletedAt) return;

    const residue = this.subAgentRowCounts();
    if (Object.keys(residue).length > 0) {
      log.warn("LiaoranTaskAgent", "sub-agent residue at gc heartbeat", {
        agentTaskId: meta.agentTaskId,
        runStatus: row?.status ?? "(row gone)",
        residue,
      });
      await this.releaseSubAgents(isRunLive(row?.status) ? "terminal" : "all");
    }

    if (!row) {
      await this.schedule(
        AGENT_SCHEDULES.orphanCleanup.delaySeconds,
        AGENT_SCHEDULES.orphanCleanup.callback,
        undefined,
        { idempotent: true },
      );
      return;
    }

    const lastTouched = row.completedAt ?? row.startedAt ?? row.createdAt;
    const lastTouchedMs = lastTouched ? new Date(lastTouched).getTime() : 0;
    if (lastTouchedMs > 0 && Date.now() - lastTouchedMs >= GC_STALE_LIMIT_MS) {
      log.info("LiaoranTaskAgent", "gc: 2y stale, wiping", {
        agentTaskId: meta.agentTaskId,
        lastTouchedMs,
        status: row.status,
      });
      await this.wipe();
    }
  }

  async gcOrphanWipe(): Promise<void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;

    const db = await this.getRunDb(meta);
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId, {
      includeDeleted: true,
    });
    if (row) {
      return;
    }
    log.info("LiaoranTaskAgent", "gc: orphan wipe firing", {
      agentTaskId: meta.agentTaskId,
    });
    await this.wipe();
  }

  override onChatError(error: unknown, ctx?: ChatErrorContext): unknown {
    if (ctx?.stage === "recovery") return error;
    this.ctx.waitUntil(
      (async () => {
        const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
        if (!meta) return;
        log.warn("LiaoranTaskAgent", "chat turn errored", {
          agentTaskId: meta.agentTaskId,
          stage: ctx?.stage,
          error: error instanceof Error ? error.message : String(error),
        });
        await this.failStartTaskIfStillActive(meta, error);
      })().catch(() => {}),
    );
    return error;
  }

  private async failStartTaskIfStillActive(
    meta: TaskMeta,
    err: unknown,
  ): Promise<void> {
    const db = await this.getRunDb(meta);
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (!isRunLive(row?.status)) {
      return;
    }

    const error = err instanceof Error ? err.message : String(err);

    log.warn("LiaoranTaskAgent", "run failed", {
      agentTaskId: meta.agentTaskId,
      error,
      cause: errorCauseDetail(err),
    });
    if (!await agentTaskService.failAgentTask(db, meta.agentTaskId, error)) return;
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, meta.userId, {
        type: "agent.failed",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
        taskId: meta.taskId,
        error,
      }),
    );
  }

  private async settleTurn(
    meta: TaskMeta,
    db: TenantDb,
    reply: string,
  ): Promise<void> {
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (!row || row.status !== "running") return;
    const summary = settledRunSummary(reply, this.turnAnyScheduledAutomation);
    const quietScheduledAutomation = this.turnQuietScheduledAutomation;

    this.ctx.waitUntil(this.releaseSubAgents("terminal"));

    if ((await this.ctx.storage.list({ prefix: SANDBOX_JOB_WAIT_PREFIX, limit: 1 })).size > 0) return;

    this.ctx.waitUntil(this.snapshotWorkbench(db, meta));

    const needsPostedComments =
      !quietScheduledAutomation &&
      meta.taskId != null &&
      meta.kind !== "chat" &&
      this.turnPostedTaskComments.length > 0;
    const postedComments = needsPostedComments
      ? await resolvePersistedTaskComments(db, {
          agentTaskId: meta.agentTaskId,
          agentId: meta.agentId,
          comments: this.turnPostedTaskComments,
        })
      : [];
    const turnCommentPosted = postedComments.length > 0;
    const outputPolicy = taskAutomationSettlementPolicy({
      scheduledAutomation: this.turnScheduledAutomation,
      quietScheduledAutomation,
      hasSourceTask: meta.taskId != null,
      summary,
      turnCommentPosted,
    });

    let questionSettlement: TaskRunQuestionSettlement = "none";
    if (
      !quietScheduledAutomation &&
      meta.taskId != null &&
      kindDef(meta.kind).parkOnQuestion
    ) {
      try {
        questionSettlement = await settleTaskRunQuestion(db, {
          agentTaskId: meta.agentTaskId,
          agentId: meta.agentId,
          ownerUserId: meta.userId,
          sourceTaskId: meta.taskId,
          summary: outputPolicy.questionSummary,
          postedComments,
          turnCount: row.turnCount ?? 0,
          broadcast: (event) =>
            broadcastToUser(this.env.UserData, meta.userId, event),
        });
      } catch (error) {
        await this.failQuestionParking(meta, db, error, "turn-question");
        return;
      }

      if (questionSettlement === "no-longer-running") return;
    }

    if (meta.kind === "chat" || questionSettlement === "parked") {
      if (questionSettlement === "parked") {
        this.clearTurnAutomationMarkers();
      }

      if (meta.kind === "chat") {
        const settled = await agentTaskService.settleAgentTaskTurn(
          db,
          meta.agentTaskId,
        );
        if (!settled) return;
      }
      this.ctx.waitUntil(
        broadcastToUser(this.env.UserData, meta.userId, {
          type: "agent.discussion",
          agentId: meta.agentId,
          agentTaskId: meta.agentTaskId,
        }),
      );
      return;
    }
    const completed = await agentTaskService.completeAgentTask(
      db,
      meta.agentTaskId,
      {
        summary: summary || undefined,
        countTurn: true,
      },
      {
        stampParentForReview: shouldStampTaskForReview({
          quietScheduledAutomation,
          recurringTask: this.turnRecurringTask,
        }),
        expectedStatus: "running",
      },
    );

    if (!completed) return;
    this.clearTurnAutomationMarkers();

    if (meta.kind === "task" && meta.taskId) {
      const taskId = meta.taskId;
      this.ctx.waitUntil(
        rollRecurrenceAfterExecutionRun(db, {
          taskId,
          agentId: meta.agentId,
        })
          .then((updated) => {
            if (!updated) return;
            return broadcastToUser(this.env.UserData, meta.userId, {
              type: "task.updated",
              task: updated,
            });
          })
          .catch((err) => {
            log.warn("LiaoranTaskAgent", "recurrence roll failed", {
              taskId,
              error: err instanceof Error ? err.message : String(err),
            });
          }),
      );
    }
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, meta.userId, {
        type: "agent.completed",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
        taskId: meta.taskId,
      }),
    );

    if (outputPolicy.postClosingSummary) {
      this.ctx.waitUntil(this.postSummaryCommentOnce(meta, db, summary));
    }
  }

  private async postSummaryCommentOnce(
    meta: TaskMeta,
    db: TenantDb,
    summary: string,
  ): Promise<void> {
    if (!meta.taskId) return;
    try {
      await postAgentComment(
        db,
        {
          taskId: meta.taskId,
          commentId: await deriveStableEntityId(
            "agent-summary-comment",
            meta.agentTaskId,
            String(this.turnOrdinal),
          ),
          agentId: meta.agentId,
          agentTaskId: meta.agentTaskId,
          ownerUserId: meta.userId,
          text: summary,
        },
        (event) => broadcastToUser(this.env.UserData, meta.userId, event),
      );
    } catch (err) {
      log.warn("LiaoranTaskAgent", "auto task comment failed", {
        agentTaskId: meta.agentTaskId,
        err,
      });
    }
  }

  override async onStepFinish(ctx: StepContext): Promise<void> {
    const meta = this.turnMeta ?? (await this.ctx.storage.get<TaskMeta>(META_KEY));
    if (!meta) return;
    const db = this.turnDb ?? (await this.getRunDb(meta));
    await persistStepUsage(
      db,
      meta.agentTaskId,
      ctx,
      "LiaoranTaskAgent",
      this.env,
      meta.aiMode,
    );
    // Settle the explicit completion step before stream delivery or recovery can replay it.
    if (!shouldSettleTaskStep(ctx, this.turnAnyScheduledAutomation)) return;
    await this.settleTurn(meta, db, ctx.text);
  }

  override async onChatResponse(result: {
    message: UIMessage;
    requestId: string;
    continuation: boolean;
    status: "completed" | "error" | "aborted";
    error?: string;
  }): Promise<void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;

    const db = await this.getRunDb(meta);

    if (result.status === "aborted") {
      await this.releaseSubAgents("live");
      this.cancelSandboxJobsSoon("abort");

      this.ctx.waitUntil(this.snapshotWorkbench(db, meta));
      return;
    }

    if (result.status === "error") {
      await this.releaseSubAgents("live");
      this.cancelSandboxJobsSoon("error");
      this.ctx.waitUntil(this.snapshotWorkbench(db, meta));
      const failed = await agentTaskService.failAgentTask(
        db,
        meta.agentTaskId,
        result.error ?? "unknown error",
      );
      if (!failed) return;
      log.warn("LiaoranTaskAgent", "turn errored", {
        agentTaskId: meta.agentTaskId,
        error: result.error,
      });
      this.ctx.waitUntil(
        broadcastToUser(this.env.UserData, meta.userId, {
          type: "agent.failed",
          agentId: meta.agentId,
          agentTaskId: meta.agentTaskId,
          taskId: meta.taskId,
          error: result.error ?? "unknown error",
        }),
      );
      return;
    }

    const summary = extractAssistantText(result.message);
    log.info(
      "LiaoranTaskAgent",
      meta.kind === "chat" ? "chat turn finished" : "turn completed",
      { agentTaskId: meta.agentTaskId, summaryLen: summary.length },
    );
    await this.settleTurn(meta, db, summary);
  }
}
