import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema.ts";
import type { ToolDeps } from "./types";

export function createBrowserTool({ browser }: ToolDeps) {
  if (!browser) return null;
  return tool({
    description: [
      "Give this step a short title in the user's language describing the goal. When reading a page, return its title, URL and the relevant text if available.",
      browser.description,
    ].join("\n"),
    inputSchema: typeboxSchema(
      Type.Object(
        {
          title: Type.Optional(
            Type.String({
              description:
                "User-facing action and subject, e.g. 'Check NYSE holiday hours'. Omit code, URLs, IDs, secrets and input values.",
            }),
          ),
          code: Type.String({
            description:
              "An async arrow function that drives the browser with `browser`.",
          }),
        },
        { additionalProperties: false },
      ),
    ),
    execute: ({ code }, options) => browser.execute({ code }, options),
    toModelOutput: ({ output }) => browser.toModelOutput({ output }),
  });
}
