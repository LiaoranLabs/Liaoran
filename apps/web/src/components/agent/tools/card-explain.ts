import type { ToolRenderer } from "./types";
import { colorizeLine } from "./kanban/colorize";

export const renderer: ToolRenderer = {
  formatCommand: () => "explain card",
  colorizeLine,
  preserveFormatting: true,
};
