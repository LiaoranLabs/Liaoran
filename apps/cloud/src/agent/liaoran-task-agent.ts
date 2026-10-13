import { Workspace, type WorkspaceFsLike } from "@cloudflare/shell";
import {
  defaultContextOverflowClassifier,
  Session,
  Think,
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
import { buildTaskSnapshot, DAY_MS } from "@liaoran/shared";
import { Type } from "@sinclair/typebox";
import { getAgentByName, type AgentToolRunStatus } from "agents";
import { createCompactFunction } from "agents/experimental/memory/utils";
import {
  generateText,
  tool,
  type LanguageModel,
  type ToolSet,
  type UIMessage,
} from "ai";

import { postAgentComment } from "../lib/agent-comment";
import {
  buildAgentSystemPrompt,
  latestUserTextFromMessages,
  normalizeResponseLanguage,
  resolveResponseLanguage,
  shouldUseStoredLanguagePreference,
} from "../lib/agent-language";
import { buildToolSet, type ToolDeps } from "../lib/agent-tools";
import { createFetchUrlTool } from "../lib/agent-tools/fetch-url";
import {
  buildMcpToolSet,
  MCP_TOOL_TOGGLE,
  shouldEnableMcpTools,
} from "../lib/agent-tools/mcp";
import { VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE } from "../lib/agent-tools/preview-guidance";
import { typeboxSchema } from "../lib/agent-tools/schema";
import { SKILL_TOOL_NAMES } from "../lib/agent-tools/skill-tools";
import { createEnvelopedWorkspaceTools } from "../lib/agent-tools/workspace-tools";
import { serverConfiguredModel } from "../lib/ai-providers";
import { CLOUD_TOOL_NAMES } from "../lib/ai-tools";
import { assertCanStartAi, persistStepUsage } from "../lib/billing/ai-usage";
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
import { sandboxKeyForProject } from "./sandbox/provision";
import { snapshotSandbox } from "./sandbox/snapshot";
import {
  agentSandboxEnabled,
  createSandboxToolDeps,
} from "./sandbox/tool-deps";
import {
  planGateRunPolicy,
  quietScheduledAutomationForMessage,
  scheduledRunCompletion,
  SCHEDULED_RUN_FINISH_TOOL,
  shouldSettleTaskStep,
  shouldStampTaskForReview,
  taskAutomationSettlementPolicy,
  withScheduledAutomationContract,
} from "./scheduled-automation";
import {
  createSwitchableWorkspace,
  type SwitchableWorkspace,
} from "./switchable-workspace";

import type { SkillSource } from "agents/skills";
import { createGlobalDb, getTenantDb, type TenantDb } from "../db";
import * as globalSchema from "../db/schema/global";
import { errorMessage, log } from "../lib/log";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import { AGENT_SCHEDULES } from "../scheduling/definitions";
import * as agentService from "../services/agent";
import { commentTriggeredBrief } from "../services/agent-dispatch";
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
import * as userService from "../services/user";
import { listUserLabelNames } from "../services/label";
import { getUserLanguagePreference } from "../services/user-language-preference";
import { getUserTimezonePreference } from "../services/user-timezone-preference";
import {
  buildRuntimeContext,
  currentTaskLine,
  currentTimeLine,
  todaySnapshotLine,
  withTurnContext,
} from "./runtime-context";
import type { UserWorkspace } from "./user-workspace";
import {
  buildSkillsPrimer,
  WorkspaceSkillSource,
  type SkillsWorkspaceLike,
} from "./workspace-skills";

export interface TaskMeta {
  userId: string;
  agentId: string;
  agentTaskId: string;

  taskId: string | null;

  kind: string;

  brief: string;

  scheduledAutomation?: boolean;

  quietScheduledAutomation?: boolean;
  provider: string;
  model: string;
  systemPrompt?: string;
  responseLanguage?: string;

  responseLanguageObservedAt?: number;
  startedAt: number;
}

const META_KEY = "meta";
const TURN_POSTED_COMMENTS_KEY = "turn-posted-comments";

const DISPATCH_TURN_PREFIX = "dispatch-turn:";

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

function latestUserMessageId(
  messages: readonly UIMessage[],
  fallback: string,
): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user" && message.id) return message.id;
  }
  return fallback;
}

export class LiaoranTaskAgent extends Think<Env> {
  private static UNBOUND_PLACEHOLDER = {} as unknown as WorkspaceFsLike;

  override workspace = createSwitchableWorkspace(
    LiaoranTaskAgent.UNBOUND_PLACEHOLDER,
  ) as unknown as Workspace;

  override maxSteps = 50;

  maxConcurrentAgentTools = 4;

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
  private turnContext: { userMessageId: string; lines: string[] } | null =
    null;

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

  private workspaceSkills: WorkspaceSkillSource | null = null;

  override getSkills(): SkillSource[] {
    this.workspaceSkills ??= new WorkspaceSkillSource(async () => {
      const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
      if (!meta) return null;
      const billingOk = await assertCanUseBillingFeature({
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
      if (!billingOk) return null;
      const stub = await getAgentByName(this.env.UserWorkspace, meta.userId);
      return stub as unknown as SkillsWorkspaceLike;
    });
    return [this.workspaceSkills];
  }

  override configureSession(session: Session): Session {
    const originalAppend = session.appendMessage.bind(session);
    session.appendMessage = (message, parentId) => {
      const meta = (message as { metadata?: unknown }).metadata;
      const existing =
        meta && typeof meta === "object"
          ? (meta as Record<string, unknown>)
          : {};
      const stamped =
        typeof existing.createdAt === "string"
          ? message
          : {
              ...message,
              metadata: { ...existing, createdAt: new Date().toISOString() },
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
      .withContext("memory", {
        description:
          "Curated long-term memory for this run's project — shared across runs and agents. Keep it a current, deduplicated digest.",
        provider: {
          get: async () => {
            const target = await this.resolveMemoryTarget();
            if (!target) return null;
            return loadProjectMemory(target.workspace, target);
          },
          set: async (content: string) => {
            const target = await this.resolveMemoryTarget();
            if (!target) {
              throw new Error(
                "memory block unavailable: this run has no project binding",
              );
            }
            await writeProjectMemory(target.workspace, target, content);
          },
        },
      })
      .onCompaction(
        createCompactFunction({
          summarize: async (prompt) => {
            const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
            if (!meta)
              throw new Error("Compaction requires task billing context");
            const db =
              this.turnDb ?? (await getTenantDb(meta.userId, this.env));
            const result = await generateText({
              model: this.resolveModel(),
              prompt,
              onStepFinish: (step) =>
                persistStepUsage(
                  db,
                  meta.agentTaskId,
                  step,
                  "LiaoranTaskAgent",
                  this.env,
                ),
            });
            return result.text;
          },
        }),
      )
      .compactAfter(COMPACT_AFTER_TOKENS);
  }

  private async resolveMemoryTarget(): Promise<{
    workspace: MemoryWorkspace;
    projectId: string;
    projectName: string;
  } | null> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta?.taskId) return null;
    const db = await getTenantDb(meta.userId, this.env);
    const task = await taskService.getTask(db, meta.taskId).catch(() => null);
    if (!task?.projectId) return null;
    const project = await projectService
      .getProject(db, task.projectId)
      .catch(() => null);
    if (!project?.name) return null;
    const stub = await getAgentByName(this.env.UserWorkspace, meta.userId);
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

    const db = await getTenantDb(meta.userId, this.env);
    await agentTaskService.setSummaryIfNull(db, meta.agentTaskId, title);
  }

  override getModel(): LanguageModel {
    return serverConfiguredModel(this.env);
  }

  override getTools(): ToolSet {
    return {
      fetch_url: createFetchUrlTool({ workspace: this.workspace }),
      ...createEnvelopedWorkspaceTools({ workspace: this.workspace }),
    };
  }

  override async beforeTurn(ctx: TurnContext): Promise<TurnConfig> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) {
      throw new Error("LiaoranTaskAgent.beforeTurn ran before startTask");
    }

    const db = await getTenantDb(meta.userId, this.env);
    this.turnDb = db;

    try {
      await assertCanStartAi(this.env, meta.userId, db);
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

    const model = serverConfiguredModel(this.env);
    const [
      userRow,
      agent,
      task,
      planFeatures,
      languagePreference,
      [timezonePreference, projects, labelNames, snapshotRows],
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

    const userStub = await getAgentByName(this.env.UserWorkspace, meta.userId);
    const switchable = this.workspace as unknown as SwitchableWorkspace;
    switchable.switchTo(userStub as unknown as Workspace);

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
    const userMessageId = latestUserMessageId(
      this.messages,
      `${meta.startedAt}:${turnOrdinal}`,
    );
    this.turnUserMessageId = userMessageId;

    const dispatchTurn =
      (meta.scheduledAutomation === true ||
        meta.quietScheduledAutomation === true) &&
      (await this.ctx.storage.get<boolean>(
        `${DISPATCH_TURN_PREFIX}${userMessageId}`,
      )) === true;
    this.turnScheduledAutomation =
      dispatchTurn && meta.scheduledAutomation === true;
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
      workspace: this.workspace,
      userId: meta.userId,
      userName: userRow?.name ?? null,
      agentId: meta.agentId,
      agentName: agent?.name ?? null,
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId ?? undefined,
      recurringTaskScopeId: this.turnRecurringTask
        ? (meta.taskId ?? undefined)
        : undefined,
      agentTaskKind: meta.kind,
      requireExplicitTaskId: meta.taskId == null,
      blockedCommentTaskId: this.blockedCommentTaskIdFor(meta),
      broadcast: (event) =>
        broadcastToUser(this.env.UserData, meta.userId, event),

      braveSearchApiKey:
        (this.env as { BRAVE_SEARCH_API_KEY?: string }).BRAVE_SEARCH_API_KEY ??
        null,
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
    const sandboxProject =
      sandboxAllowed && task?.projectId ? task.projectId : null;

    const sandboxKey = sandboxProject
      ? await sandboxKeyForProject(meta.userId, sandboxProject)
      : null;

    const sandboxBlockedReason =
      "Sandbox tools (build/run/test) are only available for tasks that belong to a PROJECT — this task has none, and there is no general-purpose sandbox. Ask the user to move this task into a project (or do it via task_update with a projectId), then retry — the sandbox itself starts automatically on first use.";

    this.turnPlanFeatures = planFeatures;
    this.turnMeta = meta;
    this.turnPlanGateWarned = false;
    this.turnPlanGateParked = false;

    if (!ctx.continuation) {
      this.ctx.waitUntil(this.releaseSubAgents("live"));
    }

    const workspacePrimer = [
      "",
      "Workspace:",
      "You have one user-level workspace that you and the user share. All file tools (read / write / edit / list / find / grep / delete) operate on it. Treat it like a unix home directory and use absolute paths.",
      "",
      "  • Each project has a `dir` (its workspace directory). The user sees it under the same path. Put project deliverables there. Look up `dir` via projects_list.",
      "  • Anywhere else is free space. The system does not auto-wipe anything. If you need scratch, make a sensible directory and clean up after yourself.",
      "",
      projectDir
        ? `For this task: the project's directory is ${projectDir}.`
        : `This run has no project binding. To work on a project, discover one via projects_list and write inside its dir.`,

      ...(codeExecutionAllowed
        ? [
            "",
            "Batch operations: when a task needs many tool calls (e.g. triaging dozens of tasks), prefer the execute_code tool — write one TypeScript program that calls tools.* / state.* instead of issuing tool calls one by one.",
          ]
        : []),

      ...(sandboxKey
        ? [
            "",
            "Sandbox (`sandbox` tool): a SEPARATE Linux container filesystem — NOT the workspace above.",
            "  • `sandbox` runs shell commands inside the container. Its paths live under /workspace; /workspace/project is the default working directory and starts EMPTY — nothing is copied from the workspace automatically. Files get into the container by the user (workbench upload / terminal), by you via `sandbox` (git clone, curl, writing files), or by `sandbox_cp` (below). There is NO sync in either direction: workspace writes don't appear in the container, container writes don't appear in the workspace.",
            "  • The file tools (read / write / edit / list / grep) CANNOT see container files, and `sandbox` cannot see workspace paths like the project dir.",
            "  • The ONLY crossing is `sandbox_cp(src, dest)` with scheme'd paths (workspace:///<abs>, sandbox:///<abs under /workspace>). workspace→sandbox: a file or a directory's contents (≤200 files) — use it when a `sandbox` command needs a task attachment or user-uploaded data. sandbox→workspace: ONE file — use it to bring a container ARTIFACT (build output, generated chart) into the workspace, which you must do before attach_to_task. Copies are snapshots, never synced — re-copy after edits. Write text deliverables (reports, plans) with the workspace file tools directly, not inside the container.",
            "  • Division of labor: write deliverables with the file tools in the workspace; use `bash` for shell-style work over WORKSPACE files (no network); use `sandbox` only when you need the container — installing dependencies, building, testing, real network; use execute_code for batching GTD tool calls (it is NOT a shell).",
            `  • To let the user TRY a web app you built: ${VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE} Then start its server with \`start_server(command, port)\` — it runs the server in the background and waits for the port (do NOT background it yourself via \`sandbox\`; a server run through it blocks the run). Once it reports ready, call \`expose_preview(port)\` and share the returned *.trycloudflare.com URL. It is temporary (idle sleep ends it; restarts change it).`,
            "  • The container is scratch; /workspace survives recycling via snapshots, but snapshots expire after ~30 idle days.",
            "  • The sandbox starts AUTOMATICALLY on your first `sandbox`/`start_server`/`sandbox_cp` call (creating or reviving the container — the first call may take extra seconds). Never ask the user to start it.",
          ]
        : sandboxAllowed
          ? [
              "",

              `Sandbox: BLOCKED for this run. ${sandboxBlockedReason} If the task involves building, running, or testing code, tell the user this FIRST before planning around it.`,
            ]
          : []),
    ].join("\n");

    const memoryText =
      this.session.getContextBlock("memory")?.content.trim() ?? "";
    const memoryContext = task?.projectId
      ? [
          "## Project Memory",
          '(Shared across runs and agents; you own it. Update it with the set_context tool, label "memory" — mode "replace" to rewrite the digest, "append" for quick additions. Record durable facts as you discover them. For discrete facts worth archiving with provenance, use memory_save; search the archive with memory_recall.)',
          "",
          memoryText || "(empty — nothing recorded for this project yet)",
        ].join("\n")
      : "";

    const skillsContext = buildSkillsPrimer(
      this.workspaceSkills?.cachedDescriptors() ?? [],
      { limit: 8, budgetChars: 6000 },
    );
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
        mcpManager.callMcpTool(params),
      );
    }
    const mcpToolNames = Object.keys(mcpToolSet);

    const allowedCloudTools = baseAllowedTools ?? [...CLOUD_TOOL_NAMES];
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

              ...(skillsContext ? SKILL_TOOL_NAMES : []),

              ...(memoryContext ? ["set_context"] : []),

              ...(this.env.LOADER ? ["execute_code"] : []),

              "delegate",

              ...scheduledOutputTools,
              ...mcpToolNames,
            ]),
          )
        : undefined;

    const scheduledSystem = withScheduledAutomationContract(
      meta.systemPrompt ??
        "You are Liaoran, a GTD assistant for the user. Use the GTD tools to triage tasks, post comments, and update statuses. Be concise.",
      {
        scheduledAutomation: this.turnScheduledAutomation,
        quietScheduledAutomation: this.turnQuietScheduledAutomation,
      },
    );
    const baseSystem = deps.recurringTaskScopeId
      ? `${scheduledSystem}\n\nRECURRING TASK SCOPE: This run is exclusively for task ${deps.recurringTaskScopeId}. Do not execute, update, complete, assign, comment on, attach files to, or otherwise act on any other recurring task.`
      : scheduledSystem;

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
        !SKILL_TOOL_NAMES.some((skill) => skill === name) &&
        isPlanGateOpen(name, planFeatures),
    );
    const sandboxCloudTools = buildToolSet(deps, subordinateToolNames);

    const cloudTools = buildToolSet(
      {
        ...deps,
        ...(this.env.LOADER
          ? { codemode: { host: this, sandboxTools: sandboxCloudTools } }
          : {}),

        ...(sandboxKey && sandboxProject
          ? {
              sandbox: createSandboxToolDeps(
                {
                  env: this.env,
                  db,
                  userId: meta.userId,
                  sandboxKey,
                  projectId: sandboxProject,
                },
                meta.agentTaskId,
              ),
            }
          : sandboxAllowed
            ? { sandbox: { blockedReason: sandboxBlockedReason } }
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
            agentId: meta.agentId,
            parentAgentTaskId: meta.agentTaskId,
            taskId: meta.taskId,
            recurringTaskScopeId: deps.recurringTaskScopeId,
            blockedCommentTaskId: this.blockedCommentTaskIdFor(meta),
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
      : [
          currentTimeLine(now, userTimezone),
          todaySnapshotLine(
            buildTaskSnapshot(snapshotRows, { now, timezone: userTimezone }),
          ),
          task &&
            !this.turnQuietScheduledAutomation &&
            currentTaskLine(task, {
              agentId: meta.agentId,
              projectName: projects.find(
                (project) => project.id === task.projectId,
              )?.name,
            }),
        ].filter((line): line is string => Boolean(line));
    this.turnContext = { userMessageId, lines: turnContextLines };

    return {
      model,
      system: buildAgentSystemPrompt({
        baseSystem,
        workspacePrimer: [memoryContext, skillsContext, workspacePrimer]
          .filter(Boolean)
          .join("\n\n"),
        responseLanguage,
        runtimeContext,
      }),
      messages: withTurnContext(ctx.messages, turnContextLines),
      tools: {
        ...cloudTools,
        ...mcpToolSet,
        ...delegateTools,
        ...completion.tools,
      },
      ...(completion.stopWhen ? { stopWhen: completion.stopWhen } : {}),
      ...(activeTools ? { activeTools } : {}),
    };
  }

  override async beforeToolCall(
    ctx: ToolCallContext,
  ): Promise<ToolCallDecision | void> {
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
    const db = await getTenantDb(meta.userId, this.env);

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

  async abort(): Promise<{ aborted: true }> {
    this.cancelAllChats();

    try {
      const queued = await this.listSubmissions({
        status: ["pending", "running"],
      });
      for (const sub of queued) {
        await this.cancelSubmission(sub.submissionId, "stopped by user").catch(
          () => {},
        );
      }
    } catch (err) {
      log.warn("LiaoranTaskAgent", "abort: submission drain failed", {
        agentTaskId: this.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    await this.releaseSubAgents("live");
    log.info("LiaoranTaskAgent", "abort", { agentTaskId: this.name });
    return { aborted: true };
  }

  protected override async onChatRecovery(
    ctx: ChatRecoveryContext,
  ): Promise<ChatRecoveryOptions | void> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return { persist: true, continue: false };
    const db = await getTenantDb(meta.userId, this.env);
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
    const meta: TaskMeta = { ...rest, startedAt: Date.now() };
    await this.ctx.storage.put(META_KEY, meta);

    log.info("LiaoranTaskAgent", "startTask", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      taskId: meta.taskId,
    });

    const messageId = crypto.randomUUID();

    if (
      meta.scheduledAutomation === true ||
      meta.quietScheduledAutomation === true
    ) {
      await this.ctx.storage.put(`${DISPATCH_TURN_PREFIX}${messageId}`, true);
    }
    await this.submitMessages(
      [
        {
          id: messageId,
          role: "user",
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
    const db = await getTenantDb(meta.userId, this.env);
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
  }): Promise<{ accepted: boolean }> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta?.taskId) return { accepted: false };
    await this.submitMessages(
      [
        {
          id: crypto.randomUUID(),
          role: "user",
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
      await snapshotSandbox(
        this.env,
        db,
        await sandboxKeyForProject(meta.userId, projectId),
      );
    } catch {}
  }

  private async releaseSubAgents(scope: SubAgentReapScope): Promise<void> {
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
      }
    } catch (err) {
      log.warn("LiaoranTaskAgent", "sub-agent release failed", {
        agentTaskId: this.name,
        error: errorMessage(err),
      });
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
    await this.releaseSubAgents("all");

    await this.schedule(
      AGENT_SCHEDULES.destroy.delaySeconds,
      AGENT_SCHEDULES.destroy.callback,
      undefined,
      { idempotent: true },
    );
    return { wiped: true };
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

    const db = await getTenantDb(meta.userId, this.env);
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

    const db = await getTenantDb(meta.userId, this.env);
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
    const db = await getTenantDb(meta.userId, this.env);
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
    await agentTaskService.failAgentTask(db, meta.agentTaskId, error);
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
    summary: string,
  ): Promise<void> {
    const row = await agentTaskService.getAgentTask(db, meta.agentTaskId);
    if (!row || row.status !== "running") return;
    const quietScheduledAutomation = this.turnQuietScheduledAutomation;

    this.ctx.waitUntil(this.releaseSubAgents("terminal"));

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
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;
    const db = this.turnDb ?? (await getTenantDb(meta.userId, this.env));
    await persistStepUsage(
      db,
      meta.agentTaskId,
      ctx,
      "LiaoranTaskAgent",
      this.env,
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

    const db = await getTenantDb(meta.userId, this.env);

    if (result.status === "aborted") {
      await this.releaseSubAgents("live");

      this.ctx.waitUntil(this.snapshotWorkbench(db, meta));
      return;
    }

    if (result.status === "error") {
      await this.releaseSubAgents("live");
      this.ctx.waitUntil(this.snapshotWorkbench(db, meta));
      await agentTaskService.failAgentTask(
        db,
        meta.agentTaskId,
        result.error ?? "unknown error",
      );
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
