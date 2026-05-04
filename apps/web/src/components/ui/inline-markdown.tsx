import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

type InlineMarkdownProps = {
  content: string;
  className?: string;
};

// Single-line surfaces (task titles in lists, dialog headers) want
// markdown links and inline emphasis but no block elements. We allowlist
// inline tags, unwrap anything blocky into a span, and stop link clicks
// from bubbling so the surrounding row/button doesn't also fire.
const ALLOWED = ["a", "code", "strong", "em", "del", "span"];

const components: Components = {
  p: ({ className, ...props }) => <span className={className} {...props} />,
  a: ({ className, onClick, ...props }) => (
    <a
      className={cn(
        "text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary/60",
        className,
      )}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      {...props}
    />
  ),
  code: ({ className, ...props }) => (
    <code
      className={cn(
        "rounded bg-muted/50 px-1 py-px font-mono text-xs text-foreground",
        className,
      )}
      {...props}
    />
  ),
};

export function InlineMarkdown({ content, className }: InlineMarkdownProps) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      allowedElements={ALLOWED}
      unwrapDisallowed
      components={components}
      className={className}
    >
      {content}
    </Markdown>
  );
}
