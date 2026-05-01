import type { ToolRenderer } from "../types";
import { colorizeLine } from "./colorize";

export const renderer: ToolRenderer = {
  formatCommand: (a) => `create agent${a.name ? ` "${a.name}"` : ""}`,
  colorizeLine,
  preserveFormatting: true,
};
