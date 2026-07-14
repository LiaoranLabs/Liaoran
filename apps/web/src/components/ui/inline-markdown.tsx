import Markdown, { type Components } from "react-markdown";
import { Link } from "react-router";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

function isInternal(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/");
}

type InlineMarkdownProps = {
  content: string;
  className?: string;
};

// Single-line surfaces (task titles in lists, dialog headers) want
// markdown links and inline emphasis but no block elements. We allowlist
// inline tags, unwrap anything blocky into a span, and stop link clicks
// from bubbling so the surrounding row/button doesn't also fire.
const ALLOWED = ["a", "code", "strong", "em", "del", "span"];

function preserveInlineBlockMarkers(content: string): string {
  return content.replace(
    /(^|\n)([ \t]{0,3})(\d{1,9})([.)])(?=\s|$)/g,
    "$1$2$3\\$4",
  );
}

const components: Components = {
  p: ({ className, ...props }) => <span className={className} {...props} />,
  a: ({ className, onClick, href, ...props }) => {
    const linkClass = cn(
      "text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary/60",
      className,
    );
    const stop = (e: React.MouseEvent<HTMLAnchorElement>) => {
      e.stopPropagation();
      onClick?.(e);
    };
    if (isInternal(href)) {
      return <Link to={href} className={linkClass} onClick={stop} {...props} />;
    }
    return (
      <a
        href={href}
        className={linkClass}
        target="_blank"
        rel="noreferrer"
        onClick={stop}
        {...props}
      />
    );
  },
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
      {preserveInlineBlockMarkers(content)}
    </Markdown>
  );
}
