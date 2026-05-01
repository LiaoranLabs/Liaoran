import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const cmd = typeof a.command === "string" ? a.command : "";
    return cmd || "shell";
  },
  preserveFormatting: true,
};
