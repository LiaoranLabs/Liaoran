import { tool } from "ai";
import { Type } from "@sinclair/typebox";
import { toolErr, toolOk } from "@liaoran/shared/agent/tool-results";
import {
  INVALID_SECTION_TITLE,
  normalizeSectionTitle,
  updateSection,
} from "../../services/section";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  sectionId: Type.String({
    description: "Existing section ID. Use project_view to find it.",
  }),
  title: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
  description: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description: "New description. Pass null to clear it.",
    }),
  ),
});

export function createSectionUpdateTool(deps: ToolDeps) {
  return tool({
    description: "Rename a project section or change its description.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      if (args.title === undefined && args.description === undefined) {
        return toolErr(
          "no_section_changes",
          "Pass a title or description to update.",
        );
      }

      const title =
        args.title === undefined ? undefined : normalizeSectionTitle(args.title);
      if (title === null) {
        return toolErr("invalid_section_title", INVALID_SECTION_TITLE);
      }

      const section = await updateSection(deps.db, args.sectionId, {
        title,
        description: args.description,
      });
      if (!section) {
        return toolErr(
          "section_not_found",
          "Choose an existing section ID from project_view.",
        );
      }
      return toolOk({
        section: {
          id: section.id,
          projectId: section.projectId,
          title: section.title,
          description: section.description,
        },
      });
    },
  });
}
