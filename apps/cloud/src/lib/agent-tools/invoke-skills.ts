/**
 * invoke_skills — load a local SKILL.md from the user's shared
 * workspace and inject its full instructions on demand.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as agentSkillsService from "../../services/agent-skills";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  skill: Type.String({
    description:
      "Skill name to load from /.liaoran/skills. Use the exact name shown in the skills index, with or without a leading $ or slash.",
  }),
});
type Args = Static<typeof Parameters>;

export function createInvokeSkillsTool(deps: ToolDeps) {
  return tool({
    description:
      "Load the full SKILL.md instructions for a local skill listed in the system skills index under /.liaoran/skills. Call this before responding when a skill matches the user's request.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const skill = await agentSkillsService.loadSkill(deps.workspace, args.skill);
      if (!skill) {
        const available = await agentSkillsService.listSkills(deps.workspace);
        const names = available.map((item) => item.name).join(", ");
        return names
          ? `Unknown skill "${args.skill}". Available skills: ${names}.`
          : "No local skills are installed under /.liaoran/skills.";
      }

      return agentSkillsService.formatLoadedSkill(skill);
    },
  });
}
