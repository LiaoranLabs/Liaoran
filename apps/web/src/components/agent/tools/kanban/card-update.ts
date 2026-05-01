import type { ToolRenderer } from "../types";
import { colorizeLine } from "./colorize";

export const renderer: ToolRenderer = {
  formatCommand: (a) => `update card${a.name ? ` "${a.name}"` : ""}`,
  colorizeLine,
  preserveFormatting: true,
};
