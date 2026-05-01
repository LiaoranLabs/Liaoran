import type { ToolRenderer } from "../types";
import { colorizeLine } from "./colorize";

export const renderer: ToolRenderer = {
  formatCommand: () => "add comment",
  colorizeLine,
  preserveFormatting: true,
};
