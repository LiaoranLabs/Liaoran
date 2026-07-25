/**
 * Bespoke result cards for the enveloped workspace tools that would
 * otherwise fall to the generic JSON dump: list / find (path lists) and
 * bash (terminal output). Each unwraps the { ok, data, error } envelope
 * and renders `data`. Registered in ./index.
 */
import { formatByteSize } from "@liaoran/shared";
import {
  parseToolEnvelope,
  stripAnsi,
  type ToolError,
} from "@liaoran/shared/agent/tool-results";
import { getResultText, type ToolRenderer } from "./types";

type Data = Record<string, unknown>;

function unwrap(result?: { result?: unknown }): {
  data?: Data;
  error?: ToolError;
} {
  const raw = getResultText(result);
  const env = raw ? parseToolEnvelope(raw) : null;
  return {
    data:
      env?.data && typeof env.data === "object"
        ? (env.data as Data)
        : undefined,
    error: env?.error ?? undefined,
  };
}

function ErrorLine({ error }: { error: ToolError }) {
  return (
    <p className="whitespace-pre-wrap text-sm leading-6 text-tool-foreground">
      {error.message}
    </p>
  );
}

function FileListView({ header, items }: { header: string; items: string[] }) {
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-xs text-tool-muted">
        {header}
      </div>
      <div className="max-h-72 overflow-y-auto py-1">
        {items.length === 0 ? (
          <div className="px-3 py-1.5 text-xs text-tool-muted">(empty)</div>
        ) : (
          items.map((entry, i) => {
            const isDir = entry.endsWith("/");
            return (
              <div
                key={i}
                className="flex items-baseline gap-2 px-3 py-0.5 font-mono text-xs leading-5"
              >
                <span className="shrink-0 text-tool-muted">
                  {isDir ? "▸" : "·"}
                </span>
                <span className="break-all text-tool-foreground">{entry}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export const listView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    if (!data) return null;
    const entries = Array.isArray(data.entries) ? (data.entries as string[]) : [];
    const count = typeof data.count === "number" ? data.count : entries.length;
    const path = typeof data.path === "string" ? data.path : "";
    return (
      <FileListView
        header={`${count} item${count === 1 ? "" : "s"}${path ? ` · ${path}` : ""}`}
        items={entries}
      />
    );
  },
  foldByDefault: true,
};

export const findView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    if (!data) return null;
    const files = Array.isArray(data.files) ? (data.files as string[]) : [];
    const count = typeof data.count === "number" ? data.count : files.length;
    const pattern = typeof data.pattern === "string" ? data.pattern : "";
    return (
      <FileListView
        header={`${count} match${count === 1 ? "" : "es"}${pattern ? ` · ${pattern}` : ""}`}
        items={files}
      />
    );
  },
  foldByDefault: true,
};

function BashResultView({ data }: { data: Data }) {
  const stdout = typeof data.stdout === "string" ? stripAnsi(data.stdout) : "";
  const stderr = typeof data.stderr === "string" ? stripAnsi(data.stderr) : "";
  const exitCode = typeof data.exitCode === "number" ? data.exitCode : null;
  const changed = data.changedFiles as
    | { created?: string[]; updated?: string[]; deleted?: string[] }
    | undefined;
  const changeSummary = changed
    ? [
        changed.created?.length ? `${changed.created.length} created` : null,
        changed.updated?.length ? `${changed.updated.length} updated` : null,
        changed.deleted?.length ? `${changed.deleted.length} deleted` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const failed = exitCode !== null && exitCode !== 0;
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="flex flex-wrap items-center gap-x-2 border-b border-tool-border px-3 py-1.5 text-xs text-tool-muted">
        <span
          className={`font-mono ${failed ? "text-priority-urgent" : "text-tool-muted"}`}
        >
          exit {exitCode ?? "?"}
        </span>
        {changeSummary && <span>· {changeSummary}</span>}
      </div>
      {stdout && (
        <pre className="overflow-x-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-5 text-tool-foreground">
          {stdout}
        </pre>
      )}
      {stderr && (
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-tool-border px-3 py-2 font-mono text-xs leading-5 text-priority-urgent">
          {stderr}
        </pre>
      )}
      {!stdout && !stderr && (
        <div className="px-3 py-2 text-xs text-tool-muted">(no output)</div>
      )}
    </div>
  );
}

export const bashView: ToolRenderer = {
  preserveFormatting: true,
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    if (!data) return null;
    return <BashResultView data={data} />;
  },
};

function GrepView({ data }: { data: Data }) {
  const query = typeof data.query === "string" ? data.query : "";
  const total = typeof data.totalMatches === "number" ? data.totalMatches : 0;
  const filesWith =
    typeof data.filesWithMatches === "number" ? data.filesWithMatches : 0;
  const matches = Array.isArray(data.matches) ? data.matches : [];
  const note = typeof data.note === "string" ? data.note : "";
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-xs text-tool-muted">
        {total} match{total === 1 ? "" : "es"} in {filesWith} file
        {filesWith === 1 ? "" : "s"}
        {query ? ` · “${query}”` : ""}
      </div>
      <div className="max-h-72 overflow-y-auto py-1">
        {matches.length === 0 ? (
          <div className="px-3 py-1.5 text-xs text-tool-muted">(no matches)</div>
        ) : (
          matches.map((m, i) => {
            if (typeof m === "string") {
              return (
                <div
                  key={i}
                  className="break-all px-3 py-0.5 font-mono text-xs leading-5 text-tool-foreground"
                >
                  {m}
                </div>
              );
            }
            const mm = m as { file?: string; line?: number; context?: string };
            return (
              <div key={i} className="px-3 py-1">
                <div className="break-all font-mono text-[11px] text-tool-muted">
                  {mm.file}:{mm.line}
                </div>
                {mm.context && (
                  <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-tool-foreground">
                    {mm.context}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>
      {note && (
        <div className="border-t border-tool-border px-3 py-1.5 text-xs text-tool-muted">
          {note}
        </div>
      )}
    </div>
  );
}

export const grepView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    if (!data) return null;
    return <GrepView data={data} />;
  },
  foldByDefault: true,
};

export const deleteView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    const deleted = typeof data?.deleted === "string" ? data.deleted : "";
    if (!deleted) return null;
    return (
      <div className="rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-xs leading-5">
        <span className="text-tool-muted">Deleted </span>
        <span className="break-all font-mono text-tool-foreground">
          {deleted}
        </span>
      </div>
    );
  },
  foldByDefault: true,
};

function FetchView({ data }: { data: Data }) {
  const status = typeof data.status === "number" ? data.status : null;
  const finalUrl = typeof data.finalUrl === "string" ? data.finalUrl : "";
  const contentType =
    typeof data.contentType === "string" ? data.contentType : "";
  const bytes = typeof data.bytes === "number" ? data.bytes : null;
  const response = typeof data.response === "string" ? data.response : "";
  const body = typeof data.body === "string" ? data.body : "";
  const path = typeof data.path === "string" ? data.path : "";
  const meta = [
    status !== null ? `HTTP ${status}` : null,
    contentType || null,
    bytes !== null ? formatByteSize(bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-xs text-tool-muted">
        {meta}
        {finalUrl && (
          <div className="mt-0.5 break-all font-mono text-[11px]">
            {finalUrl}
          </div>
        )}
      </div>
      {response === "workspace" ? (
        <div className="px-3 py-2 text-xs text-tool-foreground">
          Saved to <span className="break-all font-mono">{path}</span>
        </div>
      ) : response === "json" ? (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-5 text-tool-foreground">
          {JSON.stringify(data.json, null, 2)}
        </pre>
      ) : body ? (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-xs leading-5 text-tool-foreground">
          {body}
        </pre>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">(empty body)</div>
      )}
      {data.truncated ? (
        <div className="border-t border-tool-border px-3 py-1.5 text-xs text-tool-muted">
          truncated
        </div>
      ) : null}
    </div>
  );
}

export const fetchView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    if (!data) return null;
    return <FetchView data={data} />;
  },
  foldByDefault: true,
};

export const attachView: ToolRenderer = {
  renderResult: (_call, result) => {
    const { data, error } = unwrap(result);
    if (error) return <ErrorLine error={error} />;
    const attached = data?.attached as
      | { path?: string; title?: string }
      | undefined;
    if (!attached) return null;
    const action = typeof data?.action === "string" ? data.action : "attached";
    const title = attached.title || attached.path || "(untitled)";
    return (
      <div className="rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-xs leading-5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 break-words font-medium text-tool-foreground">
            {title}
          </span>
          <span className="shrink-0 text-[10px] uppercase tracking-wide text-tool-muted">
            {action}
          </span>
        </div>
        {attached.path && attached.title && (
          <div className="mt-0.5 break-all font-mono text-tool-muted">
            {attached.path}
          </div>
        )}
      </div>
    );
  },
  foldByDefault: true,
};
