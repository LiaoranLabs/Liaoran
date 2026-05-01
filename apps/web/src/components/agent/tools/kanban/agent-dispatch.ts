import type { ToolRenderer } from "../types";
import { colorizeLine } from "./colorize";

export const renderer: ToolRenderer = {
  formatCommand: () => "dispatch agent",
  colorizeLine,
  preserveFormatting: true,
};
