import { parseUTC } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useSkillSlashMenu } from "./skill-slash-menu";
import {
  useAddCardMember,
  useCard,
  useRemoveCardMember,
  useUpdateCard,
} from "@/hooks/use-cards";
import { useComments, useCreateComment } from "@/hooks/use-comments";
import {
  useCardLabels,
  useProjectLabels,
  useCreateLabel,
  useAddCardLabel,
  useRemoveCardLabel,
  useDeleteLabel,
  getLabelClasses,
} from "@/hooks/use-labels";
import { useProjectUsers } from "@/hooks/use-users";
import { useAgentTasks, useRunAgent } from "@/hooks/use-agents";
import { ContextMeter } from "@/components/agent/context-meter";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useUiStore } from "@/stores/ui";
import { useSession } from "@/lib/auth";
import {
  Bot,
  CheckCircle2,
  CircleDashed,
  Link2,
  Loader2,
  MessageSquare,
  Send,
  Tag,
  Terminal,
  Archive,
  UserPlus,
  Users,
  XCircle,
  CheckSquare,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChecklistItem } from "@liaoran/shared";
import {
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  getAgentTaskStatusLabelKey,
  getCardMemberPickerUsers,
  parseChecklist,
  serializeChecklist,
  shouldShowForceRunAction,
  shouldSkipDirectRunAfterForceRunPrep,
  shouldSubmitCardCommentShortcut,
  startChecklistItemEdit,
  syncChecklistItemEdit,
} from "./card-detail-modal.helpers";
import {
  BOARD_AGENT_STATUS_LABEL_KEYS,
  BOARD_STATUS_LABEL_KEYS,
  getBoardCardAgentStatus,
} from "./card-item.helpers";
import { useParams } from "react-router";

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(0)}K`;
  return String(count);
}

const WORKFLOW_STATUS_DOT: Record<string, string> = {
  draft: "bg-zinc-500",
  ready: "bg-blue-500",
  in_progress: "bg-amber-500",
  discussion: "bg-violet-500",
  blocked: "bg-red-500",
  done: "bg-green-500",
  drop: "bg-slate-500",
};

function CardChecklistEditor({
  card,
  updateCard,
  isLocked,
}: {
  card: { id: string; checklist?: string | null };
  updateCard: {
    mutate: (params: { cardId: string; checklist: string | null }) => void;
    isPending: boolean;
  };
  isLocked: boolean;
}) {
  const { t } = useI18n();
  const items = parseChecklist(card.checklist);
  const [newItemText, setNewItemText] = useState("");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const doneCount = items.filter((i) => i.done).length;
  const checklistLocked = isLocked || updateCard.isPending;

  useEffect(() => {
    const nextState = syncChecklistItemEdit(
      items,
      { editingItemId, editingText },
      checklistLocked,
    );
    if (
      nextState.editingItemId !== editingItemId ||
      nextState.editingText !== editingText
    ) {
      setEditingItemId(nextState.editingItemId);
      setEditingText(nextState.editingText);
    }
  }, [checklistLocked, editingItemId, editingText, items]);

  function save(updated: ChecklistItem[]) {
    updateCard.mutate({
      cardId: card.id,
      checklist: serializeChecklist(updated),
    });
  }

  function toggleItem(itemId: string) {
    save(items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)));
  }

  function addItem() {
    const text = newItemText.trim();
    if (!text) return;
    save([...items, { id: crypto.randomUUID(), text, done: false }]);
    setNewItemText("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function startEditing(item: ChecklistItem) {
    const nextState = startChecklistItemEdit(item, checklistLocked);
    setEditingItemId(nextState.editingItemId);
    setEditingText(nextState.editingText);
  }

  function cancelEditing() {
    const nextState = cancelChecklistItemEdit();
    setEditingItemId(nextState.editingItemId);
    setEditingText(nextState.editingText);
  }

  function saveEditing() {
    const { updatedItems, nextState } = applyChecklistItemEdit(items, {
      editingItemId,
      editingText,
    });
    if (updatedItems) {
      save(updatedItems);
    }
    setEditingItemId(nextState.editingItemId);
    setEditingText(nextState.editingText);
  }

  function removeItem(itemId: string) {
    if (editingItemId === itemId) {
      cancelEditing();
    }
    save(items.filter((i) => i.id !== itemId));
  }

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <CheckSquare className="h-4 w-4" />
        {t("board.checklist")}
        {items.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {doneCount}/{items.length}
          </span>
        )}
      </h3>

      {items.length > 0 && (
        <>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.04]">
            <div
              className="h-full rounded-full bg-[#10b981] transition-all duration-500"
              style={{ width: `${(doneCount / items.length) * 100}%` }}
            />
          </div>
          <div className="flex flex-col gap-0.5">
            {items.map((item) => {
              const isEditing = editingItemId === item.id;
              return (
                <div
                  key={item.id}
                  className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-white/[0.03]"
                >
                  <Checkbox
                    checked={item.done}
                    onChange={() => toggleItem(item.id)}
                    disabled={checklistLocked || isEditing}
                    className="mt-0.5"
                  />
                  {isEditing ? (
                    <div className="flex-1 space-y-2">
                      <Input
                        autoFocus
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            saveEditing();
                          }
                          if (e.key === "Escape") {
                            e.preventDefault();
                            cancelEditing();
                          }
                        }}
                        disabled={checklistLocked}
                        className="h-8 text-sm"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={saveEditing}
                          disabled={!editingText.trim() || checklistLocked}
                        >
                          {t("board.save")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={cancelEditing}
                          disabled={checklistLocked}
                        >
                          {t("board.cancel")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`flex-1 text-left text-sm ${item.done ? "text-muted-foreground" : ""}`}
                        onClick={() => startEditing(item)}
                        disabled={checklistLocked}
                      >
                        {item.text}
                      </button>
                      {!checklistLocked && (
                        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                            onClick={() => startEditing(item)}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="rounded p-0.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-400"
                            onClick={() => removeItem(item.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {!checklistLocked && (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={newItemText}
            onChange={(e) => setNewItemText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addItem();
            }}
            placeholder={t("board.addChecklistItem")}
            className="flex-1 rounded-md border border-border bg-transparent px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring/30"
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={addItem}
            disabled={!newItemText.trim()}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

function AgentTaskStatus({ cardId }: { cardId: string }) {
  const { t, locale } = useI18n();
  const { data: tasks = [] } = useAgentTasks(cardId);

  if (tasks.length === 0) return null;

  return (
    <>
      <Separator />
      <div className="min-w-0">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Bot className="h-4 w-4" />
          {t("board.agentActivity")}
        </h3>
        <div className="space-y-2">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex items-center gap-3 overflow-hidden rounded-md border border-border bg-background px-3 py-2"
            >
              {task.status === "pending" && (
                <CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              {task.status === "running" && (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
              )}
              {task.status === "completed" && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-green-500" />
              )}
              {task.status === "failed" && (
                <XCircle className="h-4 w-4 shrink-0 text-destructive" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      task.status === "running"
                        ? "default"
                        : task.status === "completed"
                          ? "secondary"
                          : task.status === "failed"
                            ? "destructive"
                            : "outline"
                    }
                    className="text-xs"
                  >
                    {t(getAgentTaskStatusLabelKey(task.status))}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {task.startedAt
                      ? `${t("board.started")} ${parseUTC(task.startedAt).toLocaleString(locale)}`
                      : `${t("board.queuedAt")} ${parseUTC(task.createdAt).toLocaleString(locale)}`}
                  </span>
                </div>
                {task.summary && (
                  <p className="mt-1 text-xs text-foreground">{task.summary}</p>
                )}
                {task.error && (
                  <p className="mt-1 text-xs text-destructive">{task.error}</p>
                )}
                {(task.turnCount ?? 0) > 0 && (
                  <div className="mt-1 flex items-center gap-2">
                    <p className="text-xs text-muted-foreground">
                      {task.turnCount} {task.turnCount === 1 ? t("board.turnSingular") : t("board.turnPlural")}
                      {" · "}
                      {formatTokens((task.totalInputTokens ?? 0) + (task.totalOutputTokens ?? 0))} {t("board.tokens")}
                      {(task.totalCost ?? 0) > 0 && ` · ${task.totalCost!.toFixed(4)}`}
                    </p>
                    <ContextMeter
                      usedTokens={(task.totalInputTokens ?? 0) + (task.totalOutputTokens ?? 0)}
                      maxTokens={task.contextWindow ?? 0}
                    />
                  </div>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                className="shrink-0"
                onClick={() => {
                  useAgentLogStore.getState().openTerminal(task.id);
                }}
                title={t("board.openTerminal")}
              >
                <Terminal className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function LabelEditor({ cardId, projectId }: { cardId: string; projectId: string }) {
  const { t } = useI18n();
  const { data: cardLabels = [] } = useCardLabels(cardId);
  const { data: projectLabels = [] } = useProjectLabels(projectId);
  const createLabel = useCreateLabel(projectId);
  const addLabel = useAddCardLabel(cardId);
  const removeLabel = useRemoveCardLabel(cardId);
  const deleteLabel = useDeleteLabel(projectId);
  const [input, setInput] = useState("");
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);

  const availableLabels = projectLabels.filter(
    (pl) => !cardLabels.some((cl) => cl.id === pl.id)
  );
  const filtered = input
    ? availableLabels.filter((l) => l.name.toLowerCase().includes(input.toLowerCase()))
    : availableLabels;

  useEffect(() => {
    setInput("");
    setLabelPickerOpen(false);
  }, [cardId]);

  async function handleAdd(labelId: string) {
    await addLabel.mutateAsync({ labelId });
    setInput("");
    setLabelPickerOpen(true);
  }

  async function handleCreate() {
    const trimmedInput = input.trim();
    if (!trimmedInput) return;
    const label = await createLabel.mutateAsync({ name: trimmedInput });
    await addLabel.mutateAsync({ labelId: label.id });
    setInput("");
    setLabelPickerOpen(true);
  }

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Tag className="h-4 w-4" />
        {t("board.labels")}
      </h3>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {cardLabels.map((label) => {
          const colors = getLabelClasses(label.color);
          return (
            <span
              key={label.id}
              className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${colors.bg} ${colors.text}`}
              onClick={() => removeLabel.mutate(label.id)}
            >
              {label.name} ×
            </span>
          );
        })}
      </div>
      <Popover open={labelPickerOpen} onOpenChange={setLabelPickerOpen}>
        <PopoverAnchor asChild>
          <div>
            <Input
              placeholder={t("board.addLabel")}
              value={input}
              onFocus={() => setLabelPickerOpen(true)}
              onClick={() => setLabelPickerOpen(true)}
              onChange={(e) => {
                setInput(e.target.value);
                setLabelPickerOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setLabelPickerOpen(false);
                  return;
                }
                if (e.key === "Enter" && input.trim()) {
                  e.preventDefault();
                  const exact = availableLabels.find(
                    (l) => l.name.toLowerCase() === input.trim().toLowerCase()
                  );
                  if (exact) {
                    void handleAdd(exact.id);
                  } else {
                    void handleCreate();
                  }
                }
              }}
              className="h-8 text-sm"
            />
          </div>
        </PopoverAnchor>
        {filtered.length > 0 && (
          <PopoverContent
            portalled={false}
            align="start"
            className="w-[var(--radix-popover-trigger-width)] p-1"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            {filtered.slice(0, 8).map((label) => {
              const colors = getLabelClasses(label.color);
              return (
                <div
                  key={label.id}
                  className="group/row flex items-center rounded hover:bg-accent"
                >
                  <button
                    type="button"
                    onClick={() => void handleAdd(label.id)}
                    className="flex flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
                  >
                    <span className={`h-2.5 w-2.5 rounded-full ${colors.bg.replace('/20', '')}`} />
                    {label.name}
                  </button>
                  <button
                    type="button"
                    title={t("board.deleteLabel")}
                    className="mr-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/20 hover:text-destructive group-hover/row:opacity-100 focus:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`${t("board.deleteLabelConfirmPrefix")}${label.name}${t("board.deleteLabelConfirmSuffix")}`)) {
                        deleteLabel.mutate(label.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </PopoverContent>
        )}
      </Popover>
    </div>
  );
}

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function DependencyChip({ cardId }: { cardId: string }) {
  const { t } = useI18n();
  const { data: card } = useCard(cardId);
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const statusDot: Record<string, string> = {
    draft: "bg-zinc-500",
    ready: "bg-blue-500",
    in_progress: "bg-amber-500",
    discussion: "bg-violet-500",
    blocked: "bg-red-500",
    done: "bg-green-500",
    drop: "bg-slate-500",
  };

  return (
    <button
      onClick={() => openCardDetail(cardId)}
      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs transition-colors hover:bg-accent"
      title={card?.status ? t(BOARD_STATUS_LABEL_KEYS[card.status] ?? "board.status.draft") : undefined}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${statusDot[card?.status ?? "draft"] ?? "bg-zinc-500"}`} />
      <span className="max-w-[150px] truncate">{card?.name ?? cardId.slice(0, 8)}</span>
    </button>
  );
}

function CardDependencies({ card }: { card: { blockedBy?: string | null; blocks?: string | null } }) {
  const { t } = useI18n();
  const blockedBy = parseJsonArray(card.blockedBy);
  const blocks = parseJsonArray(card.blocks);

  if (blockedBy.length === 0 && blocks.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        <Link2 className="h-3.5 w-3.5" />
        {t("board.dependencies")}
      </h3>
      {blockedBy.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-orange-400">{t("board.blockedBy")} ({blockedBy.length})</p>
          <div className="flex flex-wrap gap-1.5">
            {blockedBy.map((id) => <DependencyChip key={id} cardId={id} />)}
          </div>
        </div>
      )}
      {blocks.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-blue-400">{t("board.blocks")} ({blocks.length})</p>
          <div className="flex flex-wrap gap-1.5">
            {blocks.map((id) => <DependencyChip key={id} cardId={id} />)}
          </div>
        </div>
      )}
    </div>
  );
}

export function CardDetailModal() {
  const { projectId } = useParams();
  const { t, locale } = useI18n();
  const { data: session } = useSession();
  const cardDetailId = useUiStore((s) => s.cardDetailId);
  const closeCardDetail = useUiStore((s) => s.closeCardDetail);
  const markCardRead = useUiStore((s) => s.markCardRead);
  const { data: card } = useCard(cardDetailId ?? "");
  const { data: tasks = [] } = useAgentTasks(cardDetailId ?? "");
  const { data: comments = [] } = useComments(cardDetailId ?? "");
  const { data: allUsers = [] } = useProjectUsers(projectId ?? "");
  const updateCard = useUpdateCard();
  const createComment = useCreateComment();
  const addMember = useAddCardMember();
  const removeMember = useRemoveCardMember();
  const runAgent = useRunAgent();

  const [description, setDescription] = useState("");
  const [editingDesc, setEditingDesc] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [commentText, setCommentText] = useState("");
  const [forceRunError, setForceRunError] = useState("");
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setEditingDesc(false);
    setDescription("");
    setEditingName(false);
    setNameValue("");
    setCommentText("");
    setForceRunError("");
  }, [cardDetailId]);

  useEffect(() => {
    if (!cardDetailId || !session?.user?.id || comments.length === 0) return;
    const latestComment = comments[0];
    markCardRead(session.user.id, cardDetailId, new Date(latestComment.createdAt).toISOString());
  }, [cardDetailId, comments, markCardRead, session?.user?.id]);

  // Derive the comment input's assignee bot before the null-card guard so
  // useSkillSlashMenu fires on every render (Rules of Hooks).
  const slashAgentId = (() => {
    if (!card) return null;
    const assigned = card.assigneeId
      ? allUsers.find((u) => u.id === card.assigneeId && !!(u as { isBot?: number }).isBot)
      : undefined;
    if (assigned) return assigned.id;
    const botOnCard = allUsers.find(
      (u) => card.memberIds.includes(u.id) && !!(u as { isBot?: number }).isBot,
    );
    return botOnCard?.id ?? null;
  })();

  const { menu: skillSlashMenu, onKeyDown: onSkillSlashKeyDown } = useSkillSlashMenu({
    agentId: slashAgentId,
    projectId: projectId ?? undefined,
    value: commentText,
    onChange: setCommentText,
    inputRef: commentInputRef,
  });

  if (!card) {
    return (
      <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="sr-only">{t("board.loadingCardTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-muted-foreground">{t("board.loading")}</p>
        </DialogContent>
      </Dialog>
    );
  }

  const runningTask = tasks.find((task) => task.status === "running");
  const pendingTask = tasks.find((task) => task.status === "pending");
  const activeTask = runningTask ?? pendingTask;
  const latestTask = tasks.reduce<typeof tasks[number] | null>((latest, task) => {
    if (!latest) return task;
    const latestAt = new Date(latest.startedAt ?? latest.createdAt).getTime();
    const taskAt = new Date(task.startedAt ?? task.createdAt).getTime();
    return taskAt > latestAt ? task : latest;
  }, null);
  const isLocked = Boolean(runningTask);
  const staleInProgress = card.status === "in_progress" && !runningTask;
  const agentStatus = getBoardCardAgentStatus({
    isAgentPending: Boolean(pendingTask),
    isAgentRunning: Boolean(runningTask),
  });
  const agentStatusLabelKey = agentStatus ? BOARD_AGENT_STATUS_LABEL_KEYS[agentStatus] : null;
  const members = allUsers.filter((u) => card.memberIds.includes(u.id));
  const memberPickerUsers = getCardMemberPickerUsers({
    users: allUsers,
    sessionUserId: session?.user?.id,
  });
  const nonMembers = memberPickerUsers.filter((u) => !card.memberIds.includes(u.id));
  const assignedBot =
    card.assigneeId
      ? allUsers.find((u) => u.id === card.assigneeId && !!(u as { isBot?: number }).isBot)
      : undefined;
  const botMember = members.find((u) => !!(u as { isBot?: number }).isBot);
  const runnableAgent = assignedBot ?? botMember;
  const showForceRunAction = shouldShowForceRunAction({
    cardStatus: card.status,
    blockedBy: card.blockedBy,
    hasRunnableAgent: Boolean(runnableAgent),
    isLocked,
    staleInProgress,
  });

  async function handleSaveDescription() {
    await updateCard.mutateAsync({
      cardId: card.id,
      description: description || null,
    });
    setEditingDesc(false);
  }

  async function submitComment() {
    if (!commentText.trim()) return;
    await createComment.mutateAsync({
      cardId: card.id,
      text: commentText.trim(),
    });
    setCommentText("");
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    await submitComment();
  }

  function handleCommentKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !shouldSubmitCardCommentShortcut({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
      })
    ) {
      return;
    }

    e.preventDefault();
    if (!commentText.trim() || createComment.isPending) return;
    void submitComment();
  }

  async function handleForceRun() {
    if (!runnableAgent || !showForceRunAction) return;
    setForceRunError("");
    try {
      if (activeTask) {
        setForceRunError(
          activeTask.status === "running"
            ? t("board.forceRunAlreadyRunning")
            : t("board.forceRunAlreadyQueued")
        );
        return;
      }

      const shouldSkipDirectRun = shouldSkipDirectRunAfterForceRunPrep({
        cardStatus: card.status,
        currentAssigneeId: card.assigneeId,
        runnableAgentId: runnableAgent.id,
      });

      if (card.assigneeId !== runnableAgent.id) {
        await updateCard.mutateAsync({
          cardId: card.id,
          assigneeId: runnableAgent.id,
        });
      }
      if (card.status === "in_progress") {
        await updateCard.mutateAsync({
          cardId: card.id,
          status: "ready",
        });
      }

      if (shouldSkipDirectRun) {
        return;
      }

      await runAgent.mutateAsync({ agentId: runnableAgent.id, cardId: card.id });
    } catch (error) {
      setForceRunError(error instanceof Error ? error.message : String(error));
    }
  }

  const forceRunTitle = runnableAgent
    ? (card.assigneeId === runnableAgent.id
        ? t("board.forceRunAssigned")
        : t("board.forceRunAssignAndRun")).replace("{agent}", runnableAgent.name)
    : "";

  return (
    <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
      <DialogContent
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex max-h-[90vh] max-w-[calc(100%-1rem)] flex-col overflow-hidden p-4 sm:max-w-4xl sm:p-6 xl:max-w-5xl"
      >
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>
            {editingName ? (
              <input
                autoFocus
                className="w-full border-b border-primary bg-transparent text-lg font-semibold outline-none"
                value={nameValue}
                onChange={(e) => setNameValue(e.target.value)}
                onBlur={() => {
                  const trimmed = nameValue.trim();
                  if (trimmed && trimmed !== card.name) {
                    updateCard.mutate({ cardId: card.id, name: trimmed });
                  }
                  setEditingName(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") {
                    setEditingName(false);
                  }
                }}
              />
            ) : (
              <span
                className="cursor-pointer transition-colors hover:text-primary"
                onDoubleClick={() => { setNameValue(card.name); setEditingName(true); }}
                title={t("board.doubleClickToRename")}
              >
                {card.name}
              </span>
            )}
          </DialogTitle>
          <div className="mt-1 flex items-center gap-2">
            <Select
              value={card.status ?? "draft"}
              onValueChange={(status) => {
                updateCard.mutate({ cardId: card.id, status: status as "draft" | "ready" | "in_progress" | "discussion" | "blocked" | "done" | "drop" });
              }}
              disabled={isLocked}
            >
              <SelectTrigger className="h-7 w-[160px]">
                <span className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${WORKFLOW_STATUS_DOT[card.status] ?? "bg-zinc-500"}`} />
                  {t(BOARD_STATUS_LABEL_KEYS[card.status] ?? "board.status.draft")}
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-zinc-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.draft)}
                  </span>
                </SelectItem>
                <SelectItem value="ready">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-blue-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.ready)}
                  </span>
                </SelectItem>
                <SelectItem value="in_progress">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.in_progress)}
                  </span>
                </SelectItem>
                <SelectItem value="discussion">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-violet-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.discussion)}
                  </span>
                </SelectItem>
                <SelectItem value="blocked">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-red-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.blocked)}
                  </span>
                </SelectItem>
                <SelectItem value="done">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-green-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.done)}
                  </span>
                </SelectItem>
                <SelectItem value="drop">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-slate-500" />
                    {t(BOARD_STATUS_LABEL_KEYS.drop)}
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
            {agentStatusLabelKey && (
              <Badge
                variant={agentStatus === "running" ? "default" : "outline"}
                className="text-xs"
              >
                {t(agentStatusLabelKey)}
              </Badge>
            )}
          </div>
        </DialogHeader>

        {card.status === "blocked" && (
          <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
            <XCircle className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">{t("board.blocked")}</span>
              {card.blockerReason && <span className="ml-1">— {card.blockerReason}</span>}
            </div>
          </div>
        )}

        {card.status === "discussion" && (
          <div className="flex items-center gap-2 rounded-md border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-300">
            <MessageSquare className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">{t("board.status.discussion")}</span>
              <span className="ml-1">— {t("board.discussionHelp")}</span>
            </div>
          </div>
        )}

        {staleInProgress && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
            <XCircle className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">{t("board.displayState.needs_review")}</span>
              <span className="ml-1">
                — {t("board.noRunningTask")}
                {latestTask?.status === "failed" && latestTask.error
                  ? ` ${t("board.lastFailure")} ${latestTask.error}`
                  : ` ${t("board.changeStatusOrRunAgain")}`}
              </span>
            </div>
          </div>
        )}

        {showForceRunAction && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-primary">{forceRunTitle}</p>
                <p className="text-xs text-muted-foreground">
                  {staleInProgress
                    ? t("board.forceRunRecoverHint")
                    : t("board.forceRunHint")}
                </p>
                {forceRunError && (
                  <p className="mt-1 text-xs text-destructive">{forceRunError}</p>
                )}
              </div>
              <Button
                size="sm"
                onClick={handleForceRun}
                disabled={runAgent.isPending || updateCard.isPending}
              >
                {runAgent.isPending || updateCard.isPending ? t("board.starting") : t("board.run")}
              </Button>
            </div>
          )}

        {isLocked && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("board.agentWorkingLock")}
          </div>
        )}

        {!isLocked && pendingTask && (
          <div className="flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-sm text-blue-300">
            <Loader2 className="h-4 w-4 shrink-0" />
            {t("board.agentQueuedHint")}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden pr-1">
          <CardDependencies card={card} />

          <div className="min-w-0 space-y-2">
            <h3 className="text-sm font-medium">{t("board.description")}</h3>
            {editingDesc ? (
              <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-3 sm:p-4">
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("board.addDescription")}
                  rows={8}
                  className="min-h-[180px]"
                />
                <div className="flex gap-2">
                  <Button size="sm" onClick={handleSaveDescription}>
                    {t("board.save")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditingDesc(false)}
                  >
                    {t("board.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <div
                className="rounded-md border border-border bg-muted/20 p-3 text-sm text-muted-foreground transition-colors hover:bg-accent/60 sm:p-4"
                onClick={() => {
                  if (isLocked) return;
                  setDescription(card.description ?? "");
                  setEditingDesc(true);
                }}
              >
                {card.description ? (
                  <div>
                    <MarkdownViewer
                      content={card.description}
                      className="break-words text-sm"
                    />
                  </div>
                ) : (
                  <p>{isLocked ? t("board.noDescription") : t("board.addDescription")}</p>
                )}
              </div>
            )}
          </div>

          <CardChecklistEditor card={card} updateCard={updateCard} isLocked={isLocked} />

          <Separator />

          <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
              <Users className="h-4 w-4" />
              {t("board.members")}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {members.map((user) => {
                const isBot = !!(user as { isBot?: number }).isBot;
                return (
                  <Badge
                    key={user.id}
                    variant="secondary"
                    className={isLocked ? "" : "cursor-pointer"}
                    onClick={() => {
                      if (isLocked) return;
                      removeMember.mutate({
                        cardId: card.id,
                        userId: user.id,
                      });
                    }}
                  >
                    {isBot && <Bot className="mr-1 h-3 w-3" />}
                    {user.name} &times;
                  </Badge>
                );
              })}
              {!isLocked && nonMembers.length > 0 && (
                <Select
                  value=""
                  onValueChange={(userId) => {
                    addMember.mutate({
                      cardId: card.id,
                      userId,
                    });
                  }}
                >
                  <SelectTrigger className="h-8 w-[160px]">
                    <UserPlus className="h-3 w-3" />
                    <SelectValue placeholder={t("board.addMember")} />
                  </SelectTrigger>
                  <SelectContent>
                    {nonMembers.map((user) => {
                      const isBot = !!(user as { isBot?: number }).isBot;
                      return (
                        <SelectItem key={user.id} value={user.id}>
                          <span className="flex items-center gap-1.5">
                            {isBot && <Bot className="h-3 w-3 text-primary" />}
                            {user.name}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <Separator />

          <LabelEditor cardId={card.id} projectId={projectId ?? ""} />
          <AgentTaskStatus cardId={card.id} />

          <Separator />

          <div className="min-w-0 space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <MessageSquare className="h-4 w-4" />
              {t("board.comments")}
              <Badge variant="secondary" className="ml-1 text-[10px]">
                {comments.length}
              </Badge>
            </div>
            <form
              onSubmit={handleAddComment}
              className="rounded-xl border border-border/80 bg-muted/30 p-3 shadow-sm transition-colors focus-within:border-primary/60 focus-within:bg-background focus-within:shadow-[0_0_0_1px_rgba(113,112,255,0.18)]"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground/80">
                  {t("board.replyHere")}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t("board.cardCommentShortcutHint")}
                </p>
              </div>
              <div className="relative">
                <Textarea
                  ref={commentInputRef}
                  variant="composer"
                  placeholder={t("board.writeComment")}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    onSkillSlashKeyDown(e);
                    if (!e.defaultPrevented) handleCommentKeyDown(e);
                  }}
                  rows={3}
                  className="min-h-[96px] resize-y"
                />
                {skillSlashMenu}
              </div>
              <div className="mt-3 flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={createComment.isPending || !commentText.trim()}
                  className="min-w-24"
                >
                  <Send className="h-4 w-4" />
                  {createComment.isPending ? t("board.sending") : t("board.send")}
                </Button>
              </div>
            </form>
            <div className="min-w-0 rounded-lg border border-border bg-muted/10 p-3 sm:p-4">
              <div className="space-y-3">
                {comments.map((comment) => {
                  const author = allUsers.find((u) => u.id === comment.userId);
                  const isBot = !!(author as { isBot?: number } | undefined)?.isBot;
                  return (
                    <div
                      key={comment.id}
                      className={`flex gap-2 rounded-md p-2 sm:p-3 ${isBot ? "border border-primary/20 bg-primary/5" : "bg-background/70"}`}
                    >
                      <Avatar className="h-6 w-6 shrink-0">
                        <AvatarFallback className={`text-xs ${isBot ? "bg-primary/20 text-primary" : ""}`}>
                          {isBot ? <Bot className="h-3 w-3" /> : (author?.name?.[0] ?? "?")}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">
                            {author?.name ?? t("board.unknown")}
                          </span>
                          {isBot && (
                            <Badge variant="outline" className="px-1 py-0 text-[10px]">
                              {t("board.bot")}
                            </Badge>
                          )}
                          {comment.agentTaskId && (
                            <button
                              type="button"
                              className="text-[10px] text-primary hover:underline"
                              title={t("board.openAgentLog")}
                              aria-label={t("board.openAgentLog")}
                              onClick={() => useAgentLogStore.getState().openTerminal(comment.agentTaskId!)}
                            >
                              {t("board.log")}
                            </button>
                          )}
                          <span className="text-xs text-muted-foreground">
                            {parseUTC(comment.createdAt).toLocaleString(locale)}
                          </span>
                        </div>
                        <MarkdownViewer
                          content={comment.text}
                          compact
                          className="break-words text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {comments.length === 0 && (
                  <p className="text-sm text-muted-foreground">{t("board.noComments")}</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <Separator className="shrink-0" />

        <div className="flex shrink-0 justify-end gap-2 pt-1">
          {card.archivedAt ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                updateCard.mutate({ cardId: card.id, archived: false });
              }}
            >
              {t("board.unarchive")}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                updateCard.mutate({ cardId: card.id, archived: true });
                closeCardDetail();
              }}
              disabled={isLocked}
            >
              <Archive className="mr-2 h-4 w-4" />
              {t("board.archive")}
            </Button>
          )}
        </div>
        <p className="mt-2 select-all font-mono text-[10px] text-muted-foreground/40">{card.id}</p>
      </DialogContent>
    </Dialog>
  );
}
