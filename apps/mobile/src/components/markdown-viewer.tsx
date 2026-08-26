
import {
  Children,
  createContext,
  isValidElement,
  memo,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { Image, Linking, Text, View } from "react-native";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/utils";
import {
  flattenText,
  markdownChildKey,
  normalizeViewChildren,
} from "./markdown-viewer.helpers";

interface MarkdownViewerProps {
  text: string;
  className?: string;
  textClassName?: string;

  onToggleCheckbox?: (sourceLine: number) => void;
}




const TaskItemLineContext = createContext<number | null>(null);

function TaskCheckbox({
  checked,
  textClassName,
  onToggle,
}: {
  checked: boolean;
  textClassName: string;
  onToggle?: (sourceLine: number) => void;
}) {
  const line = useContext(TaskItemLineContext);







  const [flippedFrom, setFlippedFrom] = useState<boolean | null>(null);
  if (!onToggle || line === null) {
    return <Text className={textClassName}>{checked ? "☑ " : "☐ "}</Text>;
  }
  const shown = flippedFrom === checked ? !checked : checked;
  return (





    <>
      <Text
        className={textClassName}
        onPress={() => {
          setFlippedFrom((prev) => (prev === checked ? null : checked));
          onToggle(line);
        }}
      >
        {shown ? "✅" : "⬜"}
      </Text>
      <Text className={textClassName}> </Text>
    </>
  );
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

function createHeading(className: string): NonNullable<Components["h1"]> {
  return ({ children }) => (
    <TextBlock className={className}>{children}</TextBlock>
  );
}

function isRenderableImageUri(value: unknown): value is string {
  return (
    typeof value === "string" && /^(https?:|data:image\/)/i.test(value)
  );
}

function MarkdownImage({
  alt,
  src,
  textClassName,
}: {
  alt?: string;
  src?: string;
  textClassName: string;
}) {
  if (!isRenderableImageUri(src)) {
    return alt ? <Text className={textClassName}>{alt}</Text> : null;
  }

  return (
    <View className="overflow-hidden rounded-md border border-border bg-muted/10">
      <Image
        source={{ uri: src }}
        resizeMode="contain"
        accessibilityLabel={alt || undefined}
        accessibilityRole="image"
        className="h-52 w-full"
      />
    </View>
  );
}

function hasMarkdownImageChild(children: ReactNode): boolean {
  return Children.toArray(children).some(
    (child) => isValidElement(child) && child.type === MarkdownImage,
  );
}

function MarkdownTextContainer({
  children,
  className,
  textClassName,
}: {
  children: ReactNode;
  className: string;
  textClassName: string;
}) {
  if (!hasMarkdownImageChild(children)) {
    return <TextBlock className={textClassName}>{children}</TextBlock>;
  }

  return (
    <View className={className}>
      {normalizeViewChildren(children, textClassName)}
    </View>
  );
}

function listRows(children: ReactNode, ordered: boolean, textClassName: string) {
  const seen = new Map<string, number>();
  let itemNumber = 0;
  return normalizeViewChildren(children, textClassName).map((child) => {
    itemNumber += 1;
    return (
      <View
        key={markdownChildKey(child, ordered ? "ol" : "ul", seen)}
        className="flex-row items-start gap-2"
      >
        <Text className={cn(textClassName, "w-6 text-right")}>
          {ordered ? `${itemNumber}.` : "-"}
        </Text>
        <View className="min-w-0 flex-1">
          {normalizeViewChildren(child, textClassName)}
        </View>
      </View>
    );
  });
}

function createComponents(
  textClassName: string,
  onToggleCheckbox?: (sourceLine: number) => void,
): Components {
  return {
    div: ({ children }) => (
      <View className="gap-1.5">
        {normalizeViewChildren(children, textClassName)}
      </View>
    ),
    h1: createHeading("text-foreground text-base font-semibold leading-6"),
    h2: createHeading("text-foreground text-[15px] font-semibold leading-6"),
    h3: createHeading("text-foreground text-sm font-semibold leading-5"),
    h4: createHeading("text-foreground text-sm font-semibold leading-5"),
    h5: createHeading("text-foreground text-sm font-medium leading-5"),
    h6: createHeading("text-foreground text-sm font-medium leading-5"),
    p: ({ children }) => (
      <MarkdownTextContainer
        className="gap-1.5"
        textClassName={textClassName}
      >
        {children}
      </MarkdownTextContainer>
    ),
    strong: ({ children }) => (
      <Text className="text-foreground font-semibold">{children}</Text>
    ),
    em: ({ children }) => <Text className="italic">{children}</Text>,
    sup: ({ children }) => (
      <Text className="text-[10px] leading-3 text-muted-foreground">
        {children}
      </Text>
    ),
    sub: ({ children }) => (
      <Text className="text-[10px] leading-3 text-muted-foreground">
        {children}
      </Text>
    ),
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
    li: ({ className, node, children }) => (
      <TaskItemLineContext.Provider
        value={
          typeof className === "string" &&
          className.includes("task-list-item")
            ? (node?.position?.start.line ?? null)
            : null
        }
      >
        <MarkdownTextContainer
          className="gap-1"
          textClassName={textClassName}
        >
          {children}
        </MarkdownTextContainer>
      </TaskItemLineContext.Provider>
    ),
    blockquote: ({ children }) => (
      <View className="border-l-2 border-discussion-border pl-2">
        {normalizeViewChildren(children, textClassName)}
      </View>
    ),
    section: ({ children }) => (
      <View className="gap-1.5">
        {normalizeViewChildren(children, textClassName)}
      </View>
    ),
    hr: () => <View className="my-1 h-px bg-border" />,
    table: ({ children }) => (
      <View className="rounded-md border border-border bg-muted/10">
        {normalizeViewChildren(children, textClassName)}
      </View>
    ),
    thead: ({ children }) => (
      <View>{normalizeViewChildren(children, textClassName)}</View>
    ),
    tbody: ({ children }) => (
      <View>{normalizeViewChildren(children, textClassName)}</View>
    ),
    tr: ({ children }) => (
      <View className="flex-row border-t border-border/60">
        {normalizeViewChildren(children, textClassName)}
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




    br: () => <Text>{"\n"}</Text>,
    img: ({ alt, src }) => (
      <MarkdownImage alt={alt} src={src} textClassName={textClassName} />
    ),
    input: ({ checked }) => (
      <TaskCheckbox
        checked={checked === true}
        textClassName={textClassName}
        onToggle={onToggleCheckbox}
      />
    ),
  };
}





export const MarkdownViewer = memo(function MarkdownViewer({
  text,
  className,
  textClassName = "text-muted-foreground text-sm leading-5",
  onToggleCheckbox,
}: MarkdownViewerProps) {
  return (
    <View className={cn("gap-1.5", className)}>
      <Markdown
        className="markdown-root"
        remarkPlugins={[remarkGfm]}
        components={createComponents(textClassName, onToggleCheckbox)}
      >
        {text}
      </Markdown>
    </View>
  );
});
