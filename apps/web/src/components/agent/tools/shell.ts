import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const cmd = typeof a.command === "string" ? a.command : "";
    return cmd.length > 80 ? cmd.slice(0, 77) + "..." : cmd || "shell";
  },
  preserveFormatting: true,
};
