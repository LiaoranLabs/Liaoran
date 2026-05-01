import type { ToolRenderer } from "../types";

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const file = typeof a.filename === "string" ? a.filename : "";
    return file ? `delete memory ${file}` : "delete memory";
  },
};
