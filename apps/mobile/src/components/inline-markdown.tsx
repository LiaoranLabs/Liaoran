import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import { Linking, Text } from "react-native";
import remarkGfm from "remark-gfm";

// Single-line surfaces (task titles in lists) want markdown links and inline
// emphasis but no block elements — the native sibling of web's
// ui/inline-markdown. Block elements are unwrapped into plain text, so the
// output is raw strings plus the allowlisted inline tags below; the outer
// <Text> makes those raw strings legal in React Native and provides the
// surface's typography.
const ALLOWED = ["a", "code", "strong", "em", "del", "span"];

// Unlike the DOM, React Native renders newlines literally, and an unwrapped
// block boundary would put an empty first line into a numberOfLines={1}
// title. Titles are single-line surfaces, so collapse all whitespace before
// parsing; escaping a leading "1." list marker then keeps it literal text
// instead of letting remark swallow it as an ordered list.
function inlineSource(content: string): string {
  return content
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^([ \t]{0,3})(\d{1,9})([.)])(?=\s|$)/, "$1$2\\$3");
}

const components: Components = {
  span: ({ children }) => <Text>{children}</Text>,
  strong: ({ children }) => (
    <Text className="font-semibold">{children}</Text>
  ),
  em: ({ children }) => <Text className="italic">{children}</Text>,
  del: ({ children }) => (
    <Text className="line-through opacity-70">{children}</Text>
  ),
  code: ({ children }) => (
    <Text
      className="rounded bg-muted/30"
      style={{ fontFamily: "Menlo, Courier New, monospace" }}
    >
      {children}
    </Text>
  ),
  a: ({ children, href }) => (
    <Text
      className="text-info-foreground underline"
      onPress={(event) => {
        // Keep the surrounding row press (open task) from also firing.
        event.stopPropagation?.();
        if (href && /^(https?:|mailto:)/.test(href)) {
          void Linking.openURL(href);
        }
      }}
    >
      {children}
    </Text>
  ),
};

// Memoized because react-markdown rebuilds its unified processor and re-parses
// on every render, and task rows re-render en masse on swipe/arm interactions
// while their titles stay unchanged.
export const InlineMarkdown = memo(function InlineMarkdown({
  content,
  className,
  numberOfLines,
}: {
  content: string;
  className?: string;
  numberOfLines?: number;
}) {
  return (
    <Text className={className} numberOfLines={numberOfLines}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        allowedElements={ALLOWED}
        unwrapDisallowed
        components={components}
      >
        {inlineSource(content)}
      </Markdown>
    </Text>
  );
});
