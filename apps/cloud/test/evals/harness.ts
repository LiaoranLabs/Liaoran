import { getWorkspace } from "@cloudflare/computer";
import { getAgentByName } from "agents";
import { taskDueDate, zonedTaskDate } from "@liaoran/shared";
import {
  generateText,
  stepCountIs,
  type LanguageModel,
  type ModelMessage,
  type StopCondition,
  type Tool,
  type ToolSet,
} from "ai";
import { env } from "cloudflare:test";

import { runEntityWrite, type TenantDb } from "../../src/db";
import * as schema from "../../src/db/schema/tenant";
import {
  assembleSystemPrompt,
  buildProjectMemoryContext,
  buildTurnContextLines,
  buildWorkspacePrimer,
} from "../../src/agent/prompt/assemble";
import {
  buildRuntimeContext,
  withTurnContext,
} from "../../src/agent/runtime-context";
import {
  scheduledRunCompletion,
  settledRunSummary,
  taskAutomationSettlementPolicy,
} from "../../src/agent/scheduled-automation";
import { inferResponseLanguageFromText } from "../../src/lib/agent-language";
import { buildToolSet, type ToolDeps } from "../../src/lib/agent-tools";
import type { SandboxExecDeps } from "../../src/lib/agent-tools/types";
import { createFetchUrlTool } from "../../src/lib/agent-tools/fetch-url";
import { createWebSearchTool } from "../../src/lib/agent-tools/web-search";
import { createEnvelopedWorkspaceTools } from "../../src/lib/agent-tools/workspace-tools";
import { resolvePlanFeaturesOrNull } from "../../src/lib/billing/plan-features";
import * as agentTaskService from "../../src/services/agent-task";
import {
  commentTriggeredBrief,
  manualRunBrief,
  scheduledTriggeredBrief,
} from "../../src/services/agent-dispatch";
import * as commentService from "../../src/services/comment";
import { resolveProjectDir } from "../../src/services/project-workspace";
import * as taskService from "../../src/services/task";
import { getProvisionedLiaoran, provisionTestUser } from "../user-fixture";
import {
  evaluateExpectations,
  type AssertionResult,
  type EvalExpectations,
  type EvalRunRecord,
  type EvalTaskState,
} from "./expectations";

export interface EvalWorld {
  projects?: { ref: string; name: string }[];
  tasks?: {
    ref: string;
    title: string;
    status?: string;
    description?: string;
    priority?: string;
    projectRef?: string;
    dueDays?: number;
    time?: string;
    assignedToAgent?: boolean;
    recurrence?: { rule: string; intervalMinutes?: number };
  }[];
  comments?: { taskRef: string; text: string; byAgent?: boolean }[];
}

export interface EvalCase {
  id: string;
  description?: string;
  timezone: string;
  trigger: {
    kind: "comment" | "manual" | "scheduled" | "chat";
    taskRef?: string;
    text?: string;
    quiet?: boolean;
  };
  world: EvalWorld;
  sandbox?: boolean;
  web?: {
    search?: { title: string; url: string; description: string }[];
    pages?: Record<string, string>;
  };
  expect: EvalExpectations;
}

export interface EvalOutcome {
  caseId: string;
  pass: boolean;
  assertions: AssertionResult[];
  record: EvalRunRecord;
  system: string;
  messages: ModelMessage[];
  steps: number;
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null };
  error?: string;
}

function snapshotTask(task: Record<string, unknown>): EvalTaskState {
  const due = task.dueDate as Date | string | null | undefined;
  return {
    title: String(task.title),
    status: String(task.status),
    priority: (task.priority as string | null) ?? null,
    dueDate: due ? new Date(due).toISOString() : null,
    time: (task.time as string | null) ?? null,
    timezone: (task.timezone as string | null) ?? null,
    description: (task.description as string | null) ?? null,
    projectId: (task.projectId as string | null) ?? null,
  };
}

async function seedWorld(
  db: TenantDb,
  world: EvalWorld,
  { agentId, now, timezone }: { agentId: string; now: Date; timezone: string },
) {
  const refIds: Record<string, string> = {};
  for (const project of world.projects ?? []) {
    const id = crypto.randomUUID();
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .insert(schema.projects)
          .values({ id, name: project.name })
          .returning(),
    });
    refIds[project.ref] = id;
  }
  const today = zonedTaskDate(now, timezone);
  for (const task of world.tasks ?? []) {
    const dueDate =
      task.dueDays === undefined
        ? null
        : taskDueDate(
            today.add({ days: task.dueDays }).toString(),
            task.time ?? null,
            timezone,
          );
    const created = await taskService.createTask(db, {
      title: task.title,
      status: task.status,
      description: task.description ?? null,
      priority: task.priority ?? null,
      projectId: task.projectRef ? refIds[task.projectRef] : null,
      dueDate,
      time: task.dueDays === undefined ? null : (task.time ?? null),
      timezone,
      assigneeId: task.assignedToAgent ? agentId : null,
      recurrence: task.recurrence ?? null,
    });
    refIds[task.ref] = created.id;
  }
  return refIds;
}

function withExecute(
  base: Tool,
  execute: (input: Record<string, unknown>) => Promise<unknown>,
): Tool {
  return {
    ...base,
    execute: (input: unknown) => execute(input as Record<string, unknown>),
  } as Tool;
}

const sandboxUnavailable = async (): Promise<never> => {
  throw new Error("The sandbox is unavailable in evals.");
};
const unavailableSandbox: SandboxExecDeps = {
  getExec: sandboxUnavailable,
  getPreviewUrl: sandboxUnavailable,
  startServer: sandboxUnavailable,
};

function triggerBrief(
  evalCase: EvalCase,
  taskId: string | undefined,
  now: Date,
  recurring: boolean,
): string {
  const { trigger } = evalCase;
  if (trigger.kind === "chat") return trigger.text ?? "";
  if (!taskId) throw new Error(`${evalCase.id}: trigger needs a taskRef`);
  if (trigger.kind === "comment")
    return commentTriggeredBrief({
      taskId,
      trigger: "comment",
      text: trigger.text ?? null,
    });
  if (trigger.kind === "manual") return manualRunBrief(taskId);
  return scheduledTriggeredBrief({
    taskId,
    triggerAt: now.toISOString(),
    recurring,
    quietScheduledAutomation: trigger.quiet === true,
  });
}

async function readTasks(
  db: TenantDb,
  refIds: Record<string, string>,
  refs: string[],
) {
  const states: Record<string, EvalTaskState> = {};
  for (const ref of refs) {
    const task = await taskService.getTask(db, refIds[ref]!);
    if (task) states[ref] = snapshotTask(task as Record<string, unknown>);
  }
  return states;
}

function sumCost(providerMetadata: unknown[]): number | null {
  let total = 0;
  let found = false;
  for (const metadata of providerMetadata) {
    const cost = (
      metadata as { openrouter?: { usage?: { cost?: unknown } } } | undefined
    )?.openrouter?.usage?.cost;
    if (typeof cost === "number") {
      total += cost;
      found = true;
    }
  }
  return found ? total : null;
}

export async function runEvalCase(
  evalCase: EvalCase,
  model: LanguageModel,
): Promise<EvalOutcome> {
  const { db, userId } = await provisionTestUser();
  const agent = await getProvisionedLiaoran(db);
  const now = new Date();
  const timezone = evalCase.timezone;
  const refIds = await seedWorld(db, evalCase.world, {
    agentId: agent.id,
    now,
    timezone,
  });
  const taskRefs = (evalCase.world.tasks ?? []).map((task) => task.ref);
  for (const comment of evalCase.world.comments ?? [])
    await commentService.createComment(db, {
      taskId: refIds[comment.taskRef]!,
      userId: comment.byAgent ? agent.id : userId,
      text: comment.text,
    });
  const initialTasks = await readTasks(db, refIds, taskRefs);

  const trigger = evalCase.trigger;
  const taskId = trigger.taskRef ? refIds[trigger.taskRef] : undefined;
  const task = taskId ? await taskService.getTask(db, taskId) : null;
  const scheduled = trigger.kind === "scheduled";
  const quiet = trigger.quiet === true;
  const recurring = task?.recurrence != null;
  const agentTask = await agentTaskService.createAgentTask(db, {
    agentId: agent.id,
    taskId: taskId ?? null,
    kind: trigger.kind === "chat" ? "chat" : "task",
  });

  const workspace = await getAgentByName(env.UserWorkspace, userId);
  using nativeWorkspace = await getWorkspace({
    __getWorkspaceStub: (): PromiseLike<unknown> =>
      workspace.__getWorkspaceStub(),
  });
  const deps: ToolDeps = {
    db,
    billingEnv: env,
    postgres: env.HYPERDRIVE,
    workspace,
    nativeWorkspace,
    userId,
    userName: null,
    userTimezone: timezone,
    agentId: agent.id,
    agentName: agent.name,
    agentTaskId: agentTask.id,
    taskId,
    recurringTaskScopeId: recurring && taskId ? taskId : undefined,
    agentTaskKind: trigger.kind === "chat" ? "chat" : "task",
    requireExplicitTaskId: taskId == null,
    broadcast: async () => {},
    webSearch: null,
    dispatchTask: async () => ({
      ok: false,
      reason: "dispatch_unavailable",
      message: "Task execution is unavailable in evals.",
    }),
    sandbox: evalCase.sandbox ? unavailableSandbox : undefined,
  };
  const pages = evalCase.web?.pages ?? {};
  const completion = scheduledRunCompletion(scheduled);
  const tools: ToolSet = {
    ...buildToolSet(deps),
    ...createEnvelopedWorkspaceTools(nativeWorkspace),
    web_search: withExecute(createWebSearchTool(deps), async () => ({
      results: evalCase.web?.search ?? [],
    })),
    fetch_url: withExecute(
      createFetchUrlTool({ nativeWorkspace }),
      async (input) => {
        const url = String(input.url ?? "");
        return pages[url] ?? `Error: ${url} returned 404`;
      },
    ),
    ...completion.tools,
  };

  const projects = (evalCase.world.projects ?? []).map((project) => ({
    id: refIds[project.ref]!,
    name: project.name,
  }));
  const planFeatures = await resolvePlanFeaturesOrNull(
    env.HYPERDRIVE,
    env,
    userId,
  );
  const responseLanguage = inferResponseLanguageFromText(
    trigger.text ?? task?.title ?? "",
  );
  const system = assembleSystemPrompt({
    personaPrompt: agent.botConfig?.systemPrompt,
    scheduledAutomation: scheduled && !quiet,
    quietScheduledAutomation: quiet,
    recurringTaskScopeId: deps.recurringTaskScopeId,
    responseLanguage,
    context: buildProjectMemoryContext(task?.projectId ? "" : null),
    workspacePrimer: buildWorkspacePrimer({
      projectDir: task?.projectId
        ? await resolveProjectDir(db, task.projectId)
        : null,
      codeExecutionAllowed: false,
      sandboxAllowed: evalCase.sandbox === true,
    }),
    runtimeContext: buildRuntimeContext({
      timezone,
      planFeatures,
      projects: projects.map((project) => project.name),
    }),
  });
  const messages = withTurnContext(
    [
      {
        role: "user",
        content: triggerBrief(evalCase, taskId, now, recurring),
      },
    ],
    buildTurnContextLines({
      now,
      timezone,
      snapshotRows: await taskService.listOpenTaskSnapshotRows(db),
      chat: trigger.kind === "chat",
      agentId: agent.id,
      task,
      showCurrentTask: !quiet,
      projects,
    }),
  );

  const stopWhen: StopCondition<ToolSet>[] = [stepCountIs(50)];
  if (completion.stopWhen) stopWhen.push(completion.stopWhen);
  let result: Awaited<ReturnType<typeof generateText>> | null = null;
  let error: string | undefined;
  try {
    result = await generateText({ model, system, messages, tools, stopWhen });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }

  const comments = [];
  for (const ref of taskRefs)
    for (const comment of await commentService.listComments(db, refIds[ref]!))
      comments.push({
        taskRef: ref,
        text: comment.text,
        byAgent: comment.userId === agent.id || comment.agentTaskId != null,
      });
  const reply = settledRunSummary(result?.text ?? "", scheduled);
  const settlement = taskAutomationSettlementPolicy({
    scheduledAutomation: scheduled && !quiet,
    quietScheduledAutomation: quiet,
    hasSourceTask: trigger.taskRef != null && trigger.kind !== "chat",
    summary: reply,
    turnCommentPosted:
      result?.steps.some((step) =>
        step.toolCalls.some((call) => call.toolName === "task_comment"),
      ) ?? false,
  });
  if (settlement.postClosingSummary && trigger.taskRef)
    comments.push({ taskRef: trigger.taskRef, text: reply, byAgent: true });
  const record: EvalRunRecord = {
    now: now.toISOString(),
    timezone,
    refIds,
    toolCalls:
      result?.steps.flatMap((step) =>
        step.toolCalls.map((call) => ({
          name: call.toolName,
          input: call.input,
        })),
      ) ?? [],
    reply,
    initialTasks,
    tasks: await readTasks(db, refIds, taskRefs),
    comments,
  };
  const assertions = error
    ? [{ name: "run completes", pass: false, detail: error }]
    : evaluateExpectations(evalCase.expect, record);
  return {
    caseId: evalCase.id,
    pass: assertions.every((assertion) => assertion.pass),
    assertions,
    record,
    system,
    messages,
    steps: result?.steps.length ?? 0,
    usage: {
      inputTokens: result?.totalUsage.inputTokens ?? 0,
      outputTokens: result?.totalUsage.outputTokens ?? 0,
      costUsd: sumCost(
        result?.steps.map((step) => step.providerMetadata) ?? [],
      ),
    },
    ...(error ? { error } : {}),
  };
}
