import type { ToolRenderer } from "./types";
import { isExecuteCodeFailureResult, parseExecuteCodeResult } from "./execute-code.helpers";

function CodeBlock({ code, language }: { code: string; language: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background text-xs shadow-sm">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5">
        <span className="font-mono text-[11px] text-muted-foreground">{language}</span>
        <span className="text-[10px] text-muted-foreground">{code.split("\n").length} lines</span>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-5 text-foreground">
        {code}
      </pre>
    </div>
  );
}

function FailurePanel({ resultText }: { resultText: string }) {
  const parsed = parseExecuteCodeResult(resultText);

  if (!parsed || !isExecuteCodeFailureResult(resultText)) {
    return null;
  }

  const statusLabel = parsed.status === "timeout" ? "Timed out" : "Failed";

  return (
    <div className="overflow-hidden rounded-lg border border-red-500/30 bg-red-500/5 text-xs shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-red-500/20 px-3 py-2">
        <span className="inline-flex items-center rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300">
          {statusLabel}
        </span>
        {parsed.exitCode !== null && (
          <span className="font-mono text-[11px] text-red-200">Exit code: {parsed.exitCode}</span>
        )}
        {parsed.duration && (
          <span className="font-mono text-[11px] text-red-200/80">Duration: {parsed.duration}</span>
        )}
      </div>
      {(parsed.note || parsed.stderr) && (
        <div className="space-y-3 px-3 py-3">
          {parsed.note && (
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-5 text-red-100/90">
              {parsed.note}
            </pre>
          )}
          {parsed.stderr && (
            <div className="space-y-1">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-red-300/80">stderr</div>
              <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-5 text-red-100/90">
                {parsed.stderr}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const lang = typeof a.language === "string" ? a.language : "python";
    return `run ${lang}`;
  },
  renderResult: (call, result) => {
    const code = call.args?.code;
    const language = typeof call.args?.language === "string" ? call.args.language : "python";
    if (typeof code !== "string") {
      return null;
    }

    const resultText = typeof result?.result === "string" ? result.result : null;

    return (
      <div className="space-y-3">
        <CodeBlock code={code} language={language} />
        {resultText && <FailurePanel resultText={resultText} />}
      </div>
    );
  },
  preserveFormatting: true,
};
