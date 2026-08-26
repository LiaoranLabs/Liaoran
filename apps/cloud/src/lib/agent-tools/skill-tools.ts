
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
