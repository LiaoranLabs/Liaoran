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
 * Envelope-wrapped like the rest of the tool family: each instance's
 * result is wrapped in { ok, data, error } (its string output lands in
 * `data`) and Think's toModelOutput (none in 0.12.1) is stripped so the
 * model reads the serialized envelope. Plan-gate block strings are
 * substituted for the result before execute, so they bypass the wrap
 * and the AI SDK default renders them as plain text.
 */
import type { Tool } from "ai";
import { wrapToolEnvelope } from "./envelope-wrap";
import type { ToolDeps } from "./types";

export const SKILL_TOOL_NAMES = [
  "activate_skill",
  "read_skill_resource",
  "run_skill_script",
] as const;

function skillToolBuilder(name: (typeof SKILL_TOOL_NAMES)[number]) {
  return (deps: ToolDeps): Tool | null => {
    const base = deps.skillTools?.[name];
    return base ? wrapToolEnvelope(name, base) : null;
  };
}

export const createActivateSkillTool = skillToolBuilder("activate_skill");
export const createReadSkillResourceTool = skillToolBuilder(
  "read_skill_resource",
);
export const createRunSkillScriptTool = skillToolBuilder("run_skill_script");
