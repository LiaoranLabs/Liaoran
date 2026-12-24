import { getProjectName, getTaskTitle } from "./name-resolvers.ts";

const FS_METHODS = new Map([
  ["readFile", "read"],
  ["writeFile", "write"],
  ["appendFile", "write"],
  ["readdir", "list"],
  ["unlink", "delete"],
  ["rm", "delete"],
]);

export const FILE_ACTIONS = new Set([
  "read",
  "write",
  "edit",
  "delete",
  "list",
  "find",
  "grep",
]);

const CODE_TOKENS = new RegExp(
  [
    /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/,
    /"(?:\\[\s\S]|[^"\\])*(?:"|$)/,
    /'(?:\\[\s\S]|[^'\\])*(?:'|$)/,
    /`(?:\\[\s\S]|[^`\\])*(?:`|$)/,
    /\btools\s*(?:\.\s*(\w+)|\[\s*["'](\w+)["']\s*\])\s*\(/,
    /\b(\w+)\s*\(/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "g",
);

const FIRST_LITERAL =
  /^\s*(?:\{\s*["']?(\w+)["']?\s*:\s*)?(["'`])([^"'\r\n`\\]{1,320})\2\s*[,})]/;

function codeSubject(tool: string, input: string): string {
  const match = FIRST_LITERAL.exec(input);
  if (!match || match[3].includes("${")) return "";
  const [, key, , value] = match;
  if (key === "taskId" && tool.startsWith("task_"))
    return getTaskTitle(value) ?? "";
  if (key === "projectId" && tool !== "attach_to_task")
    return getProjectName(value) ?? "";
  if (key === "url" && tool === "fetch_url") {
    try {
      return new URL(value).hostname;
    } catch {
      return "";
    }
  }
  if (value.includes("://")) return "";
  if (key === "title" && (tool === "task_create" || tool === "attach_to_task"))
    return value;
  if (key === "query" && tool === "web_search") return value;
  if (
    (key === "path" || !key) &&
    (FILE_ACTIONS.has(tool) || tool === "attach_to_task")
  ) {
    return value.split(/[?#]/, 1)[0].split("/").filter(Boolean).at(-1) ?? "";
  }
  return "";
}

export function codeOperations(code: string) {
  const operations = new Map<string, string>();
  const source = code.slice(0, 16_384);
  for (const match of source.matchAll(CODE_TOKENS)) {
    const tool = match[1] ?? match[2] ?? FS_METHODS.get(match[3]);
    if (!tool) continue;
    const known = operations.get(tool);
    if (known && !known.startsWith(".")) continue;
    const offset = match.index + match[0].length;
    const subject = codeSubject(tool, source.slice(offset, offset + 400));
    if (!known || subject) operations.set(tool, subject);
  }
  return operations;
}

export function browserOperation(code: string) {
  const source = code.slice(0, 16_384);
  let method = "";
  for (const token of source.matchAll(CODE_TOKENS)) {
    if (token[3] === "attachToTarget") method ||= "Target.attachToTarget";
    if (token[3] !== "cdp") continue;
    const start = token.index + token[0].length;
    const input = source.slice(start, start + 2048).split(/\}\s*\)/, 1)[0];
    const name = /[{,]\s*["']?method["']?\s*:\s*["']([\w.]+)["']/.exec(
      input,
    )?.[1];
    if (!name) continue;
    if (name === "Target.createTarget" || name === "Page.navigate") {
      const url =
        /[{,]\s*["']?url["']?\s*:\s*(["'`])(https?:\/\/[^"'`\\\s]+)\1\s*[,}]/i.exec(
          input,
        )?.[2];
      if (url && !url.includes("${")) return { method: name, url };
    }
    if (name.endsWith(".enable")) continue;
    if (
      !method ||
      method === "Target.getTargets" ||
      method === "Target.attachToTarget"
    )
      method = name;
  }
  return { method, url: undefined };
}
