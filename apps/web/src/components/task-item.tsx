import type { Task, TaskStatus } from "@liaoran/shared";
import { useRef, useState } from "react";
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
import { cn } from "@/lib/utils";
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

const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  in_progress: "task.status.in_progress",
  waiting: "task.status.waiting",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

// Pill styling for the status chip. Keep palette aligned with kanban-card's
// STATUS_DOT (same hue per status) so the same task reads the same in every
// surface. Tones lean muted — the chip is metadata, not the primary content.
const STATUS_TONE: Record<TaskStatus, string> = {
  inbox: "border-muted-foreground/30 bg-muted/40 text-muted-foreground",
  next: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  in_progress: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  waiting: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  blocked: "border-red-500/30 bg-red-500/10 text-red-300",
  someday: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
  reference: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  done: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  archived: "border-zinc-700/40 bg-zinc-800/40 text-zinc-400",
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
  const status = task.status as TaskStatus;
  const currentLabelKey = STATUS_LABEL_KEYS[status];
  const statusTone = STATUS_TONE[status];
  const isDone = status === "done";

  // GTD meta-tasks (created by the per-task Ask AI flow) carry kind=
  // "gtd-meta". Surface that with a small badge in the row.
  const isGtdMeta = task.kind === "gtd-meta";

  function stop(e: React.MouseEvent | React.PointerEvent) {
    e.stopPropagation();
  }

  // The dropdown menu lives inside the row. base-ui's Menu sometimes lets
  // synthetic events through after item-select (focus restoration / pointer
  // event quirks), which would race the row's onClick and pop open the
  // detail dialog right after the user picked a new status. Track menu
  // open state and gate the row click for a brief window after close.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuClosedAtRef = useRef(0);

  function openDetail() {
    if (menuOpen) return;
    if (Date.now() - menuClosedAtRef.current < 250) return;
    openTaskDetail(task.id);
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openDetail}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openDetail();
        }
      }}
      className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30"
    >
      <button
        onClick={(e) => {
          stop(e);
          update.mutate({
            taskId: task.id,
            status: isDone ? "next" : "done",
          });
        }}
        className={cn(
          "group mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors",
          isDone
            ? "border-emerald-500 bg-emerald-500 hover:bg-emerald-500/90"
            : "border-muted-foreground/40 hover:border-primary",
        )}
        title={isDone ? t("task.markUndone") : t("task.markDone")}
      >
        <Check
          className={cn(
            "h-3 w-3 transition-opacity",
            isDone
              ? "text-white opacity-100"
              : "text-primary opacity-0 group-hover:opacity-100",
          )}
          strokeWidth={isDone ? 3 : 2}
        />
      </button>
      <div className="flex-1 min-w-0 text-left">
        <div className="flex items-center gap-2 text-sm font-medium">
          {isGtdMeta && (
            <Badge
              variant="outline"
              className="shrink-0 gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] text-violet-300"
              title={t("task.meta.gtdMeta")}
            >
              <Bot className="h-2.5 w-2.5" />
              {t("task.meta.gtdMeta")}
            </Badge>
          )}
          <span
            className={cn(
              "truncate",
              isDone && "text-muted-foreground line-through",
            )}
          >
            {task.title}
          </span>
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
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) menuClosedAtRef.current = Date.now();
        }}
      >
        <DropdownMenuTrigger
          onClick={stop}
          onPointerDown={stop}
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
            statusTone ?? "border-border bg-muted/40 text-muted-foreground",
          )}
          title={t("task.moveTo")}
        >
          {currentLabelKey ? t(currentLabelKey) : task.status}
          <ChevronDown className="h-3 w-3 opacity-70" />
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
