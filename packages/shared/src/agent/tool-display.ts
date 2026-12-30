import {
  defaultLocale,
  translate,
  type Locale,
  type TranslationKey,
} from "../locales/index.ts";
import { SANDBOX_JOB_STATUS_LABEL_KEYS } from "./sandbox-tools.ts";
import { formatByteSize } from "../billing/format.ts";
import { codeOperations, FILE_ACTIONS } from "./code-activity.ts";
import { buildBrowserDisplay, type BrowserDetail } from "./browser-display.ts";
import type { RunCodeGroup, RunPart, ToolStatus } from "./run-view.ts";
import {
  getAgentName,
  getProjectName,
  getTaskTitle,
} from "./name-resolvers.ts";
import {
  isCommandTool,
  isGtdResult,
  isTextResult,
  parseWebSearchResult,
  parseFileReadResult,
  parsePlanGateFeature,
  parseSandboxExecResult,
  parseToolEnvelope,
  parseToolObject,
  stripAnsi,
  toolOutputFailed,
  type GtdToolResult,
  type FileReadResult,
} from "./tool-results.ts";

export type ToolKind =
  | "task"
  | "read"
  | "write"
  | "edit"
  | "files"
  | "search"
  | "web"
  | "command"
  | "code"
  | "delegate"
  | "memory"
  | "skill"
  | "preview"
  | "attachment"
  | "generic";

export type ToolTarget = { kind: "url" | "file" | "task"; value: string };

export function toolTargetLabel(target: ToolTarget): TranslationKey {
  return target.kind === "task"
    ? "agentDetail.openTask"
    : target.kind === "file"
      ? "terminal.tool.openFile"
      : "terminal.tool.openLink";
}
export interface ToolItem {
  label: string;
  detail?: string;
  target?: ToolTarget;
}
export type ToolDetail =
  | BrowserDetail
  | { kind: "gtd"; result: GtdToolResult }
  | { kind: "items"; items: ToolItem[]; truncated?: boolean }
  | {
      kind: "file";
      path: string;
      content?: string;
      fromLine?: number;
      totalLines?: number;
      info?: string;
    }
  | { kind: "diff"; path: string; oldText: string; newText: string }
  | {
      kind: "command";
      command: string;
      cwd?: string;
      stdout: string;
      stderr: string;
      exitCode: number | null;
      durationMs?: number;
      truncated?: boolean;
    }
  | { kind: "text"; text: string; code?: boolean; label?: TranslationKey };

export interface ToolDisplay {
  kind: ToolKind;
  titleKey: TranslationKey;
  title: string;
  summary: string;
  status: ToolStatus;
  badge?: { label: TranslationKey; value: number; danger?: boolean };
  target?: ToolTarget;
  error?: string;
  planGate: string | null;
  details: ToolDetail[];
}

export function toolDetailState(
  toolName: string,
  display: ToolDisplay,
  open: boolean | null,
) {
  const hasDetail = display.details.length > 0 || Boolean(display.error);
  const browser = toolName === "browser";
  const expanded =
    hasDetail && (open ?? (display.status === "error" && !browser));
  const showPage = browser && expanded;
  return {
    hasDetail,
    expanded,
    summary: showPage ? "" : display.summary,
    target: showPage ? undefined : display.target,
    inlineError:
      !expanded || browser ? display.error?.split("\n", 1)[0] : undefined,
    detailError: browser ? undefined : display.error,
  };
}

export type ToolInput = Pick<
  Extract<RunPart, { kind: "tool" }>,
  "toolName" | "args" | "result" | "status"
>;
type ToolContent = {
  data: unknown;
  read: FileReadResult | null;
  command: Extract<ToolDetail, { kind: "command" }> | null;
};
const TOOLS: Record<string, [ToolKind, TranslationKey]> = {
  read: ["read", "terminal.tool.read"],
  write: ["write", "terminal.tool.write"],
  edit: ["edit", "terminal.tool.edit"],
  list: ["files", "terminal.tool.list"],
  find: ["search", "terminal.tool.find"],
  grep: ["search", "terminal.tool.grep"],
  delete: ["files", "terminal.tool.delete"],
  tasks_list: ["task", "terminal.tool.tasksList"],
  task_changes: ["task", "terminal.tool.taskChanges"],
  task_view: ["task", "terminal.tool.taskView"],
  task_create: ["task", "terminal.tool.taskCreate"],
  task_update: ["task", "terminal.tool.taskUpdate"],
  task_assign: ["task", "terminal.tool.taskAssign"],
  task_comment: ["task", "terminal.tool.taskComment"],
  projects_list: ["task", "terminal.tool.projectsList"],
  project_view: ["task", "terminal.tool.projectView"],
  web_search: ["web", "terminal.tool.search"],
  fetch_url: ["web", "terminal.tool.fetch"],
  browser: ["web", "terminal.tool.browser"],
  sandbox: ["command", "terminal.tool.command"],
  sandbox_job: ["command", "terminal.tool.sandboxJob"],
  bash: ["command", "terminal.tool.command"],
  exec: ["command", "terminal.tool.command"],
  execute_code: ["code", "terminal.tool.executeCode"],
  delegate: ["delegate", "terminal.tool.delegate"],
  memory_save: ["memory", "terminal.tool.memorySave"],
  memory_recall: ["memory", "terminal.tool.memoryRecall"],
  activate_skill: ["skill", "terminal.tool.activateSkill"],
  read_skill_resource: ["skill", "terminal.tool.readSkill"],
  run_skill_script: ["command", "terminal.tool.runSkill"],
  start_server: ["command", "terminal.tool.startServer"],
  expose_preview: ["preview", "terminal.tool.preview"],
  attach_to_task: ["attachment", "terminal.tool.attach"],
  set_workspace: ["files", "terminal.tool.setWorkspace"],
};

const COMMAND_JOB_STATUS_LABELS = new Map<string, TranslationKey>(Object.entries(SANDBOX_JOB_STATUS_LABEL_KEYS));

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function firstLine(value: string): string {
  return value.split(/\r?\n/, 1)[0];
}

const COMPOSIO_ACTIONS = new Map<string, TranslationKey>([
  ["SEARCH_TOOLS", "terminal.tool.searchTools"],
  ["GET_TOOL_SCHEMAS", "terminal.tool.toolSchemas"],
  ["MANAGE_CONNECTIONS", "terminal.tool.manageConnections"],
  ["MULTI_EXECUTE_TOOL", "terminal.tool.runTools"],
  ["GMAIL_SEND_EMAIL", "terminal.tool.sendEmail"],
  ["OUTLOOK_SEND_EMAIL", "terminal.tool.sendEmail"],
  ["GMAIL_CREATE_EMAIL_DRAFT", "terminal.tool.draftEmail"],
  ["TWITTER_CREATION_OF_A_POST", "terminal.tool.postOnX"],
]);

function maskMcpSecrets(value: string) {
  return value
    .replace(/\bBearer\s+[\w.+/=-]+/gi, "Bearer …")
    .replace(
      /((?:api[_-]?key|token|secret|password|authorization|cookie)[\\"']*\s*[:=]\s*[\\"']*)(?:Basic\s+)?[^\s,}"'\\&]+/gi,
      "$1…",
    );
}

function mcpLabel(value: unknown) {
  const line = firstLine(text(Array.isArray(value) ? value[0] : value));
  if (!line || /:\/\/|^[{\[]/.test(line)) return "";
  return maskMcpSecrets(line).replace(/^(.{59}).{2,}$/su, "$1…");
}

function composioStep(name: string, args: ToolInput["args"], locale: Locale) {
  const tools =
    name === "MULTI_EXECUTE_TOOL" && Array.isArray(args.tools) ? args.tools : [];
  const first = record(tools[0]);
  const slug = text(first.tool_slug).toUpperCase();
  const action = /^[A-Z][A-Z0-9_]{1,63}$/.test(slug) ? slug : name;
  const params = tools.length ? record(first.arguments) : args;
  const key = COMPOSIO_ACTIONS.get(action);
  const label = key
    ? translate(locale, key)
    : action[0] + action.slice(1).toLowerCase().replaceAll("_", " ");
  const query = Array.isArray(args.queries)
    ? record(args.queries[0]).use_case
    : "";
  const preview = action === "TWITTER_CREATION_OF_A_POST" ? params.text : query;
  return {
    title: `Composio · ${label}${tools.length > 1 ? ` +${tools.length - 1}` : ""}`,
    summary: [
      mcpLabel(params.recipient_email ?? params.to),
      mcpLabel(params.subject ?? params.title ?? params.toolkits ?? preview),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

function attachmentTitle(result?: string) {
  const output = parseToolObject(result);
  const data = record(output?.data ?? output);
  const value = record(data.value ?? data);
  const details = record(value.details ?? value);
  const attached = record(record(details.data ?? details).attached);
  return text(attached.title) || text(attached.path).split("/").at(-1) || "";
}

const GENERIC_CODE_TITLE =
  /^(?:(?:run|execute) (?:code|javascript)|(?:运行|执行)\s*(?:代码|javascript))$/i;

function codeStep(input: ToolInput, locale: Locale) {
  const { args } = input;
  const purpose = firstLine(text(args.title) || text(args.description)).trim();
  if (
    purpose &&
    !GENERIC_CODE_TITLE.test(purpose) &&
    !/→|->|=>|:\/\/|(?:^|[\s/])\.\w|tools\.|^[{\[]/i.test(purpose)
  )
    return { action: "named", title: purpose, subject: "" };

  const operations = codeOperations(text(args.code));
  const visibleFile = (name: string) => {
    const file = operations.get(name) ?? "";
    return file.startsWith(".") ? "" : file;
  };
  const describe = (action: string, key: TranslationKey, subject = "") => ({
    action,
    title: translate(locale, key),
    subject,
  });

  if (operations.has("attach_to_task")) {
    const file = attachmentTitle(input.result) || visibleFile("attach_to_task");
    return describe(
      "attach",
      "terminal.tool.attach",
      file.startsWith(".") ? "" : file,
    );
  }
  if (visibleFile("delete"))
    return describe("delete", "terminal.tool.delete", visibleFile("delete"));
  const names = [...operations.keys()]
    .reverse()
    .filter((name) => Object.hasOwn(TOOLS, name));
  const main = names.find((name) => !FILE_ACTIONS.has(name));
  if (main === "fetch_url")
    return describe(
      "research",
      "terminal.tool.collectSources",
      operations.get(main),
    );
  if (main) return describe(main, TOOLS[main][1], operations.get(main));
  if (operations.has("delete") && !operations.has("write")) {
    if (operations.get("read")?.startsWith("."))
      return describe("cleanup", "terminal.tool.cleanupFiles");
    return describe("delete", "terminal.tool.delete");
  }
  const file = names.find(visibleFile);
  if (file) return describe(file, TOOLS[file][1], visibleFile(file));
  if (names.length) return describe("data", "terminal.tool.processData");
  return describe("code", "terminal.tool.executeCode");
}

export function codeGroupDisplay(group: RunCodeGroup, locale: Locale) {
  const stages: (ReturnType<typeof codeStep> & {
    start: number;
    end: number;
  })[] = [];
  for (const [index, part] of group.parts.entries()) {
    const step = codeStep(part, locale);
    const previous = stages.at(-1);
    if (
      previous &&
      previous.action === step.action &&
      previous.title === step.title &&
      (previous.subject === step.subject ||
        (step.action === "research" && (!previous.subject || !step.subject)))
    ) {
      previous.end = index + 1;
      previous.subject ||= step.subject;
    } else {
      stages.push({ ...step, start: index + 1, end: index + 1 });
    }
  }
  const recent = stages.slice().reverse();
  const main =
    recent.find((stage) => stage.action === "named") ??
    recent.find((stage) => stage.action === "attach") ??
    recent.find(
      (stage) => !["cleanup", "data", "code"].includes(stage.action),
    ) ??
    recent.find((stage) => stage.action === "data") ??
    stages[0];
  const title =
    main.action === "attach" &&
    stages.some(
      (stage) => stage.action === "research" || stage.action === "web_search",
    )
      ? translate(locale, "terminal.tool.collectAndAttach")
      : main.title;
  return {
    title: [title, main.subject].filter(Boolean).join(" · "),
    stages: stages.map(({ start, end, title, subject }) => ({
      range: start === end ? String(start) : `${start}–${end}`,
      title,
      subject,
    })),
  };
}

function shortId(value: unknown): string {
  return text(value).slice(0, 8);
}
function outputText(value: unknown): string {
  if (isTextResult(value)) return value.text;
  if (typeof value === "string") return value;
  return value == null ? "" : JSON.stringify(value, null, 2);
}
export function toolUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function fileTarget(path: string): ToolTarget | undefined {
  return path.startsWith("/") && !path.endsWith("/")
    ? { kind: "file", value: path }
    : undefined;
}

function subject(
  toolName: string,
  args: Record<string, unknown>,
  data: unknown,
): string {
  const result = record(data);
  const task = record(result.task);
  const project = record(result.project);
  const savedTitle =
    text(result.taskTitle) || text(task.title) || text(project.name);
  if (savedTitle) return savedTitle;
  if (toolName === "task_assign") {
    const name = getTaskTitle(text(args.taskId)) || shortId(args.taskId);
    const agent = getAgentName(text(args.agentId)) || shortId(args.agentId);
    return [name, agent].filter(Boolean).join(" → ");
  }
  if (toolName.startsWith("task_") && args.taskId) {
    return (
      text(args.title) ||
      getTaskTitle(text(args.taskId)) ||
      shortId(args.taskId)
    );
  }
  if (toolName === "project_view" || toolName === "set_workspace") {
    return getProjectName(text(args.projectId)) || shortId(args.projectId);
  }
  if (toolName === "sandbox_job") return text(result.command) || shortId(args.jobId);
  return (
    text(args.title) ||
    firstLine(text(args.description) || text(args.brief)) ||
    text(args.query) ||
    text(args.path) ||
    text(args.url) ||
    text(args.command) ||
    text(args.pattern) ||
    text(args.skill) ||
    text(args.name) ||
    text(args.topic) ||
    text(args.resource) ||
    text(args.script)
  );
}

function fileItems(
  toolName: string,
  args: Record<string, unknown>,
  data: Record<string, unknown>,
): ToolItem[] | null {
  const values = data.entries ?? data.files ?? data.matches;
  if (!Array.isArray(values)) return null;
  return values.map((value) => {
    if (typeof value === "string") {
      if (toolName === "grep") {
        const match = /^(.*):(\d+): ?([\s\S]*)$/.exec(value);
        return match
          ? {
              label: `${match[1]}:${match[2]}`,
              detail: match[3],
              target: fileTarget(match[1]),
            }
          : { label: value };
      }
      const name =
        toolName === "list"
          ? value.replace(/ \(\d+(?:\.\d+)? (?:B|KB|MB)\)$/, "")
          : value;
      const base = text(data.path) || text(args.path);
      const path =
        name.startsWith("/") || !base.startsWith("/")
          ? name
          : `${base.replace(/\/$/, "")}/${name}`;
      return { label: value, target: fileTarget(path) };
    }
    const item = record(value);
    const path = text(item.path) || text(item.file);
    const line = item.lineNumber ?? item.line;
    return {
      label: path || text(item.name) || String(value),
      detail:
        text(item.context) ||
        [
          typeof line === "number" ? String(line) : "",
          text(item.text) || text(item.content),
        ]
          .filter(Boolean)
          .join(": "),
      target: fileTarget(path),
    };
  });
}

function commandDetail(
  args: Record<string, unknown>,
  data: unknown,
  decoded: unknown = data,
): Extract<ToolDetail, { kind: "command" }> | null {
  const parsed = parseSandboxExecResult(decoded);
  const value = parsed ?? record(data);
  if (
    !parsed &&
    typeof value.stdout !== "string" &&
    typeof value.stderr !== "string" &&
    typeof value.exitCode !== "number"
  )
    return null;
  return {
    kind: "command",
    command: text(value.command) || text(args.command) || text(args.script),
    cwd: text(record(data).cwd) || text(args.cwd) || undefined,
    stdout: typeof value.stdout === "string" ? stripAnsi(value.stdout) : "",
    stderr: typeof value.stderr === "string" ? stripAnsi(value.stderr) : "",
    exitCode: typeof value.exitCode === "number" ? value.exitCode : null,
    durationMs:
      typeof value.durationMs === "number" ? value.durationMs : undefined,
    truncated: value.truncated === true,
  };
}

function contentDetails(
  toolName: string,
  args: Record<string, unknown>,
  content: ToolContent,
  failed: boolean,
): ToolDetail[] {
  const { data, read, command } = content;
  const source = record(data);
  if (isGtdResult(data)) return [{ kind: "gtd", result: data }];
  const search = toolName === "web_search" ? parseWebSearchResult(data) : null;
  if (search)
    return [
      {
        kind: "items",
        items: search.sources.map((source) => ({
          label: source.title.replace(/<[^>]*>/g, ""),
          detail: [source.age, source.snippet.replace(/<[^>]*>/g, "")]
            .filter(Boolean)
            .join(" · "),
          target: toolUrl(source.url)
            ? { kind: "url", value: source.url }
            : undefined,
        })),
      },
    ];
  if (toolName === "read") {
    if (read?.kind === "text") return [{ ...read, kind: "file" }];
    if (read && read.kind !== "error")
      return [
        {
          kind: "file",
          path: read.path,
          info: [
            read.mediaType || read.kind,
            read.sizeBytes === undefined ? "" : formatByteSize(read.sizeBytes),
          ]
            .filter(Boolean)
            .join(" · "),
        },
      ];
  }
  if (toolName === "write" && typeof args.content === "string" && !failed) {
    return [
      {
        kind: "file",
        path: text(source.path) || text(args.path),
        content: args.content,
        totalLines: typeof source.lines === "number" ? source.lines : undefined,
      },
    ];
  }
  if (
    toolName === "edit" &&
    typeof args.old_string === "string" &&
    typeof args.new_string === "string" &&
    !failed
  ) {
    return [
      {
        kind: "diff",
        path: text(source.path) || text(args.path),
        oldText: args.old_string,
        newText: args.new_string,
      },
    ];
  }
  if (isCommandTool(toolName) && command) {
    const jobId = text(source.jobId);
    const label = COMMAND_JOB_STATUS_LABELS.get(text(source.status));
    return jobId && label ? [{ kind: "text", label, text: jobId }, command] : [command];
  }
  if (["list", "find", "grep"].includes(toolName)) {
    const items = fileItems(toolName, args, source);
    if (items)
      return [{ kind: "items", items, truncated: source.truncated === true }];
  }
  if (toolName === "fetch_url" && data && typeof data === "object") {
    const response = source;
    const url = toolUrl(response.finalUrl) || toolUrl(args.url);
    const details: ToolDetail[] = [];
    if (url)
      details.push({
        kind: "items",
        items: [
          {
            label: url,
            target: { kind: "url", value: url },
            detail: [
              typeof response.status === "number"
                ? `HTTP ${response.status}`
                : "",
              text(response.contentType),
              typeof response.bytes === "number"
                ? formatByteSize(response.bytes)
                : "",
            ]
              .filter(Boolean)
              .join(" · "),
          },
        ],
        truncated: response.truncated === true,
      });
    if (typeof response.path === "string")
      details.push({ kind: "file", path: response.path });
    if (typeof response.body === "string")
      details.push({
        kind: "text",
        text: response.body,
        label: "terminal.tool.output",
      });
    if (response.json !== undefined)
      details.push({
        kind: "text",
        text: outputText(response.json),
        code: true,
        label: "terminal.tool.output",
      });
    if (details.length) return details;
  }
  if (toolName === "attach_to_task") {
    const attached = record(source.attached);
    const path = text(attached.path);
    if (path)
      return [
        {
          kind: "items",
          items: [
            { label: text(attached.title) || path, target: fileTarget(path) },
          ],
        },
      ];
  }
  if (toolName === "expose_preview") {
    const url =
      toolUrl(source.url) ||
      toolUrl(outputText(data).match(/https?:\/\/[^\s)<>]+/)?.[0]);
    if (url)
      return [
        {
          kind: "items",
          items: [{ label: url, target: { kind: "url", value: url } }],
        },
      ];
  }
  const details: ToolDetail[] = [];
  const code =
    text(args.code) || (toolName === "start_server" ? text(args.command) : "");
  if (code)
    details.push({
      kind: "text",
      text: code,
      code: true,
      label: "terminal.tool.input",
    });
  if (toolName === "delegate" && text(args.brief))
    details.push({
      kind: "text",
      text: text(args.brief),
      label: "terminal.tool.input",
    });
  if (toolName === "memory_save" && text(args.content))
    details.push({
      kind: "text",
      text: text(args.content),
      label: "terminal.tool.input",
    });
  const output = outputText(data);
  if (output)
    details.push({
      kind: "text",
      text: stripAnsi(output),
      code: typeof data === "object" && !isTextResult(data),
      label: "terminal.tool.output",
    });
  return details;
}

export function buildToolDisplay(
  input: ToolInput,
  locale: Locale = defaultLocale,
): ToolDisplay {
  const { toolName, args, result, status } = input;
  const planGate = parsePlanGateFeature(result ?? "");
  if (toolName === "browser" && !planGate)
    return buildBrowserDisplay(input, locale);
  const decoded = result?.startsWith("{") ? parseToolObject(result) : null;
  const envelope = parseToolEnvelope(decoded);
  const data = envelope ? envelope.data : result;
  const source = record(data);
  const [kind, titleKey] = TOOLS[toolName] ?? [
    "generic",
    "terminal.tool.generic",
  ];
  const decodedData = envelope ? data : (decoded ?? data);
  const read = toolName === "read" ? parseFileReadResult(decodedData) : null;
  const error =
    envelope?.error?.message ||
    text(source.error) ||
    (status === "error" && result?.startsWith("ERROR:")
      ? result.slice(6).trim()
      : undefined);
  const failed =
    status === "error" ||
    toolOutputFailed(toolName, envelope ?? decoded ?? result);
  const command =
    error || isCommandTool(toolName)
      ? commandDetail(args, data, decodedData)
      : null;
  const detailData = error && !command ? null : data;
  const details = planGate
    ? []
    : contentDetails(
        toolName,
        args,
        { data: detailData, read, command },
        failed,
      );
  const step = kind === "code" ? codeStep(input, locale) : undefined;
  const display: ToolDisplay = {
    kind,
    titleKey,
    title: step?.title ?? translate(locale, titleKey),
    summary:
      step?.subject ??
      (subject(toolName, args, data) || (kind === "generic" ? toolName : "")),
    status: failed ? "error" : status,
    error,
    planGate,
    details,
  };
  const composio = /^tool_[a-zA-Z0-9]+_COMPOSIO_([A-Z0-9_]+)$/.exec(toolName);
  if (composio) {
    if (display.error) display.error = maskMcpSecrets(display.error);
    for (const detail of details)
      if (detail.kind === "text") detail.text = maskMcpSecrets(detail.text);
    return { ...display, ...composioStep(composio[1], args, locale) };
  }
  if (step?.action === "code") {
    const lines = text(args.code).split("\n").length;
    if (lines > 1)
      display.badge = { label: "terminal.tool.lines", value: lines };
  }
  if (["read", "write", "edit"].includes(toolName)) {
    const path =
      read && read.kind !== "error"
        ? read.path
        : text(source.path) || text(args.path);
    if (path) {
      display.summary = path;
      display.target = fileTarget(path);
    }
  }
  if (toolName.startsWith("task_") && toolName !== "task_changes") {
    const taskId =
      text(record(source.task).id) || text(source.taskId) || text(args.taskId);
    if (taskId) display.target = { kind: "task", value: taskId };
  }
  if (toolName === "fetch_url" && toolUrl(args.url))
    display.target = { kind: "url", value: text(args.url) };
  if (toolName === "expose_preview" && details[0]?.kind === "items")
    display.target = details[0].items[0]?.target;
  const commandResult = details.find((detail) => detail.kind === "command");
  if (commandResult?.kind === "command" && commandResult.exitCode !== null) {
    display.badge = {
      label: "terminal.tool.exit",
      value: commandResult.exitCode,
      danger: commandResult.exitCode !== 0,
    };
  } else if (toolName === "web_search" && details[0]?.kind === "items") {
    display.badge = {
      label: "terminal.tool.sources",
      value: details[0].items.length,
    };
  } else if (isGtdResult(data)) {
    if (data.kind === "task_update")
      display.badge = {
        label: "terminal.tool.changedFields",
        value: data.changes.length,
      };
    if (data.kind === "tasks_list")
      display.badge = { label: "terminal.tool.items", value: data.total };
    if (data.kind === "task_changes")
      display.badge = {
        label: "terminal.tool.items",
        value: data.changes.length,
      };
    if (data.kind === "projects_list")
      display.badge = {
        label: "terminal.tool.items",
        value: data.projects.length,
      };
  } else if (
    ["list", "find", "grep"].includes(toolName) &&
    details[0]?.kind === "items"
  ) {
    display.badge = {
      label: "terminal.tool.items",
      value:
        typeof source.count === "number"
          ? source.count
          : details[0].items.length,
    };
  } else if (read?.kind === "text") {
    display.badge = { label: "terminal.tool.lines", value: read.totalLines };
  }
  return display;
}
