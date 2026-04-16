import type { ToolRenderer } from "./types";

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

export const renderer: ToolRenderer = {
  formatCommand: (a) => {
    const lang = typeof a.language === "string" ? a.language : "python";
    return `run ${lang}`;
  },
  renderResult: (call) => {
    const code = call.args?.code;
    const language = typeof call.args?.language === "string" ? call.args.language : "python";
    if (typeof code === "string") {
      return <CodeBlock code={code} language={language} />;
    }
    return null;
  },
  preserveFormatting: true,
};
