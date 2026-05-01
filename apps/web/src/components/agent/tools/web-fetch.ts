import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const url = typeof a.url === "string" ? a.url : "";
    try {
      return `fetch ${new URL(url).hostname}`;
    } catch {
      return url ? `fetch ${url}` : "fetch";
    }
  },
  foldByDefault: true,
};
