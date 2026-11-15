import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { MarkdownLink } from "./markdown-link";

type InlineMarkdownProps = {
  content: string;
  className?: string;
};

const ALLOWED = ["a", "code", "strong", "em", "del", "span"];

function preserveInlineBlockMarkers(content: string): string {
  return content.replace(
    /(^|\n)([ \t]{0,3})(\d{1,9})([.)])(?=\s|$)/g,
    "$1$2$3\\$4",
  );
}

const components: Components = {
  p: ({ className, ...props }) => <span className={className} {...props} />,
  a: ({ className, ...props }) => (
    <MarkdownLink
      {...props}
      className={cn(
        "text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary/60",
        className,
      )}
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
      {preserveInlineBlockMarkers(content)}
    </Markdown>
  );
}
