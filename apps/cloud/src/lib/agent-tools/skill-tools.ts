/**
 * Think's skill tools, registered like every other cloud tool.
 *
 * activate_skill / read_skill_resource / run_skill_script are
 * constructed INSIDE Think from the skill catalog, so the builders
 * here can't create them — they re-bind the instances the agent hands
 * over via `deps.skillTools` (taken from the turn context). Absent
 * instances → null → buildToolSet skips the name (no catalog,
 * sub-agents).
 *
 * No output-contract shim: in think 0.12.1 these tools define no
 * `toModelOutput`, so the AI SDK default conversion already renders
 * their string outputs (including plan-gate block reasons) as plain
 * text. If a think upgrade adds one, re-check it against block
 * strings — see the transcript-poisoning note in fetch-url.ts.
 */
import type { Tool } from "ai";
import type { ToolDeps } from "./types";

export const SKILL_TOOL_NAMES = [
  "activate_skill",
  "read_skill_resource",
  "run_skill_script",
] as const;

function skillToolBuilder(name: (typeof SKILL_TOOL_NAMES)[number]) {
  return (deps: ToolDeps): Tool | null => deps.skillTools?.[name] ?? null;
}

export const createActivateSkillTool = skillToolBuilder("activate_skill");
export const createReadSkillResourceTool = skillToolBuilder(
  "read_skill_resource",
);
export const createRunSkillScriptTool = skillToolBuilder("run_skill_script");
