import type { ToolRenderer } from "../types";

const base: ToolRenderer = {
  preserveFormatting: true,
  foldByDefault: true,
};

export const navigate: ToolRenderer = {
  ...base,
  formatCommand: (a) => {
    const url = typeof a.url === "string" ? a.url : "";
    try { return `navigate ${new URL(url).hostname}`; } catch { return url ? `navigate ${url.slice(0, 40)}` : "navigate"; }
  },
};

export const snapshot: ToolRenderer = {
  ...base,
  formatCommand: () => "snapshot",
};

export const click: ToolRenderer = {
  ...base,
  formatCommand: (a) => `click ${typeof a.ref === "string" ? a.ref : ""}`.trim(),
};

export const type_: ToolRenderer = {
  ...base,
  formatCommand: (a) => {
    const ref = typeof a.ref === "string" ? a.ref : "";
    const text = typeof a.text === "string" ? (a.text.length > 20 ? a.text.slice(0, 17) + "..." : a.text) : "";
    return `type ${ref} "${text}"`.trim();
  },
};

export const scroll: ToolRenderer = {
  ...base,
  formatCommand: (a) => `scroll ${typeof a.direction === "string" ? a.direction : "down"}`,
};

export const press: ToolRenderer = {
  ...base,
  formatCommand: (a) => `press ${typeof a.key === "string" ? a.key : ""}`.trim(),
};

export const back: ToolRenderer = {
  ...base,
  formatCommand: () => "back",
};

export const getImages: ToolRenderer = {
  ...base,
  formatCommand: () => "get images",
};

export const vision: ToolRenderer = {
  ...base,
  formatCommand: () => "vision",
  foldByDefault: false,
};

export const console_: ToolRenderer = {
  ...base,
  formatCommand: (a) => {
    const js = typeof a.javascript === "string" ? a.javascript : "";
    return js ? `console ${js.length > 30 ? js.slice(0, 27) + "..." : js}` : "console";
  },
};
