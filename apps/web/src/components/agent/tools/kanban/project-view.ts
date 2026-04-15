import type { ToolRenderer } from "../types";
import { colorizeLine } from "./colorize";

export const renderer: ToolRenderer = {
  formatCommand: () => "view project",
  colorizeLine,
  preserveFormatting: true,
};
