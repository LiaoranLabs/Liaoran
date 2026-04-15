import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const lang = typeof a.language === "string" ? a.language : "";
    return lang ? `run ${lang}` : "execute code";
  },
  preserveFormatting: true,
};
