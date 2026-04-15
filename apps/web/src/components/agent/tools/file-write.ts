import type { ToolRenderer } from "./types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path.split("/").pop() : "";
    return p ? `write ${p}` : "write file";
  },
  foldByDefault: true,
};
