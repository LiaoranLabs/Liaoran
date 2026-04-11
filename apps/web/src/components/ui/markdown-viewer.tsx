import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

type MarkdownViewerProps = {
  content: string;
  className?: string;
  compact?: boolean;
};

type CodeProps = ComponentPropsWithoutRef<"code"> & {
  inline?: boolean;
};

type MarkdownTheme = {
  root: string;
  paragraph: string;
  list: string;
  listItem: string;
  blockquote: string;
  rule: string;
  link: string;
  tableWrapper: string;
  table: string;
  thead: string;
  th: string;
  td: string;
  inlineCode: string;
  codeBlock: string;
  codeBlockLabel: string;
  codeBlockPre: string;
};

function getCodeText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(getCodeText).join("");
  return "";
}

function getMarkdownTheme(compact: boolean): MarkdownTheme {
  return {
    root: cn(
      "max-w-none text-sm text-foreground [overflow-wrap:anywhere] [&_em]:italic [&_img]:rounded-xl [&_img]:border [&_img]:border-border/70 [&_img]:shadow-sm [&_strong]:font-semibold",
      compact && "text-sm"
    ),
    paragraph: cn(
      "text-[0.95rem] leading-5 text-foreground/95 [&:not(:first-child)]:mt-2",
      compact && "text-sm leading-5 [&:not(:first-child)]:mt-1.5"
    ),
    list: cn(
      "my-2 ml-5 space-y-1 text-[0.95rem] leading-5 text-foreground/95 marker:text-muted-foreground",
      compact && "my-1.5 ml-4 space-y-0.5 text-sm"
    ),
    listItem: "pl-0.5",
    blockquote: cn(
      "my-3 rounded-r-lg border-l-[3px] border-primary/45 bg-muted/30 px-3 py-2 text-[0.95rem] leading-5 text-muted-foreground",
      compact && "my-2 text-sm leading-5"
    ),
    rule: "my-4 border-border/80",
    link: "font-medium text-primary underline decoration-primary/35 underline-offset-4 transition-colors hover:text-primary/80 hover:decoration-primary/60",
    tableWrapper: "my-3 w-full overflow-x-auto rounded-xl border border-border/80 bg-background/70 shadow-sm",
    table: cn("w-full min-w-full border-collapse text-left", compact && "text-sm"),
    thead: "bg-muted/50",
    th: cn(
      "border-b border-border/80 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground",
      compact && "px-2.5 py-1.5"
    ),
    td: cn(
      "border-t border-border/70 px-3 py-1.5 align-top text-[0.95rem] leading-5 text-foreground/95",
      compact && "px-2.5 py-1.5 text-sm"
    ),
    inlineCode:
      "rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground",
    codeBlock: "my-3 overflow-hidden rounded-xl border border-border/80 bg-[#09090f] shadow-sm",
    codeBlockLabel:
      "border-b border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400",
    codeBlockPre: "overflow-x-auto p-3 text-sm leading-5 text-zinc-100",
  };
}

function createHeading(
  tag: "h1" | "h2" | "h3" | "h4",
  className: string
): NonNullable<Components["h1"]> {
  const Heading = tag;

  return ({ className: incomingClassName, ...props }) => (
    <Heading className={cn(className, incomingClassName)} {...props} />
  );
}

function createComponents(compact: boolean): Components {
  const theme = getMarkdownTheme(compact);

  return {
    h1: createHeading(
      "h1",
      cn(
        "mt-5 mb-2 scroll-m-20 border-b border-border pb-1.5 font-semibold tracking-tight text-foreground first:mt-0",
        compact ? "text-lg" : "text-[1.5rem]"
      )
    ),
    h2: createHeading(
      "h2",
      cn(
        "mt-5 mb-2 scroll-m-20 border-b border-border/70 pb-1.5 font-semibold tracking-tight text-foreground first:mt-0",
        compact ? "text-base" : "text-[1.25rem]"
      )
    ),
    h3: createHeading(
      "h3",
      cn(
        "mt-4 mb-1.5 scroll-m-20 font-semibold tracking-tight text-foreground first:mt-0",
        compact ? "text-sm" : "text-base"
      )
    ),
    h4: createHeading(
      "h4",
      cn(
        "mt-3 mb-1.5 scroll-m-20 font-semibold text-foreground first:mt-0",
        compact ? "text-sm" : "text-[0.95rem]"
      )
    ),
    p: ({ className, ...props }) => <p className={cn(theme.paragraph, className)} {...props} />,
    ul: ({ className, ...props }) => (
      <ul className={cn(theme.list, "list-disc", className)} {...props} />
    ),
    ol: ({ className, ...props }) => (
      <ol className={cn(theme.list, "list-decimal", className)} {...props} />
    ),
    li: ({ className, ...props }) => (
      <li className={cn(theme.listItem, className)} {...props} />
    ),
    blockquote: ({ className, ...props }) => (
      <blockquote className={cn(theme.blockquote, className)} {...props} />
    ),
    hr: ({ className, ...props }) => <hr className={cn(theme.rule, className)} {...props} />,
    a: ({ className, ...props }) => <a className={cn(theme.link, className)} target="_blank" rel="noreferrer" {...props} />,
    table: ({ className, ...props }) => (
      <div className={theme.tableWrapper}>
        <table className={cn(theme.table, className)} {...props} />
      </div>
    ),
    thead: ({ className, ...props }) => <thead className={cn(theme.thead, className)} {...props} />,
    th: ({ className, ...props }) => <th className={cn(theme.th, className)} {...props} />,
    td: ({ className, ...props }) => <td className={cn(theme.td, className)} {...props} />,
    code: ({ className, children, inline, ...props }: CodeProps) => {
      const match = /language-([\w-]+)/.exec(className ?? "");
      const codeText = getCodeText(children).replace(/\n$/, "");

      if (inline) {
        return (
          <code className={cn(theme.inlineCode, className)} {...props}>
            {children}
          </code>
        );
      }

      return (
        <div className={theme.codeBlock}>
          {match?.[1] ? <div className={theme.codeBlockLabel}>{match[1]}</div> : null}
          <pre className={theme.codeBlockPre}>
            <code className={cn("font-mono", className)} {...props}>
              {codeText || children}
            </code>
          </pre>
        </div>
      );
    },
    pre: ({ children }) => <>{children}</>,
  };
}

export function MarkdownViewer({ content, className, compact = false }: MarkdownViewerProps) {
  const theme = getMarkdownTheme(compact);

  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={createComponents(compact)}
      className={cn(theme.root, className)}
    >
      {content}
    </Markdown>
  );
}
