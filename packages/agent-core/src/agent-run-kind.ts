/**
 * Single source of truth for everything kind-specific about an
 * agent_task run. Adding a new kind = add a row to KIND_REGISTRY.
 *
 * Each kind defines:
 *  - behavior flags (notifyOnQueue, taskless, resumeTasklessOnRestart,
 *    parkOnQuestion) used by guards, recovery, and turn settlement.
 *  - defaultTitle, used as the cardTitle when there's no backing
 *    user task.
 *  - buildModeInstruction(cardId): the single-paragraph "Mode: ..."
 *    line injected into the default system-prompt template.
 *  - buildResumePrompt(taskPrompt): the system message written when
 *    an interrupted session resumes.
 *  - buildSystemPrompt(params): optional early-return that bypasses
 *    the default template entirely. Returns null to fall through.
 *    Use this for taskless kinds whose default per-task framing is
 *    actively wrong.
 */
export interface AgentRunKindDef {
  /** Queueing this kind creates an agent_run bell notification. */
  notifyOnQueue: boolean;
  taskless: boolean;
  /** Queueing this kind runs the assignee gates: the stale-pending
   * sweep, agent-must-be-the-task's-assignee, and no-unfinished-
   * sub-tasks. Ungated kinds (triage, chat) may target any task. */
  assigneeGated: boolean;
  /** Whether a TASKLESS run of this kind flips back to pending after a
   * restart interrupted it (vs failing). Named narrowly on purpose:
   * task-bound runs always requeue regardless of this flag. */
  resumeTasklessOnRestart: boolean;
  /** Task-bound runs that end by asking the user something park in
   * "discussion" (waiting for the reply) instead of completing. False
   * for chat-shaped kinds whose normal output IS a comment. */
  parkOnQuestion: boolean;
  defaultTitle: string;
  buildModeInstruction: (cardId: string) => string;
  buildResumePrompt: (taskPrompt: string) => string;
  buildSystemPrompt?: (params: SystemPromptParams) => string | null;
}

export interface SystemPromptParams {
  cardId: string;
  cardTitle: string;
  memoriesSection: string;
  instruction: string;
}

const join = (lines: string[]) => lines.join("\n");

export const KIND_REGISTRY = {
  execution: {
    notifyOnQueue: false,
    taskless: false,
    assigneeGated: true,
    resumeTasklessOnRestart: false,
    parkOnQuestion: true,
    defaultTitle: "Task execution",
    buildModeInstruction: () =>
      "**Trigger:** New assignment — follow the assignment-triggered workflow.",
    buildResumePrompt: (taskPrompt) =>
      join([
        "You were previously working on this task but the session was interrupted.",
        "Your prior conversation has been restored.",
        "",
        "Here is the current task context for reference:",
        taskPrompt,
        "",
        "Please review your prior work and continue from where you left off.",
        "Any files you previously modified are still on disk.",
      ]),
  },
  chat: {
    notifyOnQueue: false,
    taskless: false,
    assigneeGated: false,
    resumeTasklessOnRestart: false,
    parkOnQuestion: false,
    defaultTitle: "Chat",
    buildModeInstruction: () =>
      "**Mode:** Chat — this is a conversation task. Reply to the user's latest comment using `task_comment`. Be helpful and conversational. Do NOT change the task status, do NOT set it to in_progress or done. Just respond to what the user said.",
    buildResumePrompt: (taskPrompt) =>
      join([
        "You are continuing a previous activity as a new chat.",
        "Your prior conversation has been restored.",
        "",
        "Here is the current task context and the latest user comment:",
        taskPrompt,
        "",
        "Reply to the latest human comment using `task_comment`.",
        "Do not change the task status.",
      ]),
  },
  // Direct chat with an agent from the sidebar — taskless, no GTD task
  // backing it. The user types into the agent_task chat surface and the
  // agent replies conversationally; project context flows through the
  // GTD tools (projects_list / tasks_list) the agent can call itself.
  "agent-chat": {
    notifyOnQueue: false,
    taskless: true,
    assigneeGated: false,
    resumeTasklessOnRestart: false,
    parkOnQuestion: false,
    defaultTitle: "Direct chat",
    buildModeInstruction: () =>
      "**Mode:** Direct chat — the user opened a free-form conversation with you from the agent sidebar. There is no backing task. Respond conversationally; if the user asks you to act on tasks or projects, use the GTD tools (`tasks_list`, `task_view`, `task_update`, etc.) directly. Don't invent a parent task.",
    buildResumePrompt: (taskPrompt) =>
      join([
        "You are continuing a previous direct chat session.",
        "Your prior conversation has been restored.",
        "",
        taskPrompt,
        "",
        "Pick up the conversation from the latest user message.",
      ]),
  },
  "gtd-task-triage": {
    notifyOnQueue: true,
    taskless: false,
    assigneeGated: false,
    resumeTasklessOnRestart: false,
    parkOnQuestion: true,
    defaultTitle: "Liaoran triage",
    buildModeInstruction: (cardId) =>
      `**Mode:** Liaoran task triage — this is an agent_task run against target task \`${cardId}\`, not a separate GTD meta task. Do not mark the target done and do not change its assignee; you are organizing, not executing. Read the target with \`task_view({ taskId: "${cardId}" })\`, load broader context with \`projects_list()\` and \`tasks_list({ view: "available" })\`, then apply triage via \`task_update({ taskId: "${cardId}", ... })\`. If intent is ambiguous, post one focused question via \`task_comment({ taskId: "${cardId}", text: ... })\` and stop. When triage is complete or waiting on the user, stop; the runner closes this run automatically.`,
    buildResumePrompt: (taskPrompt) =>
      join([
        "You are continuing a previous Liaoran triage activity.",
        "Your prior conversation has been restored.",
        "",
        "Here is the current task context and the latest user comment:",
        taskPrompt,
        "",
        "Continue the GTD clarification/organization flow from the latest user comment.",
        "Do not execute the target task or mark it done.",
      ]),
  },
  "gtd-inbox": {
    notifyOnQueue: true,
    taskless: true,
    assigneeGated: false,
    resumeTasklessOnRestart: true,
    parkOnQuestion: false,
    defaultTitle: "Process my inbox",
    buildModeInstruction: () =>
      `**Mode:** Liaoran inbox triage run — this is an agent_task only, not a GTD task. There is no internal meta task to update or complete. Use \`tasks_list({status: "inbox"})\` to find captured items, then use explicit task IDs with \`task_view\`, \`task_update\`, and \`task_comment\`. For each inbox item decide and apply: actionable → next/waiting/someday/reference with contexts, priority, project/area when clear; ambiguous → ask one focused question on that specific task. When many independent items need the same treatment, fan out with \`delegate\` in waves — the delegate tool description states the per-wave limit; consolidate results, then issue the next wave. When no more inbox items can be clarified now, stop; the runner closes this run automatically.`,
    buildResumePrompt: (taskPrompt) =>
      join([
        "You are continuing a previous Liaoran inbox triage run.",
        "Your prior conversation has been restored.",
        "",
        "Current state of the system:",
        taskPrompt,
        "",
        "Pick up where you left off. Use `tasks_list({status: \"inbox\"})`",
        "to find any items still uncleared and continue applying your",
        "inbox-clarify rules. When no more inbox items can be clarified,",
        "stop; the runner closes this run automatically.",
      ]),
    buildSystemPrompt: (params) =>
      `You are running GTD inbox clarification.\n\n**Run ID:** ${params.cardId}\n**Title:** ${params.cardTitle}\n${params.memoriesSection}\n${params.instruction}`,
  },
} as const satisfies Record<string, AgentRunKindDef>;

/** Every registered run kind. */
export type AgentRunKind = keyof typeof KIND_REGISTRY;

const FALLBACK = KIND_REGISTRY.execution;

export function kindDef(kind: string): AgentRunKindDef {
  return (
    (KIND_REGISTRY as Record<string, AgentRunKindDef>)[kind] ?? FALLBACK
  );
}

export function isChatRun(kind: string): boolean {
  return kind === "chat";
}
