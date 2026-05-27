import { Children, isValidElement, type ReactNode } from "react";
import { Linking, Text, View } from "react-native";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/utils";

interface MarkdownViewerProps {
  text: string;
  className?: string;
  textClassName?: string;
}

function flattenText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(flattenText).join("");
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return flattenText(children.props.children);
  }
  return "";
}

function TextBlock({
  children,
  className,
}: {
  children: ReactNode;
  className: string;
}) {
  return (
    <Text selectable className={className}>
      {children}
    </Text>
  );
}

function withoutBlankText(children: ReactNode): ReactNode[] {
  return Children.toArray(children).filter(
    (child) => typeof child !== "string" || child.trim().length > 0,
  );
}

function createHeading(className: string): NonNullable<Components["h1"]> {
  return ({ children }) => (
    <TextBlock className={className}>{children}</TextBlock>
  );
}

function listRows(children: ReactNode, ordered: boolean, textClassName: string) {
  return withoutBlankText(children).map((child, index) => (
    <View key={index} className="flex-row items-start gap-2">
      <Text className={cn(textClassName, "w-6 text-right")}>
        {ordered ? `${index + 1}.` : "-"}
      </Text>
      <View className="min-w-0 flex-1">{child}</View>
    </View>
  ));
}

function createComponents(textClassName: string): Components {
  return {
    div: ({ children }) => (
      <View className="gap-1.5">{withoutBlankText(children)}</View>
    ),
    h1: createHeading("text-foreground text-base font-semibold leading-6"),
    h2: createHeading("text-foreground text-[15px] font-semibold leading-6"),
    h3: createHeading("text-foreground text-sm font-semibold leading-5"),
    h4: createHeading("text-foreground text-sm font-semibold leading-5"),
    h5: createHeading("text-foreground text-sm font-medium leading-5"),
    h6: createHeading("text-foreground text-sm font-medium leading-5"),
    p: ({ children }) => (
      <TextBlock className={textClassName}>{children}</TextBlock>
    ),
    strong: ({ children }) => (
      <Text className="text-foreground font-semibold">{children}</Text>
    ),
    em: ({ children }) => <Text className="italic">{children}</Text>,
    del: ({ children }) => (
      <Text className="line-through opacity-70">{children}</Text>
    ),
    a: ({ children, href }) => (
      <Text
        className="text-info-foreground underline"
        onPress={() => {
          if (href && /^(https?:|mailto:)/.test(href)) {
            void Linking.openURL(href);
          }
        }}
      >
        {children}
      </Text>
    ),
    ul: ({ children }) => (
      <View className="gap-1">{listRows(children, false, textClassName)}</View>
    ),
    ol: ({ children }) => (
      <View className="gap-1">{listRows(children, true, textClassName)}</View>
    ),
    li: ({ children }) => (
      <TextBlock className={textClassName}>{children}</TextBlock>
    ),
    blockquote: ({ children }) => (
      <View className="border-l-2 border-discussion-border pl-2">
        {withoutBlankText(children)}
      </View>
    ),
    hr: () => <View className="my-1 h-px bg-border" />,
    table: ({ children }) => (
      <View className="rounded-md border border-border bg-muted/10">
        {withoutBlankText(children)}
      </View>
    ),
    thead: ({ children }) => <View>{withoutBlankText(children)}</View>,
    tbody: ({ children }) => <View>{withoutBlankText(children)}</View>,
    tr: ({ children }) => (
      <View className="flex-row border-t border-border/60">
        {withoutBlankText(children)}
      </View>
    ),
    th: ({ children }) => (
      <Text className="flex-1 px-2 py-1 text-xs font-semibold text-foreground">
        {children}
      </Text>
    ),
    td: ({ children }) => (
      <Text className="flex-1 px-2 py-1 text-xs text-muted-foreground">
        {children}
      </Text>
    ),
    pre: ({ children }) => <>{children}</>,
    code: ({ children, className }) => {
      const codeText = flattenText(children).replace(/\n$/, "");
      const isBlock = Boolean(className) || codeText.includes("\n");

      if (!isBlock) {
        return (
          <Text
            className="rounded bg-muted/30 text-foreground"
            style={{ fontFamily: "Menlo, Courier New, monospace" }}
          >
            {children}
          </Text>
        );
      }

      return (
        <View className="rounded-md border border-border bg-muted/20 px-2 py-1.5">
          <Text
            selectable
            className="text-foreground text-xs leading-4"
            style={{ fontFamily: "Menlo, Courier New, monospace" }}
          >
            {codeText}
          </Text>
        </View>
      );
    },
    // RN has no host elements for these, so the defaults would crash.
    // Keep them as inline Text so they're valid in both block (View) and
    // inline (Text) contexts. img -> alt text, br -> newline, GFM task
    // list -> a checkbox glyph.
    br: () => <Text>{"\n"}</Text>,
    img: ({ alt }) =>
      alt ? <Text className={textClassName}>{alt}</Text> : null,
    input: ({ checked }) => (
      <Text className={textClassName}>{checked ? "☑ " : "☐ "}</Text>
    ),
  };
}

export function MarkdownViewer({
  text,
  className,
  textClassName = "text-muted-foreground text-sm leading-5",
}: MarkdownViewerProps) {
  return (
    <View className={cn("gap-1.5", className)}>
      <Markdown
        className="markdown-root"
        remarkPlugins={[remarkGfm]}
        components={createComponents(textClassName)}
      >
        {text}
      </Markdown>
    </View>
  );
}
