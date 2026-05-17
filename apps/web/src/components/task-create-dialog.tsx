import {
  AtSign,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  FolderKanban,
  Loader2,
  Minus,
  Plus,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAddTaskLabel, useLabels } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useCreateTask, type CreateTaskBody } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

type Priority = NonNullable<CreateTaskBody["priority"]>;

const NO_PROJECT = "__inbox__";

const PRIORITIES: Array<{
  value: Priority;
  Icon: typeof Minus;
  tone: string;
  labelKey: TranslationKey;
}> = [
  { value: "urgent", Icon: ChevronsUp, tone: "text-red-400", labelKey: "task.priority.urgent" },
  { value: "high", Icon: ChevronUp, tone: "text-amber-400", labelKey: "task.priority.high" },
  { value: "medium", Icon: Minus, tone: "text-muted-foreground", labelKey: "task.priority.medium" },
  { value: "low", Icon: ChevronDown, tone: "text-slate-400", labelKey: "task.priority.low" },
];

function formatDateDisplay(d: Date | null): string | null {
  if (!d) return null;
  // End-of-day sentinel = "no time" from InlineCalendar's toggle.
  const noTime =
    d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    ...(noTime
      ? {}
      : { hour: "numeric", minute: "2-digit" }),
  });
}

export function TaskCreateDialog() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.quickAddOpen);
  const close = useUiStore((s) => s.closeQuickAdd);

  const create = useCreateTask();
  const addLabel = useAddTaskLabel();
  const { data: projects = [] } = useProjects();
  const { data: labels = [] } = useLabels(null, "label");
  const { data: contextLabels = [] } = useLabels(null, "context");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [priority, setPriority] = useState<Priority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  const [contextDraft, setContextDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);

  // Reset form whenever the dialog is closed so the next open is a
  // blank slate. Done on the close edge (not on open) so the user's
  // in-progress draft survives accidental Esc presses re-opens.
  useEffect(() => {
    if (open) return;
    setTitle("");
    setDescription("");
    setDueDate(null);
    setPriority(null);
    setProjectId(null);
    setLabelNames([]);
    setContexts([]);
    setContextDraft("");
    setError(null);
    setDateOpen(false);
  }, [open]);

  const dateDisplay = useMemo(() => formatDateDisplay(dueDate), [dueDate]);

  const submitting = create.isPending || addLabel.isPending;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = title.trim();
    if (!trimmed) return;

    try {
      const task = await create.mutateAsync({
        title: trimmed,
        description: description.trim() ? description.trim() : null,
        priority,
        dueDate: dueDate,
        projectId,
        contexts: contexts.length > 0 ? contexts : undefined,
      });
      // Attach labels after create — `CreateTaskInput` doesn't carry
      // labels, so each is a separate POST. Best-effort: if one fails,
      // the task still exists and the user sees an error on the
      // partial result.
      if (labelNames.length > 0 && task?.id) {
        await Promise.all(
          labelNames.map((name) =>
            addLabel.mutateAsync({ labelName: name, taskId: task.id }),
          ),
        );
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("quickAdd.error"));
    }
  }

  function toggleLabel(name: string) {
    setLabelNames((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
    );
  }

  // Contexts are matched on the normalized form (`@phone`). Users can
  // type either `phone` or `@phone` — strip the prefix for comparison
  // and re-add it at submit time (the server does the same).
  function normalizeContext(raw: string): string {
    const trimmed = raw.trim().replace(/^@+/, "");
    if (!trimmed) return "";
    return `@${trimmed}`;
  }

  function toggleContext(name: string) {
    const canonical = normalizeContext(name);
    if (!canonical) return;
    setContexts((prev) =>
      prev.includes(canonical)
        ? prev.filter((c) => c !== canonical)
        : [...prev, canonical],
    );
  }

  function commitContextDraft() {
    const canonical = normalizeContext(contextDraft);
    if (!canonical) {
      setContextDraft("");
      return;
    }
    setContexts((prev) =>
      prev.includes(canonical) ? prev : [...prev, canonical],
    );
    setContextDraft("");
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("quickAdd.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-4">
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("quickAdd.titlePlaceholder")}
            disabled={submitting}
            className="h-11 text-base"
            required
          />

          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("quickAdd.descriptionPlaceholder")}
            rows={3}
            disabled={submitting}
          />

          <div className="grid gap-3 sm:grid-cols-3">
            {/* Due date */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("quickAdd.dueDate")}
              </Label>
              <Popover open={dateOpen} onOpenChange={setDateOpen}>
                <PopoverTrigger
                  className={cn(
                    "inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background/60 px-3 text-sm transition-colors hover:bg-accent/30",
                    !dateDisplay && "text-muted-foreground",
                  )}
                  disabled={submitting}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    {dateDisplay ?? t("quickAdd.dueDate")}
                  </span>
                  {dueDate && (
                    <span
                      role="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDueDate(null);
                      }}
                      className="text-muted-foreground/70 hover:text-foreground"
                    >
                      <X className="h-3 w-3" />
                    </span>
                  )}
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 p-3">
                  <InlineCalendar
                    value={dueDate}
                    onChange={(next) => {
                      setDueDate(next);
                      setDateOpen(false);
                    }}
                    todayLabel={t("common.today")}
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* Priority */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("quickAdd.priority")}
              </Label>
              <div className="flex h-9 items-center gap-1 rounded-md border border-input bg-background/60 p-1">
                {PRIORITIES.map(({ value, Icon, tone, labelKey }) => {
                  const active = priority === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      title={t(labelKey)}
                      onClick={() => setPriority(active ? null : value)}
                      disabled={submitting}
                      className={cn(
                        "flex flex-1 items-center justify-center rounded transition-colors hover:bg-accent/50",
                        active && "bg-accent",
                      )}
                    >
                      <Icon className={cn("h-4 w-4", tone)} />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Project */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("quickAdd.project")}
              </Label>
              <Select
                value={projectId ?? NO_PROJECT}
                onValueChange={(v) =>
                  setProjectId(v === NO_PROJECT ? null : v)
                }
                disabled={submitting}
              >
                <SelectTrigger className="h-9 min-w-0 whitespace-nowrap text-sm [&>span]:min-w-0 [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PROJECT}>
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
                      {t("quickAdd.projectNone")}
                    </span>
                  </SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
                        {p.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Contexts */}
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("quickAdd.contexts")}
            </Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Selected contexts first, including any new ones the
                  user is typing that don't yet exist as labels. */}
              {contexts.map((name) => (
                <button
                  key={`sel-${name}`}
                  type="button"
                  onClick={() => toggleContext(name)}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-2.5 py-1 text-xs text-foreground transition-colors hover:border-primary/60"
                >
                  <AtSign className="h-3 w-3" />
                  {name.replace(/^@/, "")}
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              ))}
              {/* Existing context labels not yet selected. */}
              {contextLabels
                .filter((label) => !contexts.includes(label.name))
                .map((label) => (
                  <button
                    key={label.name}
                    type="button"
                    onClick={() => toggleContext(label.name)}
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                  >
                    <AtSign className="h-3 w-3" />
                    {label.name.replace(/^@/, "")}
                  </button>
                ))}
              <Input
                value={contextDraft}
                onChange={(e) => setContextDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitContextDraft();
                  }
                  if (
                    e.key === "Backspace" &&
                    contextDraft === "" &&
                    contexts.length > 0
                  ) {
                    setContexts((prev) => prev.slice(0, -1));
                  }
                }}
                onBlur={commitContextDraft}
                placeholder={t("quickAdd.contextsPlaceholder")}
                disabled={submitting}
                className="h-7 w-48 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
              />
            </div>
          </div>

          {/* Labels */}
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("quickAdd.labels")}
            </Label>
            {labels.length === 0 ? (
              <p className="text-xs text-muted-foreground/70">
                {t("quickAdd.labelsEmpty")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {labels.map((label) => {
                  const active = labelNames.includes(label.name);
                  return (
                    <button
                      key={label.name}
                      type="button"
                      onClick={() => toggleLabel(label.name)}
                      disabled={submitting}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                        active
                          ? "border-primary/40 bg-primary/15 text-foreground"
                          : "border-border bg-background text-muted-foreground hover:border-primary/30 hover:text-foreground",
                      )}
                    >
                      <Tag className="h-3 w-3" />
                      {label.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={close}
              disabled={submitting}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !title.trim()}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {t("quickAdd.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
