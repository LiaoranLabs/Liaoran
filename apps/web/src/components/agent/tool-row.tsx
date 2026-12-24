import { memo, useMemo, useState } from "react";
import {
  Brain,
  Check,
  ChevronRight,
  Code2,
  ExternalLink,
  FilePenLine,
  FileText,
  FolderOpen,
  Globe,
  ListChecks,
  Loader2,
  Paperclip,
  Search,
  Sparkles,
  Terminal,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import {
  buildToolDisplay,
  toolDetailState,
  toolTargetLabel,
  type ToolKind,
  type ToolDisplay,
} from "@liaoran/shared/agent/tool-display";
import type { RunPart } from "@liaoran/shared/agent/run-view";
import { planGateMessageKey } from "@liaoran/shared/agent/tool-results";
import { formatStepTimestamp } from "@liaoran/shared/agent/timeline";
import { useI18n } from "@/lib/i18n";
import { ToolDetails, ToolLink, ToolText } from "./tools/tool-details";

const ICONS: Record<ToolKind, LucideIcon> = {
  task: ListChecks,
  read: FileText,
  write: FilePenLine,
  edit: FilePenLine,
  files: FolderOpen,
  search: Search,
  web: Globe,
  command: Terminal,
  code: Code2,
  delegate: Users,
  memory: Brain,
  skill: Sparkles,
  preview: Globe,
  attachment: Paperclip,
  generic: Wrench,
};

function ToolState({ status }: { status: ToolDisplay["status"] }) {
  const { t } = useI18n();
  if (status === "running")
    return (
      <Loader2
        className="size-3.5 shrink-0 animate-spin text-muted-foreground"
        aria-label={t("agentTask.status.running")}
      />
    );
  if (status === "error")
    return (
      <span
        className="size-1.5 shrink-0 rounded-full bg-danger-foreground"
        role="img"
        aria-label={t("agentTask.status.failed")}
      />
    );
  return (
    <Check
      className="size-3 shrink-0 text-muted-foreground"
      aria-label={t("agentTask.status.completed")}
    />
  );
}

function ToolBadge({ badge }: { badge: ToolDisplay["badge"] }) {
  const { t } = useI18n();
  if (!badge) return null;
  return (
    <span
      className={`shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] tabular-nums ${badge.danger ? "text-danger-foreground" : "text-muted-foreground"}`}
    >
      {t(badge.label).replace("{count}", String(badge.value))}
    </span>
  );
}

function PlanGate({ feature }: { feature: string }) {
  const { t } = useI18n();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">{t(planGateMessageKey(feature))}</span>
      {feature !== "webAccess" && (
        <Link
          to="/settings/billing"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
        >
          {t("agent.featureBlocked.action")}
        </Link>
      )}
    </div>
  );
}

export const AgentToolRow = memo(function AgentToolRow({
  toolName,
  args,
  result,
  status,
  timestamp,
  stepNumber,
}: Pick<
  Extract<RunPart, { kind: "tool" }>,
  "toolName" | "args" | "result" | "status" | "timestamp"
> & { stepNumber?: number }) {
  const { t, locale } = useI18n();
  const display = useMemo(
    () => buildToolDisplay({ toolName, args, result, status }, locale),
    [toolName, args, result, status, locale],
  );
  const [open, setOpen] = useState<boolean | null>(null);
  const { expanded, hasDetail, summary, target, inlineError, detailError } =
    toolDetailState(toolName, display, open);
  const Icon = ICONS[display.kind];
  const { title } = display;
  const time = formatStepTimestamp(timestamp);
  return (
    <div className="mt-1.5 min-w-0">
      <div className="group flex min-h-9 items-center gap-2 rounded-md px-1 hover:bg-muted/40">
        {stepNumber ? (
          <span className="min-w-4 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
            {stepNumber}
          </span>
        ) : (
          <Icon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <button
          type="button"
          onClick={() => setOpen(!expanded)}
          disabled={!hasDetail}
          aria-expanded={hasDetail ? expanded : undefined}
          title={[title, display.summary, time].filter(Boolean).join(" · ")}
          data-browser={toolName === "browser"}
          className="group/heading flex min-w-0 flex-1 items-center gap-x-2 gap-y-0.5 py-1.5 text-left text-[13px] disabled:cursor-default data-[browser=true]:flex-wrap"
        >
          <span
            className={`min-w-0 font-medium text-foreground ${expanded ? "wrap-anywhere" : "truncate"}`}
          >
            {title}
          </span>
          {summary && (
            <span className="min-w-0 flex-1 truncate text-muted-foreground group-data-[browser=true]/heading:flex-auto group-data-[browser=true]/heading:text-xs">
              {summary}
            </span>
          )}
          <ToolBadge badge={display.badge} />
        </button>
        <ToolState status={display.status} />
        {target && (
          <ToolLink
            target={target}
            className="rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
            <span className="sr-only">{t(toolTargetLabel(target))}</span>
          </ToolLink>
        )}
        {hasDetail && (
          <button
            type="button"
            className="shrink-0 rounded p-1 text-muted-foreground"
            onClick={() => setOpen(!expanded)}
            aria-label={title}
            aria-expanded={expanded}
          >
            <ChevronRight
              className={`size-3.5 transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`}
            />
          </button>
        )}
      </div>
      {inlineError && (
        <p className="ml-7 line-clamp-2 wrap-anywhere text-xs text-danger-foreground">
          {inlineError}
        </p>
      )}
      {display.planGate && (
        <div className="ml-7">
          <PlanGate feature={display.planGate} />
        </div>
      )}
      {expanded && (
        <div className="ml-7 mt-1.5 min-w-0 space-y-2 border-l border-border pl-3">
          {time && (
            <time
              dateTime={timestamp}
              className="block font-mono text-[11px] tabular-nums text-tool-muted"
            >
              {time}
            </time>
          )}
          {detailError && <ToolText text={detailError} danger />}
          <ToolDetails details={display.details} />
        </div>
      )}
    </div>
  );
});
