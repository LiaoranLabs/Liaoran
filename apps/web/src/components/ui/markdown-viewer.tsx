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

function getCodeText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(getCodeText).join("");
  return "";
}

function createComponents(compact: boolean): Components {
  return {
    h1: ({ className, ...props }) => (
      <h1
        className={cn(
          "mt-6 mb-3 scroll-m-20 border-b border-border pb-2 font-semibold tracking-tight text-foreground first:mt-0",
          compact ? "text-xl" : "text-2xl",
          className
        )}
        {...props}
      />
    ),
    h2: ({ className, ...props }) => (
      <h2
        className={cn(
          "mt-6 mb-3 scroll-m-20 border-b border-border/70 pb-2 font-semibold tracking-tight text-foreground first:mt-0",
          compact ? "text-lg" : "text-xl",
          className
        )}
        {...props}
      />
    ),
    h3: ({ className, ...props }) => (
      <h3
        className={cn(
          "mt-5 mb-2 scroll-m-20 font-semibold tracking-tight text-foreground first:mt-0",
          compact ? "text-base" : "text-lg",
          className
        )}
        {...props}
      />
    ),
    h4: ({ className, ...props }) => (
      <h4
        className={cn(
          "mt-4 mb-2 scroll-m-20 font-semibold text-foreground first:mt-0",
          compact ? "text-sm" : "text-base",
          className
        )}
        {...props}
      />
    ),
    p: ({ className, ...props }) => (
      <p
        className={cn(
          "leading-7 text-foreground [&:not(:first-child)]:mt-3",
          compact && "text-sm leading-6 [&:not(:first-child)]:mt-2",
          className
        )}
        {...props}
      />
    ),
    ul: ({ className, ...props }) => (
      <ul
        className={cn(
          "my-3 ml-6 list-disc space-y-1.5 text-foreground marker:text-muted-foreground",
          compact && "my-2 space-y-1 text-sm",
          className
        )}
        {...props}
      />
    ),
    ol: ({ className, ...props }) => (
      <ol
        className={cn(
          "my-3 ml-6 list-decimal space-y-1.5 text-foreground marker:text-muted-foreground",
          compact && "my-2 space-y-1 text-sm",
          className
        )}
        {...props}
      />
    ),
    li: ({ className, ...props }) => (
      <li className={cn("pl-1", className)} {...props} />
    ),
    blockquote: ({ className, ...props }) => (
      <blockquote
        className={cn(
          "my-4 border-l-4 border-primary/40 bg-muted/40 px-4 py-3 italic text-muted-foreground",
          compact && "my-3 text-sm",
          className
        )}
        {...props}
      />
    ),
    hr: ({ className, ...props }) => (
      <hr className={cn("my-6 border-border", className)} {...props} />
    ),
    a: ({ className, ...props }) => (
      <a
        className={cn(
          "font-medium text-primary underline underline-offset-4 transition-colors hover:text-primary/80",
          className
        )}
        target="_blank"
        rel="noreferrer"
        {...props}
      />
    ),
    table: ({ className, ...props }) => (
      <div className="my-4 w-full overflow-x-auto rounded-lg border border-border">
        <table
          className={cn(
            "w-full min-w-full border-collapse text-left",
            compact && "text-sm",
            className
          )}
          {...props}
        />
      </div>
    ),
    thead: ({ className, ...props }) => (
      <thead className={cn("bg-muted/60", className)} {...props} />
    ),
    th: ({ className, ...props }) => (
      <th
        className={cn(
          "border-b border-border px-3 py-2 font-medium text-foreground",
          compact && "px-2.5 py-2",
          className
        )}
        {...props}
      />
    ),
    td: ({ className, ...props }) => (
      <td
        className={cn(
          "border-t border-border px-3 py-2 align-top text-foreground",
          compact && "px-2.5 py-2",
          className
        )}
        {...props}
      />
    ),
    code: ({ className, children, inline, ...props }: CodeProps) => {
      const match = /language-([\w-]+)/.exec(className ?? "");
      const codeText = getCodeText(children).replace(/\n$/, "");

      if (inline) {
        return (
          <code
            className={cn(
              "rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[0.875em] text-foreground",
              className
            )}
            {...props}
          >
            {children}
          </code>
        );
      }

      return (
        <div className="my-4 overflow-hidden rounded-lg border border-border bg-[#09090f]">
          {match?.[1] ? (
            <div className="border-b border-white/10 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400">
              {match[1]}
            </div>
          ) : null}
          <pre className="overflow-x-auto p-4 text-sm leading-6 text-zinc-100">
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
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={createComponents(compact)}
      className={cn(
        "max-w-none text-sm text-foreground [&_strong]:font-semibold [&_em]:italic [&_img]:rounded-md [&_img]:border [&_img]:border-border [&_img]:shadow-sm",
        compact && "text-sm",
        className
      )}
    >
      {content}
    </Markdown>
  );
}
