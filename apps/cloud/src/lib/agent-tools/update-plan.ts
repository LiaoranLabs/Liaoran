/**
 * update_plan — the agent maintains a short live checklist for the run.
 * The terminal renders the plan (pinned above the feed) straight from
 * this tool's ARGS via the shared run-view; there's no persisted state
 * and nothing to render inline, so the tool just confirms. Because the
 * calls live in the transcript, the model sees its own latest plan in
 * context on the next turn — no special re-injection needed.
 */
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const PlanStep = Type.Object({
  label: Type.String({
    description: "One short step, imperative — e.g. 'Check the linked task'.",
  }),
  status: Type.Union(
    [
      Type.Literal("pending"),
      Type.Literal("in_progress"),
      Type.Literal("done"),
    ],
    {
      description:
        "pending = not started; in_progress = doing it now (keep exactly one); done = finished.",
    },
  ),
});

const Parameters = Type.Object({
  plan: Type.Array(PlanStep, {
    description:
      "The FULL ordered checklist for this run. Send the whole list every time — it replaces the previous plan.",
  }),
});

export function createUpdatePlanTool(_deps: ToolDeps) {
  return tool({
    description:
      "Maintain a short live checklist so the user sees your plan and progress. For any multi-step task, call it once up front with the steps, then again to flip a step to in_progress/done as you work. Always send the full ordered list. Skip it for trivial one-step runs.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const plan = args.plan ?? [];
      const done = plan.filter((s) => s.status === "done").length;
      const active = plan.find((s) => s.status === "in_progress");
      return toolText(
        active
          ? `Plan updated (${done}/${plan.length} done). Current step: ${active.label}`
          : `Plan updated (${done}/${plan.length} done).`,
      );
    },
  });
}
