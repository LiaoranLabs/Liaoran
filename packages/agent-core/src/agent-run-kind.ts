
export interface AgentRunKindDef {

  taskless: boolean;

  resumeTasklessOnRestart: boolean;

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
  task: {
    taskless: false,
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
    taskless: true,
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
} as const satisfies Record<string, AgentRunKindDef>;


export type AgentRunKind = keyof typeof KIND_REGISTRY;

const FALLBACK = KIND_REGISTRY.task;

export function kindDef(kind: string): AgentRunKindDef {
  return (
    (KIND_REGISTRY as Record<string, AgentRunKindDef>)[kind] ?? FALLBACK
  );
}
