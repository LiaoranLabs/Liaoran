import { Children, isValidElement, type ReactNode } from "react";
import { Text } from "react-native";

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

export function remarkCollapseWhitespace() {
  function collapse(node: MarkdownNode) {
    if (node.type === "text" && node.value) {
      node.value = node.value.replace(/[ \t\r\n]+/g, " ");
    }
    node.children?.forEach(collapse);
  }
  return collapse;
}

export function flattenText(children: ReactNode): string {
  if (
    typeof children === "string" ||
    typeof children === "number" ||
    typeof children === "bigint"
  ) {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(flattenText).join("");
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return flattenText(children.props.children);
  }
  return "";
}

export function normalizeViewChildren(
  children: ReactNode,
  textClassName: string,
): ReactNode[] {
  const normalized: ReactNode[] = [];
  const seen = new Map<string, number>();
  Children.toArray(children).forEach((child) => {
    if (
      typeof child !== "string" &&
      typeof child !== "number" &&
      typeof child !== "bigint"
    ) {
      normalized.push(child);
      return;
    }

    const text = String(child);
    if (text.trim().length === 0) return;
    normalized.push(
      <Text
        key={dedupeKey(`text-${hashString(text)}`, seen)}
        selectable
        className={textClassName}
      >
        {text}
      </Text>,
    );
  });
  return normalized;
}

export function markdownChildKey(
  child: ReactNode,
  prefix: string,
  seen: Map<string, number>,
): string {
  if (isValidElement(child) && child.key != null) {
    return dedupeKey(`${prefix}-${String(child.key)}`, seen);
  }
  const text = flattenText(child);
  return dedupeKey(
    `${prefix}-${hashString(text || String(typeof child))}`,
    seen,
  );
}

function dedupeKey(base: string, seen: Map<string, number>): string {
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(31, hash) + value.charCodeAt(index);
  }
  return Math.abs(hash).toString(36);
}
