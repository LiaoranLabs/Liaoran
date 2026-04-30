import type { Task, TaskStatus } from "@liaoran/shared";
import { Bot, Loader2, Play, Plus, Square, Trash2, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  useAgents,
  useAgentTasks,
  useRunAgent,
  useStopAgentTask,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { useAreas } from "@/hooks/use-areas";
import {
  useComments,
  useCreateComment,
  useDeleteComment,
} from "@/hooks/use-comments";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import { useDeleteTask, useTask, useUpdateTask } from "@/hooks/use-tasks";
import { AgentChangeBanner } from "@/components/agent-change-banner";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import {
  addContext,
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  parseChecklist,
  parseContexts,
  removeContext,
  startChecklistItemEdit,
  syncChecklistItemEdit,
  type ChecklistEditState,
  type ChecklistItem,
} from "./task-detail.helpers";

const STATUS_OPTIONS: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
];

const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  waiting: "task.status.waiting",
  in_progress: "task.status.in_progress",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"] as const;
const ENERGY_OPTIONS = ["low", "medium", "high"] as const;
const TIME_OPTIONS = ["5min", "15min", "30min", "1hr", "2hr", "4hr", "4hr+"] as const;
const NONE = "__none__";

function toDateInput(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function fromDateInput(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function TaskDetailDialog() {
  const taskDetailId = useUiStore((s) => s.taskDetailId);
  const closeTaskDetail = useUiStore((s) => s.closeTaskDetail);

  return (
    <Dialog open={!!taskDetailId} onOpenChange={(open) => !open && closeTaskDetail()}>
      <DialogContent
        className="flex h-[85vh] max-h-[85vh] w-full flex-col gap-0 p-0 sm:max-w-2xl"
        aria-describedby={undefined}
      >
        {taskDetailId && <TaskDetailBody taskId={taskDetailId} onClose={closeTaskDetail} />}
      </DialogContent>
    </Dialog>
  );
}

function TaskDetailBody({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { data: task, isLoading } = useTask(taskId);
  const update = useUpdateTask();
  const del = useDeleteTask();

  if (isLoading || !task) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  function patch(body: Partial<Task>) {
    update.mutate({ taskId: task!.id, ...body });
  }

  function handleDelete() {
    del.mutate(task!.id);
    onClose();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-2 border-b border-border px-6 py-4 pr-12">
        <TaskTitleField task={task} onSave={(title) => patch({ title })} />
      </div>

      <AgentChangeBanner taskId={task.id} />

      {task.status === "blocked" && (
        <div className="mx-6 mt-3 flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t("task.status.blocked")}</div>
            <BlockerReasonField task={task} onSave={(blockerReason) => patch({ blockerReason })} />
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-4">
        <TaskMetaGrid task={task} patch={patch} />
        <TaskDescriptionField task={task} onSave={(description) => patch({ description })} />
        <TaskContextsField task={task} onSave={(contexts) => patch({ contexts })} />
        <TaskChecklistEditor task={task} onSave={(checklist) => patch({ checklist })} />
        <TaskLabelsEditor taskId={task.id} projectId={task.projectId ?? null} />
        <TaskDependencies task={task} />
        <TaskAgentRunPanel task={task} />
        <TaskCommentsThread taskId={task.id} />
      </div>

      <div className="flex items-center justify-end border-t border-border px-6 py-3">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={handleDelete}
          disabled={del.isPending}
        >
          <Trash2 className="h-4 w-4" />
          {t("task.delete")}
        </Button>
      </div>
    </div>
  );
}

function TaskTitleField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.title);

  useEffect(() => {
    if (!editing) setValue(task.title);
  }, [task.title, editing]);

  function commit() {
    const trimmed = value.trim();
    if (trimmed && trimmed !== task.title) onSave(trimmed);
    else setValue(task.title);
    setEditing(false);
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setValue(task.title);
            setEditing(false);
          }
        }}
        className="text-base font-semibold"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="flex-1 text-left text-base font-semibold leading-tight hover:text-foreground"
    >
      {task.title}
    </button>
  );
}

function TaskDescriptionField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (description: string | null) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.description ?? "");

  useEffect(() => {
    if (!editing) setValue(task.description ?? "");
  }, [task.description, editing]);

  function save() {
    const trimmed = value.trim();
    onSave(trimmed.length > 0 ? trimmed : null);
    setEditing(false);
  }

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("task.detail.description")}
      </h3>
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("task.detail.descriptionPlaceholder")}
            rows={6}
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={save}>
              {t("common.save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setValue(task.description ?? "");
                setEditing(false);
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div
          onClick={() => setEditing(true)}
          className="cursor-text rounded-md border border-border bg-muted/20 p-3 text-sm hover:bg-accent/40"
        >
          {task.description ? (
            <MarkdownViewer content={task.description} className="break-words" compact />
          ) : (
            <p className="text-muted-foreground">{t("task.detail.noDescription")}</p>
          )}
        </div>
      )}
    </div>
  );
}

function TaskMetaGrid({ task, patch }: { task: Task; patch: (body: Partial<Task>) => void }) {
  const { data: projects = [] } = useProjects();
  const { data: areas = [] } = useAreas();
  const { data: sections = [] } = useSections(task.projectId ?? null);
  const { data: allAgents = [] } = useAgents();
  const { data: projectMembers = [] } = useProjectAgents(task.projectId);
  // When the task has a project, the assignee must come from the team —
  // the run gate enforces this. When there's no project, fall back to
  // every accessible bot (the task isn't runnable yet anyway).
  const agents = task.projectId
    ? allAgents.filter((a) => projectMembers.some((m) => m.agentId === a.id))
    : allAgents;

  // Even if the current assignee is no longer on the team, keep them in
  // the options so the trigger shows their name instead of a raw id.
  const assigneeOptions = useMemo(() => {
    const base = agents.map((a) => ({ value: a.id, label: a.name }));
    if (
      task.assigneeId &&
      !base.some((o) => o.value === task.assigneeId)
    ) {
      const current = allAgents.find((a) => a.id === task.assigneeId);
      if (current) base.push({ value: current.id, label: current.name });
    }
    return base;
  }, [agents, allAgents, task.assigneeId]);

  return (
    <div className="grid grid-cols-2 gap-3">
      <MetaSelect
        labelKey="task.detail.status"
        value={task.status}
        onChange={(v) => patch({ status: v as TaskStatus })}
        options={STATUS_OPTIONS.map((s) => ({ value: s, labelKey: STATUS_LABEL_KEYS[s] }))}
      />
      <MetaSelect
        labelKey="task.detail.priority"
        value={task.priority ?? null}
        onChange={(v) => patch({ priority: v === null ? null : (v as Task["priority"]) })}
        options={PRIORITY_OPTIONS.map((p) => ({ value: p, labelKey: `task.priority.${p}` as TranslationKey }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.energy"
        value={task.energyLevel ?? null}
        onChange={(v) => patch({ energyLevel: v === null ? null : (v as Task["energyLevel"]) })}
        options={ENERGY_OPTIONS.map((e) => ({ value: e, labelKey: `task.energy.${e}` as TranslationKey }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.timeEstimate"
        value={task.timeEstimate ?? null}
        onChange={(v) => patch({ timeEstimate: v === null ? null : (v as Task["timeEstimate"]) })}
        options={TIME_OPTIONS.map((tm) => ({ value: tm, labelKey: `task.time.${tm}` as TranslationKey }))}
        nullable
      />
      <DateField
        labelKey="task.detail.dueDate"
        value={task.dueDate ?? null}
        onChange={(d) => patch({ dueDate: d })}
      />
      <DateField
        labelKey="task.detail.startDate"
        value={task.startDate ?? null}
        onChange={(d) => patch({ startDate: d })}
      />
      <MetaSelect
        labelKey="task.detail.project"
        value={task.projectId ?? null}
        onChange={(v) => patch({ projectId: v, sectionId: null })}
        options={projects.map((p) => ({ value: p.id, label: p.name }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.section"
        value={task.sectionId ?? null}
        onChange={(v) => patch({ sectionId: v })}
        options={sections.map((s) => ({ value: s.id, label: s.title }))}
        nullable
        disabled={!task.projectId}
      />
      <MetaSelect
        labelKey="task.detail.area"
        value={task.areaId ?? null}
        onChange={(v) => patch({ areaId: v })}
        options={areas.map((a) => ({ value: a.id, label: a.name }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.assignee"
        value={task.assigneeId ?? null}
        onChange={(v) => patch({ assigneeId: v })}
        options={assigneeOptions}
        nullable
      />
    </div>
  );
}

function MetaSelect({
  labelKey,
  value,
  onChange,
  options,
  nullable,
  disabled,
}: {
  labelKey: TranslationKey;
  value: string | null;
  onChange: (value: string | null) => void;
  options: Array<{ value: string; label?: string; labelKey?: TranslationKey }>;
  nullable?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const selected = value ?? NONE;
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">
        {t(labelKey)}
      </label>
      <Select
        value={selected}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger className="h-8 text-sm">
          <SelectValue placeholder={t("task.detail.none")} />
        </SelectTrigger>
        <SelectContent>
          {nullable && <SelectItem value={NONE}>{t("task.detail.none")}</SelectItem>}
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.labelKey ? t(opt.labelKey) : opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function DateField({
  labelKey,
  value,
  onChange,
}: {
  labelKey: TranslationKey;
  value: Date | null;
  onChange: (date: Date | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">
        {t(labelKey)}
      </label>
      <Input
        type="date"
        value={toDateInput(value)}
        onChange={(e) => onChange(fromDateInput(e.target.value))}
        className="h-8 text-sm"
      />
    </div>
  );
}

function TaskContextsField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (contexts: string[]) => void;
}) {
  const { t } = useI18n();
  const contexts = useMemo(() => parseContexts(task.contexts), [task.contexts]);
  const [draft, setDraft] = useState("");

  function commit() {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const next = addContext(contexts, trimmed);
    if (next !== contexts) onSave(next);
    setDraft("");
  }

  function remove(ctx: string) {
    onSave(removeContext(contexts, ctx));
  }

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("task.detail.contexts")}
      </h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {contexts.map((c) => (
          <span
            key={c}
            className="inline-flex items-center gap-1 rounded bg-blue-500/10 px-1.5 py-0.5 text-xs text-blue-400"
          >
            {c}
            <button
              type="button"
              onClick={() => remove(c)}
              className="hover:text-blue-200"
              aria-label={`Remove ${c}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Backspace" && !draft && contexts.length > 0) {
              e.preventDefault();
              remove(contexts[contexts.length - 1]);
            }
          }}
          onBlur={commit}
          placeholder={t("task.detail.addContext")}
          className="h-7 w-32 text-xs"
        />
      </div>
    </div>
  );
}

function TaskChecklistEditor({
  task,
  onSave,
}: {
  task: Task;
  onSave: (checklist: ChecklistItem[]) => void;
}) {
  const { t } = useI18n();
  const items = useMemo(() => parseChecklist(task.checklist), [task.checklist]);
  const [newText, setNewText] = useState("");
  const [editState, setEditState] = useState<ChecklistEditState>({
    editingItemId: null,
    editingText: "",
  });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditState((prev) => syncChecklistItemEdit(items, prev, false));
  }, [items]);

  const doneCount = items.filter((i) => i.isCompleted).length;

  function toggle(id: string) {
    onSave(items.map((i) => (i.id === id ? { ...i, isCompleted: !i.isCompleted } : i)));
  }

  function addItem() {
    const text = newText.trim();
    if (!text) return;
    onSave([...items, { id: crypto.randomUUID(), title: text, isCompleted: false }]);
    setNewText("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function startEdit(item: ChecklistItem) {
    setEditState(startChecklistItemEdit(item, false));
  }

  function commitEdit() {
    const { updatedItems, nextState } = applyChecklistItemEdit(items, editState);
    if (updatedItems) onSave(updatedItems);
    setEditState(nextState);
  }

  function remove(id: string) {
    if (editState.editingItemId === id) setEditState(cancelChecklistItemEdit());
    onSave(items.filter((i) => i.id !== id));
  }

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("task.detail.checklist")}
        {items.length > 0 && (
          <span className="normal-case text-[11px] font-normal text-muted-foreground/80">
            {doneCount}/{items.length}
          </span>
        )}
      </h3>
      {items.length > 0 && (
        <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${(doneCount / items.length) * 100}%` }}
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        {items.map((item) => {
          const isEditing = editState.editingItemId === item.id;
          return (
            <div key={item.id} className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-accent/30">
              <Checkbox
                checked={item.isCompleted}
                onChange={() => toggle(item.id)}
                className="mt-0.5"
                disabled={isEditing}
              />
              {isEditing ? (
                <Input
                  autoFocus
                  value={editState.editingText}
                  onChange={(e) =>
                    setEditState({ ...editState, editingText: e.target.value })
                  }
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitEdit();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditState(cancelChecklistItemEdit());
                    }
                  }}
                  className="h-7 flex-1 text-sm"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => startEdit(item)}
                  className={`flex-1 text-left text-sm ${
                    item.isCompleted ? "text-muted-foreground line-through" : ""
                  }`}
                >
                  {item.title}
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(item.id)}
                className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                aria-label="Remove"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
        <div className="flex items-center gap-2 pt-1">
          <Plus className="h-4 w-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem();
              }
            }}
            placeholder={t("task.detail.addChecklistItem")}
            className="h-7 text-sm"
          />
        </div>
      </div>
    </div>
  );
}

function BlockerReasonField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (reason: string | null) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(task.blockerReason ?? "");

  useEffect(() => setValue(task.blockerReason ?? ""), [task.blockerReason]);

  function commit() {
    const trimmed = value.trim();
    onSave(trimmed.length > 0 ? trimmed : null);
  }

  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder={t("task.detail.blockerReasonPlaceholder")}
      className="mt-1 h-7 border-red-500/30 bg-transparent text-xs text-red-200"
    />
  );
}

function TaskCommentsThread({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const { data: comments = [] } = useComments(taskId);
  const create = useCreateComment();
  const del = useDeleteComment();
  const [text, setText] = useState("");

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ taskId, text: trimmed }, { onSuccess: () => setText("") });
  }

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("task.detail.comments")}
      </h3>
      <div className="flex flex-col gap-2">
        {comments.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("task.detail.noComments")}</p>
        ) : (
          comments.map((c) => (
            <div key={c.id} className="group rounded-md border border-border bg-muted/10 px-3 py-2 text-sm">
              <div className="flex items-start justify-between gap-2">
                <MarkdownViewer content={c.text} compact className="break-words" />
                <button
                  type="button"
                  onClick={() => del.mutate(c.id)}
                  className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                  aria-label={t("task.delete")}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="mt-1 text-[10px] text-muted-foreground">
                {new Date(c.createdAt).toLocaleString()}
              </div>
            </div>
          ))
        )}
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t("task.detail.addComment")}
          rows={2}
          className="text-sm"
        />
        <div className="flex justify-end">
          <Button size="sm" onClick={submit} disabled={!text.trim() || create.isPending}>
            {t("task.detail.post")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TaskAgentRunPanel({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: projectMembers = [] } = useProjectAgents(task.projectId);
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const run = useRunAgent();
  const stop = useStopAgentTask();
  const [error, setError] = useState<string | null>(null);

  const assignee = task.assigneeId ? agents.find((a) => a.id === task.assigneeId) : null;
  if (!assignee) return null;

  const cfg = assignee.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const inProject = !!task.projectId;
  const inTeam =
    !task.projectId ||
    projectMembers.some((m) => m.agentId === assignee.id);
  const runnableStatus = task.status === "next" || task.status === "waiting";
  const activeRun = agentTasks.find(
    (r) => r.status === "pending" || r.status === "running",
  );

  const canRun = isBound && inProject && inTeam && runnableStatus && !activeRun;
  const blockedReason = !isBound
    ? t("task.detail.run.notBound")
    : !inProject
      ? t("task.detail.run.noProject")
      : !inTeam
        ? t("task.detail.run.notInTeam")
        : !runnableStatus
          ? t("task.detail.run.statusGate")
          : activeRun
            ? t("task.detail.run.alreadyActive")
            : null;

  function handleRun() {
    setError(null);
    run.mutate(
      { agentId: assignee!.id, taskId: task.id },
      {
        onError: (err) => setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Bot className="h-3.5 w-3.5" />
        {t("task.detail.run.title")}
      </h3>
      <div className="space-y-2 rounded-md border border-border bg-muted/10 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">{assignee.name}</div>
            <div className="text-xs text-muted-foreground">
              {isBound ? `${cfg!.provider} · ${cfg!.model}` : t("settings.agent.unbound")}
            </div>
          </div>
          <Button
            size="sm"
            onClick={handleRun}
            disabled={!canRun || run.isPending}
            title={blockedReason ?? undefined}
          >
            {run.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {t("task.detail.run.cta")}
          </Button>
        </div>
        {blockedReason && (
          <p className="text-[11px] text-amber-400">{blockedReason}</p>
        )}
        {error && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
      {agentTasks.length > 0 && (
        <div className="mt-3 space-y-1">
          {agentTasks.map((row) => (
            <AgentTaskRowView key={row.id} row={row} stop={stop} />
          ))}
        </div>
      )}
    </div>
  );
}

function AgentTaskRowView({
  row,
  stop,
}: {
  row: AgentTaskRow;
  stop: ReturnType<typeof useStopAgentTask>;
}) {
  const { t } = useI18n();
  const openTerminal = useUiStore((s) => s.openAgentTerminal);
  const isActive = row.status === "pending" || row.status === "running";
  const statusColor =
    row.status === "running"
      ? "text-amber-400"
      : row.status === "pending"
        ? "text-blue-300"
        : row.status === "completed"
          ? "text-emerald-400"
          : row.status === "failed"
            ? "text-destructive"
            : "text-muted-foreground";

  return (
    <div className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-xs">
      <button
        type="button"
        onClick={() => openTerminal(row.id)}
        className="min-w-0 flex-1 space-y-1 text-left"
        title={t("terminal.open")}
      >
        <div className={`font-medium uppercase tracking-wide ${statusColor}`}>
          {row.status}
        </div>
        {row.summary && (
          <div className="text-foreground/90 line-clamp-2">{row.summary}</div>
        )}
        {row.error && <div className="text-destructive">{row.error}</div>}
        <div className="text-muted-foreground">
          {row.startedAt
            ? new Date(row.startedAt).toLocaleString()
            : new Date(row.createdAt).toLocaleString()}
        </div>
      </button>
      {isActive && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          title={t("task.detail.run.stop")}
          onClick={() => stop.mutate({ agentTaskId: row.id, taskId: row.taskId })}
          disabled={stop.isPending}
        >
          <Square className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}
