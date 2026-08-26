import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import { Linking, Text } from "react-native";
import remarkGfm from "remark-gfm";







const ALLOWED = ["a", "code", "strong", "em", "del", "span"];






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
