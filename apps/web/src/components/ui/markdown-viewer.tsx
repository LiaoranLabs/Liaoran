import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { Link } from "react-router";
import remarkGfm from "remark-gfm";
import type { MarkdownHrefResolver } from "@/lib/markdown-links";
import { cn } from "@/lib/utils";

function isInternalHref(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/");
}

type MarkdownViewerProps = {
  content: string;
  className?: string;
  compact?: boolean;
  resolveHref?: MarkdownHrefResolver;
  /** Makes GFM task-list checkboxes clickable; called with the task
   * item's 1-based SOURCE line (from the renderer's own position data,
   * so it can't drift from what's on screen). Pair with
   * `toggleMarkdownTaskCheckboxAtLine` to write the flip back.
   * Omitted → checkboxes stay disabled (GFM default). */
  onToggleCheckbox?: (sourceLine: number) => void;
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
      "max-w-none text-sm leading-normal text-foreground [overflow-wrap:anywhere] [&_em]:italic [&_img]:rounded-md [&_img]:border [&_img]:border-border [&_strong]:font-medium",
      compact && "leading-normal"
    ),
    paragraph: cn(
      "text-sm leading-normal [&:not(:first-child)]:mt-1.5",
      compact && "[&:not(:first-child)]:mt-1"
    ),
    list: cn(
      "my-1.5 ml-5 space-y-0.5 text-sm leading-normal marker:text-foreground/50",
      compact && "my-1 ml-4 space-y-0"
    ),
    listItem: "pl-0.5",
    blockquote: cn(
      "my-1.5 border-l-2 border-border pl-3 text-sm leading-normal text-foreground/70",
      compact && "my-1"
    ),
    rule: "my-3 border-border",
    link: "text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary/60",
    tableWrapper: "my-2 w-full overflow-x-auto rounded-md border border-border",
    table: "w-full min-w-full border-collapse text-left text-sm",
    thead: "bg-muted/30",
    th: cn(
      "border-b border-border px-3 py-1.5 text-xs font-medium text-foreground/70",
      compact && "px-2 py-1"
    ),
    td: cn(
      "border-t border-border/70 px-3 py-1.5 align-top text-sm",
      compact && "px-2 py-1"
    ),
    inlineCode:
      "rounded bg-muted/50 px-1 py-px font-mono text-xs text-foreground",
    codeBlock: "my-2 overflow-hidden rounded-md border border-border bg-background",
    codeBlockLabel:
      "border-b border-border bg-card px-3 py-1 font-mono text-xs text-muted-foreground",
    codeBlockPre: "overflow-x-auto p-3 text-sm leading-normal text-foreground",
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

function createComponents(
  compact: boolean,
  resolveHref?: MarkdownHrefResolver,
  onCheckboxClick?: (event: React.MouseEvent<HTMLInputElement>) => void,
): Components {
  const theme = getMarkdownTheme(compact);

  return {
    input: ({ className, ...props }) => {
      if (props.type !== "checkbox" || !onCheckboxClick) {
        return <input className={className} {...props} />;
      }
      return (
        <input
          {...props}
          disabled={false}
          // readOnly: the click is preventDefault-ed and routed to the
          // source toggle; the re-render carries the new state.
          readOnly
          onClick={onCheckboxClick}
          className={cn("cursor-pointer accent-primary", className)}
        />
      );
    },
    h1: createHeading(
      "h1",
      cn(
        "mt-3 mb-1 font-semibold text-foreground first:mt-0",
        compact ? "text-sm" : "text-base"
      )
    ),
    h2: createHeading(
      "h2",
      cn(
        "mt-3 mb-1 font-semibold text-foreground first:mt-0",
        compact ? "text-sm" : "text-sm"
      )
    ),
    h3: createHeading(
      "h3",
      cn(
        "mt-2.5 mb-0.5 font-medium text-foreground first:mt-0",
        compact ? "text-sm" : "text-sm"
      )
    ),
    h4: createHeading(
      "h4",
      cn(
        "mt-2 mb-0.5 font-medium text-foreground first:mt-0",
        compact ? "text-sm" : "text-sm"
      )
    ),
    p: ({ className, ...props }) => <p className={cn(theme.paragraph, className)} {...props} />,
    ul: ({ className, ...props }) => (
      <ul className={cn(theme.list, "list-disc", className)} {...props} />
    ),
    ol: ({ className, ...props }) => (
      <ol className={cn(theme.list, "list-decimal", className)} {...props} />
    ),
    // Task-list items carry their source line so a checkbox click can
    // target the exact line — the renderer's own position data is the
    // single parsing authority (no re-scan of the markdown).
    li: ({ className, node, ...props }) => (
      <li
        data-md-line={
          typeof className === "string" &&
          className.includes("task-list-item")
            ? node?.position?.start.line
            : undefined
        }
        className={cn(theme.listItem, className)}
        {...props}
      />
    ),
    blockquote: ({ className, ...props }) => (
      <blockquote className={cn(theme.blockquote, className)} {...props} />
    ),
    hr: ({ className, ...props }) => <hr className={cn(theme.rule, className)} {...props} />,
    a: ({ className, onClick, href, children, ...props }) => {
      const resolvedHref = href ? (resolveHref?.(href) ?? href) : href;
      const linkClass = cn(theme.link, className);
      // The renderer is often nested inside a clickable card or
      // edit-on-click panel — let the browser navigate without also
      // triggering the parent.
      const stop = (e: React.MouseEvent<HTMLAnchorElement>) => {
        e.stopPropagation();
        onClick?.(e);
      };
      if (isInternalHref(resolvedHref)) {
        return (
          <Link
            to={resolvedHref}
            className={linkClass}
            onClick={stop}
            {...props}
          >
            {children}
          </Link>
        );
      }
      return (
        <a
          href={resolvedHref}
          className={linkClass}
          target="_blank"
          rel="noreferrer"
          onClick={stop}
          {...props}
        >
          {children}
        </a>
      );
    },
    table: ({ className, ...props }) => (
      <div className={theme.tableWrapper}>
        <table className={cn(theme.table, className)} {...props} />
      </div>
    ),
    thead: ({ className, ...props }) => <thead className={cn(theme.thead, className)} {...props} />,
    th: ({ className, ...props }) => <th className={cn(theme.th, className)} {...props} />,
    td: ({ className, ...props }) => <td className={cn(theme.td, className)} {...props} />,
    code: ({ className, children, ...props }: CodeProps) => {
      const match = /language-([\w-]+)/.exec(className ?? "");
      const codeText = getCodeText(children).replace(/\n$/, "");
      const isBlock = match || codeText.includes("\n");

      if (!isBlock) {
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

export function MarkdownViewer({
  content,
  className,
  compact = false,
  resolveHref,
  onToggleCheckbox,
}: MarkdownViewerProps) {
  const theme = getMarkdownTheme(compact);
  const handleCheckboxClick = onToggleCheckbox
    ? (event: React.MouseEvent<HTMLInputElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const line = Number(
          event.currentTarget
            .closest("li[data-md-line]")
            ?.getAttribute("data-md-line"),
        );
        if (Number.isInteger(line) && line > 0) onToggleCheckbox(line);
      }
    : undefined;

  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={createComponents(compact, resolveHref, handleCheckboxClick)}
      className={cn(theme.root, className)}
    >
      {content}
    </Markdown>
  );
}
