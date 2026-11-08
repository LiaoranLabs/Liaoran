import {
  Workspace,
  unsafeToRepeat,
  type WorkspaceModuleFactory,
  type WorkspaceModuleBackendHost,
  type LazyWorkspaceClient,
} from "@cloudflare/computer";
import {
  WorkerJavaScriptBackend,
  type WorkerJavaScriptBackendOptions,
} from "@cloudflare/computer/backends/worker-javascript";
import { createToolBindings } from "@cloudflare/computer/modules/tools";
import { forAISDKTools } from "@cloudflare/computer/tools/ai-sdk";
import type { Tool, ToolSet } from "ai";
import { parseToolEnvelope } from "@liaoran/shared/agent/tool-results";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { CLOUD_TOOL_INFO } from "../lib/ai-tools";

const REPLAY_SAFE_TOOLS = new Set([
  "read",
  "list",
  "find",
  "grep",
  "task_create",
  "task_comment",
  ...Object.entries(CLOUD_TOOL_INFO)
    .filter(([, tool]) => tool.isReadOnly)
    .map(([name]) => name),
]);

function replaySafeModule(
  bindings: WorkspaceModuleFactory,
): WorkspaceModuleFactory {
  const module: WorkspaceModuleFactory = (host) => {
    const functions = bindings(host);
    for (const [name, fn] of Object.entries(functions)) {
      if (!REPLAY_SAFE_TOOLS.has(name)) unsafeToRepeat(fn);
    }
    return functions;
  };
  return Object.defineProperty(module, "description", {
    get: () => bindings.description,
  });
}

const FILE_PERMISSIONS: Record<
  Exclude<keyof Workspace["fs"], "db" | "now">,
  readonly string[]
> = {
  readFile: ["read", "grep", "edit", "bash"],
  stat: ["read", "list", "find", "grep", "write", "edit", "delete", "bash"],
  lstat: ["read", "list", "find", "grep", "write", "edit", "delete", "bash"],
  readlink: ["read", "list", "find", "bash"],
  readdir: ["list", "find", "bash"],
  find: ["find", "bash"],
  ls: ["list", "find", "bash"],
  grep: ["grep", "bash"],
  writeFile: ["write", "edit", "bash"],
  mkdir: ["write", "edit", "bash"],
  rm: ["delete", "bash"],
  rename: ["bash"],
  chmod: ["bash"],
  symlink: ["bash"],
};

export function executionFilesystem(
  local: Workspace["fs"],
  shared: LazyWorkspaceClient["fs"],
  getTools: () => ToolSet,
): Workspace["fs"] {
  return new Proxy(local, {
    get(target, property) {
      if (property === "db" || property === "now")
        return Reflect.get(target, property, target);
      if (
        typeof property !== "string" ||
        !Object.hasOwn(FILE_PERMISSIONS, property)
      )
        return undefined;
      const method = property as keyof typeof FILE_PERMISSIONS;
      return (...args: unknown[]) => {
        const tools = getTools();
        const allowed = (name: string) =>
          typeof tools[name]?.execute === "function" &&
          !tools[name]?.needsApproval;
        const rootMetadata =
          (method === "stat" || method === "lstat") &&
          (args[0] === "/" || args[0] === WORKSPACE_ROOT);
        if (
          !rootMetadata &&
          !FILE_PERMISSIONS[method].some(allowed) &&
          !(method === "rename" && allowed("write") && allowed("delete"))
        ) {
          throw new Error(`Workspace operation is not allowed: ${method}`);
        }
        const call = shared[method] as (...input: unknown[]) => unknown;
        return call(...args);
      };
    },
  });
}

class SharedJavaScriptBackend extends WorkerJavaScriptBackend {
  private readonly files: LazyWorkspaceClient["fs"];
  private readonly getTools: () => ToolSet;

  constructor(
    options: WorkerJavaScriptBackendOptions,
    files: LazyWorkspaceClient["fs"],
    getTools: () => ToolSet,
  ) {
    super(options);
    this.files = files;
    this.getTools = getTools;
  }

  override connect(host: WorkspaceModuleBackendHost) {
    return super.connect({
      ...host,
      fs: executionFilesystem(host.fs, this.files, this.getTools),
    });
  }
}

export function createComputerWorkspace(
  storage: DurableObjectStorage,
  loader: WorkerLoader,
  getTools: () => ToolSet,
  shared: LazyWorkspaceClient,
) {
  const codeModule = replaySafeModule(
    createToolBindings(
      () =>
        forAISDKTools(getTools)().map((binding) => ({
          ...binding,
          async call(input, context) {
            const current = getTools()[binding.name];
            if (!current?.execute)
              throw new Error(`Tool is no longer available: ${binding.name}`);
            const execute: Tool["execute"] = (args, options) =>
              current.execute!(args, {
                ...options,
                toolCallId: context.callId,
              });
            const tool = { ...current, execute };
            const forwarded = forAISDKTools({
              [binding.name]: tool,
            })()[0];
            if (!forwarded)
              throw new Error(`Tool cannot run from code: ${binding.name}`);
            const result = await forwarded.call(input, context);
            const envelope = parseToolEnvelope(result.details);
            return envelope?.ok === false
              ? {
                  ...result,
                  isError: true,
                  text: envelope.error?.message ?? result.text,
                }
              : result;
          },
        })),
      {
        exclude: ["exec", "execute_code"],
      },
    ),
  );
  const backend = new SharedJavaScriptBackend(
    {
      id: "javascript",
      root: WORKSPACE_ROOT,
      access: "read-write",
      loader: {
        load(code) {
          const worker = loader.load(code);
          return {
            getEntrypoint: (name, options): unknown =>
              worker.getEntrypoint(name, options),
          };
        },
      },
      onInterrupt: "replay",
      globalOutbound: null,
      modules: {
        "ws:tools": codeModule,
      },
    },
    shared.fs,
    getTools,
  );
  return new Workspace({ storage, backends: [backend], output: false });
}
