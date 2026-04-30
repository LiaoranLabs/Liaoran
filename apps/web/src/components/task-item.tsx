import type { Task, TaskStatus } from "@liaoran/shared";
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Clock,
  FileText,
  Inbox,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeleteTask, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";

type MovableStatus = Extract<TaskStatus, "inbox" | "next" | "waiting" | "someday" | "reference">;

const MOVE_OPTIONS: ReadonlyArray<{
  status: MovableStatus;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { status: "inbox", labelKey: "task.status.inbox", icon: Inbox },
  { status: "next", labelKey: "task.status.next", icon: ArrowRight },
  { status: "waiting", labelKey: "task.status.waiting", icon: Clock },
  { status: "someday", labelKey: "task.status.someday", icon: Sparkles },
  { status: "reference", labelKey: "task.status.reference", icon: FileText },
];

const STATUS_LABEL_KEYS: Partial<Record<TaskStatus, TranslationKey>> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  waiting: "task.status.waiting",
  someday: "task.status.someday",
  reference: "task.status.reference",
};

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function TaskItem({ task }: { task: Task }) {
  const { t } = useI18n();
  const update = useUpdateTask();
  const del = useDeleteTask();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);

  const contexts = parseJsonArray(task.contexts);
  const currentLabelKey = STATUS_LABEL_KEYS[task.status as TaskStatus];

  // Coach meta-tasks (created by the per-task Ask AI flow) carry kind=
  // "coach-meta". Surface that with a small badge in the row.
  const isCoachMeta = task.kind === "coach-meta";

  function stop(e: React.MouseEvent | React.PointerEvent) {
    e.stopPropagation();
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTaskDetail(task.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openTaskDetail(task.id);
        }
      }}
      className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30"
    >
      <button
        onClick={(e) => {
          stop(e);
          update.mutate({ taskId: task.id, status: "done" });
        }}
        className="mt-0.5 flex h-5 w-5 items-center justify-center rounded border border-muted-foreground/40 hover:border-primary"
        title={t("task.markDone")}
      >
        <Check className="h-3 w-3 opacity-0 hover:opacity-100" />
      </button>
      <div className="flex-1 min-w-0 text-left">
        <div className="flex items-center gap-2 text-sm font-medium">
          {isCoachMeta && (
            <Badge
              variant="outline"
              className="shrink-0 gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] text-violet-300"
              title={t("task.meta.coachRun")}
            >
              <Bot className="h-2.5 w-2.5" />
              {t("task.meta.coachRun")}
            </Badge>
          )}
          <span className="truncate">{task.title}</span>
        </div>
        {contexts.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {contexts.map((c) => (
              <span key={c} className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-400">
                {c}
              </span>
            ))}
          </div>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          onClick={stop}
          onPointerDown={stop}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          title={t("task.moveTo")}
        >
          {currentLabelKey ? t(currentLabelKey) : task.status}
          <ChevronDown className="h-3 w-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{t("task.moveTo")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {MOVE_OPTIONS.map(({ status, labelKey, icon: Icon }) => (
            <DropdownMenuItem
              key={status}
              disabled={status === task.status}
              onSelect={() => update.mutate({ taskId: task.id, status })}
            >
              <Icon className="h-4 w-4" />
              {t(labelKey)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        onClick={(e) => {
          stop(e);
          del.mutate(task.id);
        }}
        className="text-muted-foreground hover:text-destructive"
        title={t("task.delete")}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
