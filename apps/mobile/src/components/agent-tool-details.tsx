import { useMemo, useState, type ReactNode } from "react";
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { router } from "expo-router";
import { ChevronRight, ExternalLink, FileText } from "lucide-react-native";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import {
  TOOL_PREVIEW_ITEMS,
  TOOL_PREVIEW_LINES,
  toolDiff,
  toolTextPreview,
} from "@liaoran/shared/agent/tool-content";
import type {
  ToolDetail,
  ToolTarget,
} from "@liaoran/shared/agent/tool-display";
import {
  browserOutputText,
  type BrowserDetail,
} from "@liaoran/shared/agent/browser-display";
import type { TranslationKey } from "@liaoran/shared/locales";
import { useI18n } from "../lib/i18n";
import { AgentTaskResults } from "./agent-task-results";
import { MarkdownViewer } from "./markdown-viewer";
import { Icon } from "./ui/icon";

export function ToolLink({
  target,
  children,
  label,
  className = "",
}: {
  target: ToolTarget;
  children: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      className={className}
      onPress={() => {
        if (target.kind === "task")
          router.push({
            pathname: "/tasks/[id]",
            params: { id: target.value },
          });
        else if (target.kind === "file")
          router.push({
            pathname: "/workspace/file",
            params: { path: target.value },
          });
        else void Linking.openURL(target.value);
      }}
    >
      {children}
    </Pressable>
  );
}

function More({
  more,
  limit,
  onChange,
  step = TOOL_PREVIEW_LINES,
}: {
  more: boolean;
  limit: number;
  onChange: (limit: number) => void;
  step?: number;
}) {
  const { t } = useI18n();
  if (!more && limit <= step) return null;
  return (
    <View className="flex-row gap-4 border-t border-border px-3">
      {more && (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center"
          onPress={() => onChange(limit + step)}
        >
          <Text className="text-xs text-muted-foreground">
            {t("terminal.tool.showMore")}
          </Text>
        </Pressable>
      )}
      {limit > step && (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center"
          onPress={() => onChange(step)}
        >
          <Text className="text-xs text-muted-foreground">
            {t("terminal.tool.showLess")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export function ToolText({
  text,
  code = false,
  plain = false,
  label,
  danger = false,
}: {
  text: string;
  code?: boolean;
  plain?: boolean;
  label?: TranslationKey;
  danger?: boolean;
}) {
  const { t } = useI18n();
  const step = plain ? 5 : TOOL_PREVIEW_LINES;
  const [limit, setLimit] = useState(step);
  const preview = useMemo(
    () => toolTextPreview(text, limit, plain ? 64 : 400),
    [text, limit, plain],
  );
  const textClass = danger ? "text-danger-foreground" : "text-foreground";
  return (
    <View className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted">
      {label && (
        <View className="border-b border-border px-3 py-1.5">
          <Text className="text-[11px] text-muted-foreground">{t(label)}</Text>
        </View>
      )}
      {code ? (
        <ScrollView horizontal className="p-3">
          <Text
            selectable
            className={`font-mono text-xs leading-5 ${textClass}`}
          >
            {preview.text || t("terminal.tool.noOutput")}
          </Text>
        </ScrollView>
      ) : (
        <View className="p-3">
          {!plain && looksLikeMarkdown(preview.text) ? (
            <MarkdownViewer
              text={preview.text}
              textClassName={`text-sm leading-6 ${textClass}`}
            />
          ) : (
            <Text selectable className={`text-sm leading-6 ${textClass}`}>
              {preview.text || t("terminal.tool.noOutput")}
            </Text>
          )}
        </View>
      )}
      <More
        more={preview.hasMore}
        limit={limit}
        onChange={setLimit}
        step={step}
      />
    </View>
  );
}

function FileDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "file" }>;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(TOOL_PREVIEW_LINES);
  const preview = useMemo(
    () => toolTextPreview(detail.content ?? "", limit),
    [detail.content, limit],
  );
  const lines = preview.text ? preview.text.split("\n") : [];
  return (
    <View className="overflow-hidden rounded-lg border border-border bg-muted">
      <View className="min-h-11 flex-row items-center gap-2 border-b border-border pl-3 pr-1">
        <Icon as={FileText} className="text-muted-foreground" size={14} />
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-mono text-xs text-foreground"
        >
          {detail.path}
        </Text>
        {detail.totalLines !== undefined && (
          <Text className="text-[11px] text-muted-foreground">
            {t("terminal.tool.lines").replace(
              "{count}",
              String(detail.totalLines),
            )}
          </Text>
        )}
        {detail.path.startsWith("/") && (
          <ToolLink
            target={{ kind: "file", value: detail.path }}
            label={t("terminal.tool.openFile")}
            className="min-h-11 min-w-11 items-center justify-center"
          >
            <Icon
              as={ExternalLink}
              size={14}
              className="text-muted-foreground"
            />
          </ToolLink>
        )}
      </View>
      {detail.info && (
        <Text className="px-3 py-2 text-xs text-muted-foreground">
          {detail.info}
        </Text>
      )}
      {detail.content !== undefined && (
        <ScrollView horizontal>
          <View className="py-2">
            {lines.map((line, index) => {
              const numbered = /^(\d+)\t(.*)$/.exec(line);
              const lineNumber =
                numbered?.[1] ?? (detail.fromLine ?? 1) + index;
              return (
                <View key={lineNumber} className="flex-row">
                  <Text className="w-10 pr-3 text-right font-mono text-xs leading-5 text-muted-foreground">
                    {lineNumber}
                  </Text>
                  <Text
                    selectable
                    className="pr-3 font-mono text-xs leading-5 text-foreground"
                  >
                    {(numbered?.[2] ?? line) || " "}
                  </Text>
                </View>
              );
            })}
            {lines.length === 0 && (
              <Text className="px-3 text-xs text-muted-foreground">
                {t("terminal.tool.noOutput")}
              </Text>
            )}
          </View>
        </ScrollView>
      )}
      <More more={preview.hasMore} limit={limit} onChange={setLimit} />
    </View>
  );
}

function DiffDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "diff" }>;
}) {
  const [limit, setLimit] = useState(TOOL_PREVIEW_LINES);
  const diff = useMemo(
    () => toolDiff(detail.oldText, detail.newText),
    [detail.oldText, detail.newText],
  );
  return (
    <View className="overflow-hidden rounded-lg border border-border bg-muted">
      <View className="flex-row items-center gap-3 border-b border-border px-3 py-2">
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-mono text-xs text-foreground"
        >
          {detail.path}
        </Text>
        <Text className="font-mono text-xs text-danger-foreground">
          {diff.approximate ? "≈" : ""}−{diff.removed}
        </Text>
        <Text className="font-mono text-xs text-success-foreground">
          +{diff.added}
        </Text>
      </View>
      <ScrollView horizontal>
        <View className="py-2">
          {diff.lines.slice(0, limit).map((line, index) => {
            const color =
              line.type === "added"
                ? "text-success-foreground"
                : line.type === "removed"
                  ? "text-danger-foreground"
                  : "text-muted-foreground";
            return (
              <View
                key={`${line.type}:${line.oldNum}:${line.newNum}:${line.text === "…" ? diff.lines[index + 1]?.oldNum : ""}`}
                className="flex-row"
              >
                <Text
                  className={`w-9 pr-2 text-right font-mono text-xs leading-5 ${color}`}
                >
                  {line.oldNum ?? ""}
                </Text>
                <Text
                  className={`w-9 pr-2 text-right font-mono text-xs leading-5 ${color}`}
                >
                  {line.newNum ?? ""}
                </Text>
                <Text
                  selectable
                  className={`pr-3 font-mono text-xs leading-5 ${color}`}
                >
                  {line.type === "added"
                    ? "+"
                    : line.type === "removed"
                      ? "−"
                      : " "}{" "}
                  {line.text || " "}
                </Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
      <More
        more={diff.lines.length > limit}
        limit={limit}
        onChange={setLimit}
      />
    </View>
  );
}

function ItemDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "items" }>;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(TOOL_PREVIEW_ITEMS);
  return (
    <View className="overflow-hidden rounded-lg border border-border bg-muted">
      {detail.items.slice(0, limit).map((item, index) => (
        <View
          key={`${item.target?.value ?? item.label}:${item.detail ?? ""}`}
          className={`min-w-0 px-3 py-2 ${index > 0 ? "border-t border-border" : ""}`}
        >
          {item.target ? (
            <ToolLink
              target={item.target}
              label={item.label}
              className="min-h-11 flex-row items-center gap-2"
            >
              <Text className="min-w-0 flex-1 text-sm font-medium text-primary">
                {item.label}
              </Text>
              <Icon
                as={ExternalLink}
                size={13}
                className="text-muted-foreground"
              />
            </ToolLink>
          ) : (
            <Text selectable className="text-sm font-medium text-foreground">
              {item.label}
            </Text>
          )}
          {item.target?.kind === "url" && (
            <Text
              numberOfLines={1}
              className="text-[11px] text-muted-foreground"
            >
              {new URL(item.target.value).hostname}
            </Text>
          )}
          {item.detail && (
            <Text
              selectable
              className="mt-1 text-xs leading-5 text-muted-foreground"
            >
              {item.detail}
            </Text>
          )}
        </View>
      ))}
      {detail.items.length === 0 && (
        <Text className="p-3 text-xs text-muted-foreground">
          {t("terminal.tool.noMatches")}
        </Text>
      )}
      {detail.truncated && (
        <Text className="px-3 py-2 text-xs text-muted-foreground">
          {t("terminal.tool.truncated")}
        </Text>
      )}
      <More
        more={detail.items.length > limit}
        limit={limit}
        onChange={setLimit}
        step={TOOL_PREVIEW_ITEMS}
      />
    </View>
  );
}

function CommandDetail({
  detail,
}: {
  detail: Extract<ToolDetail, { kind: "command" }>;
}) {
  const { t } = useI18n();
  return (
    <View className="gap-2">
      <View className="rounded-lg border border-border bg-muted px-3 py-2">
        <Text
          selectable
          className="font-mono text-xs leading-5 text-foreground"
        >
          $ {detail.command}
        </Text>
        {detail.cwd && (
          <Text
            numberOfLines={1}
            className="mt-1 font-mono text-[11px] text-muted-foreground"
          >
            {detail.cwd}
          </Text>
        )}
        <View className="mt-1 flex-row gap-3">
          {detail.exitCode !== null && (
            <Text
              className={`text-[11px] ${detail.exitCode === 0 ? "text-muted-foreground" : "text-danger-foreground"}`}
            >
              {t("terminal.tool.exit").replace(
                "{count}",
                String(detail.exitCode),
              )}
            </Text>
          )}
          {detail.durationMs !== undefined && (
            <Text className="text-[11px] text-muted-foreground">
              {Math.round(detail.durationMs / 100) / 10}s
            </Text>
          )}
        </View>
      </View>
      {Boolean(detail.stdout) && (
        <ToolText text={detail.stdout} code label="terminal.tool.output" />
      )}
      {Boolean(detail.stderr) && <ToolText text={detail.stderr} code danger />}
      {!detail.stdout && !detail.stderr && (
        <Text className="text-xs text-muted-foreground">
          {t("terminal.tool.noOutput")}
        </Text>
      )}
      {detail.truncated && (
        <Text className="text-xs text-muted-foreground">
          {t("terminal.tool.truncated")}
        </Text>
      )}
    </View>
  );
}

export function TechnicalDetails({ children }: { children: () => ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="min-h-11 flex-row items-center gap-1 active:opacity-80"
      >
        <Icon
          as={ChevronRight}
          size={15}
          className="text-muted-foreground"
          style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}
        />
        <Text className="text-xs text-muted-foreground">
          {t("terminal.tool.technical")}
        </Text>
      </Pressable>
      {open && children()}
    </View>
  );
}

function BrowserTechnical({ code, result }: BrowserDetail["technical"]) {
  if (!code && !result) return null;
  return (
    <TechnicalDetails>
      {() => (
        <>
          {!!code && (
            <ToolText code label="terminal.tool.browserScript" text={code} />
          )}
          {!!result && (
            <ToolText
              code
              label="terminal.tool.browserResponse"
              text={browserOutputText(result)}
            />
          )}
        </>
      )}
    </TechnicalDetails>
  );
}

function BrowserResult({ detail }: { detail: BrowserDetail }) {
  const { t } = useI18n();
  const { page, text, items, screenshot, technical } = detail;
  return (
    <View className="min-w-0 gap-2">
      {page && (
        <View className="min-w-0">
          {page.target ? (
            <ToolLink
              target={page.target}
              label={page.label}
              className="min-h-11 flex-row items-center gap-1.5"
            >
              <Text className="min-w-0 shrink text-sm font-medium text-primary">
                {page.label}
              </Text>
              <Icon
                as={ExternalLink}
                size={13}
                className="text-muted-foreground"
              />
            </ToolLink>
          ) : (
            <Text selectable className="text-sm font-medium text-foreground">
              {page.label}
            </Text>
          )}
          {!!page.detail && (
            <Text selectable className="text-xs text-muted-foreground">
              {page.detail}
            </Text>
          )}
        </View>
      )}
      {screenshot && (
        <Image
          source={{ uri: screenshot }}
          accessibilityLabel={t("terminal.tool.screenshot")}
          resizeMode="contain"
          className="h-56 w-full rounded-md"
        />
      )}
      {detail.note && (
        <Text className="text-xs text-muted-foreground">{detail.note}</Text>
      )}
      {!!text && <ToolText plain text={text} label="terminal.tool.pageText" />}
      {items.length > 0 && <ItemDetail detail={{ kind: "items", items }} />}
      <BrowserTechnical {...technical} />
    </View>
  );
}

export function ToolDetails({ details }: { details: ToolDetail[] }) {
  return (
    <View className="gap-2">
      {details.map((detail) => {
        const key = `${detail.kind}:${"label" in detail ? detail.label : ""}`;
        switch (detail.kind) {
          case "browser":
            return <BrowserResult key={key} detail={detail} />;
          case "gtd":
            return <AgentTaskResults key={key} result={detail.result} />;
          case "file":
            return <FileDetail key={key} detail={detail} />;
          case "diff":
            return <DiffDetail key={key} detail={detail} />;
          case "items":
            return <ItemDetail key={key} detail={detail} />;
          case "command":
            return <CommandDetail key={key} detail={detail} />;
          case "text":
            return <ToolText key={key} {...detail} />;
        }
      })}
    </View>
  );
}
