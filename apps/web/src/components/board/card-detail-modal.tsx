import Markdown from "react-markdown";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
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
  getLabelClasses,
} from "@/hooks/use-labels";
import { useProjectUsers } from "@/hooks/use-users";
import { useAgentTasks, useAgentTaskLogs, useRunAgent, type AgentStepLog } from "@/hooks/use-agents";
import { ContextMeter } from "@/components/agent/ContextMeter";
import { DiffView, FileContentView } from "@/components/agent/DiffView";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useUiStore } from "@/stores/ui";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Link2,
  Loader2,
  MessageSquare,
  Tag,
  Terminal,
  Archive,
  UserPlus,
  Users,
  Wrench,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(0)}K`;
  return String(count);
}

interface ToolGroup {
  type: "group";
  tools: Array<{ call: AgentStepLog; result?: AgentStepLog }>;
  startTime: string;
  endTime: string;
}
type GroupedStep = AgentStepLog | ToolGroup;

function groupStepLogs(logs: AgentStepLog[]): GroupedStep[] {
  const result: GroupedStep[] = [];
  let currentGroup: ToolGroup | null = null;

  function flushGroup() {
    if (!currentGroup) return;
    if (currentGroup.tools.length >= 2) {
      result.push(currentGroup);
    } else {
      // Ungroup single tool pairs back into individual entries
      for (const pair of currentGroup.tools) {
        result.push(pair.call);
        if (pair.result) result.push(pair.result);
      }
    }
    currentGroup = null;
  }

  let i = 0;
  while (i < logs.length) {
    const log = logs[i];

    if (log.type === "tool_call") {
      // Check if the next entry is a matching tool_result
      const next = logs[i + 1];
      if (next && next.type === "tool_result" && next.toolName === log.toolName) {
        // Paired tool call + result
        if (!currentGroup) {
          currentGroup = {
            type: "group",
            tools: [],
            startTime: log.timestamp,
            endTime: next.timestamp,
          };
        }
        currentGroup.tools.push({ call: log, result: next });
        currentGroup.endTime = next.timestamp;
        i += 2;
        continue;
      } else {
        // Standalone tool_call with no matching result — breaks the group
        flushGroup();
        result.push(log);
        i++;
        continue;
      }
    }

    // text or error or standalone tool_result — breaks any active group
    flushGroup();
    result.push(log);
    i++;
  }

  flushGroup();
  return result;
}

function ToolGroupEntry({ group }: { group: ToolGroup }) {
  const [expanded, setExpanded] = useState(false);
  const [expandedTool, setExpandedTool] = useState<number | null>(null);

  const startFmt = new Date(group.startTime).toLocaleTimeString();
  const endFmt = new Date(group.endTime).toLocaleTimeString();
  const timeRange = startFmt === endFmt ? startFmt : `${startFmt} – ${endFmt}`;

  return (
    <div className="py-1 text-xs">
      <div
        className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-accent"
        onClick={() => setExpanded(!expanded)}
      >
        <Wrench className="h-3 w-3 text-muted-foreground" />
        <span className="font-medium text-foreground">
          Used {group.tools.length} tools
        </span>
        <span className="text-muted-foreground">{timeRange}</span>
        {expanded ? (
          <ChevronDown className="ml-auto h-3 w-3 text-muted-foreground" />
        ) : (
          <ChevronRight className="ml-auto h-3 w-3 text-muted-foreground" />
        )}
      </div>
      {expanded && (
        <div className="ml-4 mt-1 space-y-0 border-l border-border pl-3">
          {group.tools.map((pair, idx) => {
            const argsStr = pair.call.args ? JSON.stringify(pair.call.args) : "";
            const preview = argsStr.length > 60 ? argsStr.slice(0, 60) + "..." : argsStr;
            const isExpanded = expandedTool === idx;
            const hasDetails = argsStr.length > 60 || (pair.result?.result?.length ?? 0) > 0;

            return (
              <div key={idx} className="py-0.5">
                <div
                  className={`flex items-center gap-1.5 ${hasDetails ? "cursor-pointer" : ""}`}
                  onClick={() => hasDetails && setExpandedTool(isExpanded ? null : idx)}
                >
                  <CheckCircle2 className="h-3 w-3 shrink-0 text-green-500" />
                  <code className="font-mono text-primary">{pair.call.toolName}</code>
                  <span className="truncate text-muted-foreground">{preview}</span>
                  {hasDetails && (
                    isExpanded
                      ? <ChevronDown className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" />
                      : <ChevronRight className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" />
                  )}
                </div>
                {isExpanded && (
                  <div className="mt-1 space-y-1">
                    {argsStr.length > 60 && (
                      <pre className="max-h-32 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-muted-foreground">
                        {JSON.stringify(pair.call.args, null, 2)}
                      </pre>
                    )}
                    {pair.result?.result && (
                      <pre className="max-h-32 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap">
                        {pair.result.result}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StepLogEntry({ log }: { log: AgentStepLog }) {
  const [expanded, setExpanded] = useState(false);

  if (log.type === "text") {
    return (
      <div className="flex gap-2 py-1 text-xs">
        <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
        <span className="text-foreground">{log.text}</span>
      </div>
    );
  }

  if (log.type === "error") {
    return (
      <div className="flex gap-2 py-1 text-xs">
        <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
        <span className="text-destructive">{log.text}</span>
      </div>
    );
  }

  if (log.type === "tool_call") {
    const argsStr = log.args ? JSON.stringify(log.args) : "";
    const isLong = argsStr.length > 100;

    // Render DiffView for file_edit tool calls
    const fileEditPath = log.args?.path;
    const fileEditOldString = log.args?.old_string;
    const fileEditNewString = log.args?.new_string;
    const hasFileEditDiffArgs =
      typeof fileEditPath === "string" &&
      typeof fileEditOldString === "string" &&
      typeof fileEditNewString === "string";

    if (log.toolName === "file_edit" && hasFileEditDiffArgs) {
      return (
        <div className="py-1 text-xs">
          <div
            className="flex cursor-pointer items-center gap-1"
            onClick={() => setExpanded(!expanded)}
          >
            <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
            <Terminal className="h-3 w-3 text-primary" />
            <code className="font-mono text-primary">file_edit</code>
            <span className="text-muted-foreground truncate">{fileEditPath}</span>
            {expanded ? <ChevronDown className="ml-auto h-3 w-3" /> : <ChevronRight className="ml-auto h-3 w-3" />}
          </div>
          {expanded && (
            <div className="mt-1">
              <DiffView filePath={fileEditPath} oldText={fileEditOldString} newText={fileEditNewString} />
            </div>
          )}
        </div>
      );
    }

    // Render FileContentView for file_write tool calls
    if (log.toolName === "file_write" && log.args?.path && log.args?.content) {
      return (
        <div className="py-1 text-xs">
          <div
            className="flex cursor-pointer items-center gap-1"
            onClick={() => setExpanded(!expanded)}
          >
            <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
            <Terminal className="h-3 w-3 text-primary" />
            <code className="font-mono text-primary">file_write</code>
            <span className="text-muted-foreground truncate">{String(log.args.path)}</span>
            {expanded ? <ChevronDown className="ml-auto h-3 w-3" /> : <ChevronRight className="ml-auto h-3 w-3" />}
          </div>
          {expanded && (
            <div className="mt-1">
              <FileContentView filePath={String(log.args.path)} content={String(log.args.content)} />
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="py-1 text-xs">
        <div
          className="flex cursor-pointer items-center gap-1"
          onClick={() => isLong && setExpanded(!expanded)}
        >
          <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
          <Terminal className="h-3 w-3 text-primary" />
          <code className="font-mono text-primary">{log.toolName}</code>
          {!isLong && <span className="text-muted-foreground truncate">{argsStr.slice(0, 100)}</span>}
          {isLong && (expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />)}
        </div>
        {isLong && expanded && (
          <pre className="mt-1 max-h-32 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-muted-foreground">
            {JSON.stringify(log.args, null, 2)}
          </pre>
        )}
      </div>
    );
  }

  if (log.type === "tool_result") {
    const isLong = (log.result?.length ?? 0) > 80;
    return (
      <div className="py-1 text-xs">
        <div
          className="flex cursor-pointer items-center gap-1"
          onClick={() => isLong && setExpanded(!expanded)}
        >
          <span className="shrink-0 text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</span>
          <span className="text-green-500">→</span>
          <code className="font-mono text-muted-foreground">{log.toolName}</code>
          {!isLong && <span className="text-muted-foreground truncate">{log.result?.slice(0, 80)}</span>}
          {isLong && (expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />)}
        </div>
        {isLong && expanded && (
          <pre className="mt-1 max-h-32 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap">
            {log.result}
          </pre>
        )}
      </div>
    );
  }

  return null;
}

function TaskLogs({ taskId }: { taskId: string }) {
  const { data } = useAgentTaskLogs(taskId);
  const liveLogs = useAgentLogStore((s) => s.logs[taskId]);
  const stored = data?.logs ?? [];
  const live = liveLogs ?? [];
  const logs = stored.length >= live.length ? stored : live;

  const grouped = groupStepLogs(logs);

  if (grouped.length === 0) {
    return <p className="py-2 text-xs text-muted-foreground">No logs yet...</p>;
  }

  return (
    <div>
      <div className="space-y-0 py-1">
        {grouped.map((entry, i) =>
          entry.type === "group" ? (
            <ToolGroupEntry key={i} group={entry} />
          ) : (
            <StepLogEntry key={i} log={entry} />
          )
        )}
      </div>
    </div>
  );
}

function AgentTaskStatus({ cardId }: { cardId: string }) {
  const { data: tasks = [] } = useAgentTasks(cardId);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  if (tasks.length === 0) return null;

  return (
    <>
      <Separator />
      <div className="min-w-0">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Bot className="h-4 w-4" />
          Agent Activity
        </h3>
        <div className="space-y-2">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="rounded-md border border-border bg-background overflow-hidden"
            >
              <div
                className="flex cursor-pointer items-center gap-3 px-3 py-2"
                onClick={() => setExpandedTaskId(expandedTaskId === task.id ? null : task.id)}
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
                <div className="flex-1 min-w-0">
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
                      {task.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {task.startedAt
                        ? `Started ${new Date(task.startedAt).toLocaleString()}`
                        : `Queued ${new Date(task.createdAt).toLocaleString()}`}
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
                        {task.turnCount} turn{task.turnCount !== 1 ? "s" : ""}
                        {" · "}
                        {formatTokens((task.totalInputTokens ?? 0) + (task.totalOutputTokens ?? 0))} tokens
                        {(task.totalCost ?? 0) > 0 && ` · $${task.totalCost!.toFixed(4)}`}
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
                  onClick={(e) => {
                    e.stopPropagation();
                    useAgentLogStore.getState().openTerminal(task.id);
                  }}
                  title="Open terminal"
                >
                  <Terminal className="h-3 w-3" />
                </Button>
                {expandedTaskId === task.id ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
              </div>
              {expandedTaskId === task.id && (
                <div className="border-t border-border px-3 py-1">
                  <TaskLogs taskId={task.id} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function LabelEditor({ cardId, projectId }: { cardId: string; projectId: string }) {
  const { data: cardLabels = [] } = useCardLabels(cardId);
  const { data: projectLabels = [] } = useProjectLabels(projectId);
  const createLabel = useCreateLabel(projectId);
  const addLabel = useAddCardLabel(cardId);
  const removeLabel = useRemoveCardLabel(cardId);
  const [input, setInput] = useState("");

  const availableLabels = projectLabels.filter(
    (pl) => !cardLabels.some((cl) => cl.id === pl.id)
  );
  const filtered = input
    ? availableLabels.filter((l) => l.name.toLowerCase().includes(input.toLowerCase()))
    : availableLabels;

  async function handleAdd(labelId: string) {
    await addLabel.mutateAsync({ labelId });
    setInput("");
  }

  async function handleCreate() {
    if (!input.trim()) return;
    const label = await createLabel.mutateAsync({ name: input.trim() });
    await addLabel.mutateAsync({ labelId: label.id });
    setInput("");
  }

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Tag className="h-4 w-4" />
        Labels
      </h3>
      {/* Current labels */}
      <div className="flex flex-wrap gap-1.5 mb-2">
        {cardLabels.map((label) => {
          const colors = getLabelClasses(label.color);
          return (
            <span
              key={label.id}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium cursor-pointer ${colors.bg} ${colors.text}`}
              onClick={() => removeLabel.mutate(label.id)}
            >
              {label.name} ×
            </span>
          );
        })}
      </div>
      {/* Add label input */}
      <div className="relative">
        <Input
          placeholder="Add label..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && input.trim()) {
              e.preventDefault();
              const exact = availableLabels.find(
                (l) => l.name.toLowerCase() === input.toLowerCase()
              );
              if (exact) {
                handleAdd(exact.id);
              } else {
                handleCreate();
              }
            }
          }}
          className="h-8 text-sm"
        />
        {/* Autocomplete dropdown */}
        {input && filtered.length > 0 && (
          <div className="absolute z-10 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-md">
            {filtered.slice(0, 8).map((label) => {
              const colors = getLabelClasses(label.color);
              return (
                <button
                  key={label.id}
                  onClick={() => handleAdd(label.id)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent"
                >
                  <span className={`h-2.5 w-2.5 rounded-full ${colors.bg.replace('/20', '')}`} />
                  {label.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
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
  const { data: card } = useCard(cardId);
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const statusDot: Record<string, string> = {
    draft: "bg-zinc-500", ready: "bg-blue-500", in_progress: "bg-amber-500",
    discussion: "bg-violet-500", blocked: "bg-red-500", done: "bg-green-500",
  };

  return (
    <button
      onClick={() => openCardDetail(cardId)}
      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs hover:bg-accent transition-colors"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${statusDot[card?.status ?? "draft"] ?? "bg-zinc-500"}`} />
      <span className="max-w-[150px] truncate">{card?.name ?? cardId.slice(0, 8)}</span>
    </button>
  );
}

function CardDependencies({ card }: { card: { blockedBy?: string | null; blocks?: string | null } }) {
  const blockedBy = parseJsonArray(card.blockedBy);
  const blocks = parseJsonArray(card.blocks);

  if (blockedBy.length === 0 && blocks.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        <Link2 className="h-3.5 w-3.5" />
        Dependencies
      </h3>
      {blockedBy.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-orange-400">Blocked by ({blockedBy.length})</p>
          <div className="flex flex-wrap gap-1.5">
            {blockedBy.map((id) => <DependencyChip key={id} cardId={id} />)}
          </div>
        </div>
      )}
      {blocks.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-blue-400">Blocks ({blocks.length})</p>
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
  const cardDetailId = useUiStore((s) => s.cardDetailId);
  const closeCardDetail = useUiStore((s) => s.closeCardDetail);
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

  if (!card) {
    return (
      <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="sr-only">Loading card</DialogTitle>
          </DialogHeader>
          <p className="text-muted-foreground">Loading...</p>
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
  const members = allUsers.filter((u) => card.memberIds.includes(u.id));
  const nonMembers = allUsers.filter((u) => !card.memberIds.includes(u.id));
  const assignedBot =
    card.assigneeId
      ? allUsers.find((u) => u.id === card.assigneeId && !!(u as { isBot?: number }).isBot)
      : undefined;
  const botMember = members.find((u) => !!(u as { isBot?: number }).isBot);
  const runnableAgent = assignedBot ?? botMember;

  async function handleSaveDescription() {
    await updateCard.mutateAsync({
      cardId: card!.id,
      description: description || null,
    });
    setEditingDesc(false);
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    await createComment.mutateAsync({
      cardId: card!.id,
      text: commentText.trim(),
    });
    setCommentText("");
  }

  async function handleForceRun() {
    if (!runnableAgent) return;
    setForceRunError("");
    try {
      if (activeTask) {
        setForceRunError(
          activeTask.status === "running"
            ? "This card already has a running agent task."
            : "This card is already queued for the agent."
        );
        return;
      }

      // Ensure card is assigned to the agent
      if (card.assigneeId !== runnableAgent.id) {
        await updateCard.mutateAsync({
          cardId: card.id,
          assigneeId: runnableAgent.id,
        });
      }
      // Reset to ready if in_progress so agent can pick it up
      if (card.status === "in_progress") {
        await updateCard.mutateAsync({
          cardId: card.id,
          status: "ready",
        });
      }

      await runAgent.mutateAsync({ agentId: runnableAgent.id, cardId: card.id });
    } catch (error) {
      setForceRunError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
      <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            {editingName ? (
              <input
                autoFocus
                className="w-full bg-transparent text-lg font-semibold outline-none border-b border-primary"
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
                  if (e.key === "Escape") { setEditingName(false); }
                }}
              />
            ) : (
              <span
                className="cursor-pointer hover:text-primary transition-colors"
                onDoubleClick={() => { setNameValue(card.name); setEditingName(true); }}
                title="Double-click to rename"
              >
                {card.name}
              </span>
            )}
          </DialogTitle>
          <div className="flex items-center gap-2 mt-1">
            <Select
              value={card.status ?? "draft"}
              onValueChange={(status) => {
                updateCard.mutate({ cardId: card!.id, status: status as "draft" | "ready" | "in_progress" | "discussion" | "blocked" | "done" });
              }}
              disabled={isLocked}
            >
              <SelectTrigger className="h-7 w-[160px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-zinc-500" />
                    Draft
                  </span>
                </SelectItem>
                <SelectItem value="ready">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-blue-500" />
                    Ready
                  </span>
                </SelectItem>
                <SelectItem value="in_progress">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    In Progress
                  </span>
                </SelectItem>
                <SelectItem value="discussion">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-violet-500" />
                    Discussion
                  </span>
                </SelectItem>
                <SelectItem value="blocked">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-red-500" />
                    Blocked
                  </span>
                </SelectItem>
                <SelectItem value="done">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-green-500" />
                    Done
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </DialogHeader>

        {card.status === "blocked" && (
          <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
            <XCircle className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">Blocked</span>
              {card.blockerReason && <span className="ml-1">— {card.blockerReason}</span>}
            </div>
          </div>
        )}

        {card.status === "discussion" && (
          <div className="flex items-center gap-2 rounded-md border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-300">
            <MessageSquare className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">In discussion</span>
              <span className="ml-1">— awaiting reassessment or agreement on next steps</span>
            </div>
          </div>
        )}

        {staleInProgress && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
            <XCircle className="h-4 w-4 shrink-0" />
            <div>
              <span className="font-medium">This card is stuck in progress</span>
              <span className="ml-1">
                — there is no running agent task for it now.
                {latestTask?.status === "failed" && latestTask.error
                  ? ` Last failure: ${latestTask.error}`
                  : " You can change the status or force the agent to run again."}
              </span>
            </div>
          </div>
        )}

        {!isLocked &&
          runnableAgent &&
          (card.status === "ready" || card.status === "discussion" || staleInProgress) && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-primary">
                  {card.assigneeId === runnableAgent.id
                    ? `Force ${runnableAgent.name} to run this card`
                    : `Assign ${runnableAgent.name} and force run`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {staleInProgress
                    ? "This will first recover the card back to ready, then queue the assigned bot again."
                    : "Use this when you want the assigned bot to start immediately instead of waiting for the normal trigger path."}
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
                {runAgent.isPending || updateCard.isPending ? "Starting..." : "Run"}
              </Button>
            </div>
          )}

        {isLocked && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Agent is actively working on this card. Editing is disabled until the running task completes.
          </div>
        )}

        {!isLocked && pendingTask && (
          <div className="flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-sm text-blue-300">
            <Loader2 className="h-4 w-4 shrink-0" />
            This card already has a queued agent task. It should start shortly.
          </div>
        )}

        <div className="flex-1 overflow-y-auto overflow-x-hidden space-y-4 pr-1">
        {/* Dependencies */}
        <CardDependencies card={card} />

        {/* Description */}
        <div>
          <h3 className="mb-2 text-sm font-medium">Description</h3>
          {editingDesc ? (
            <div className="flex flex-col gap-2">
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add a description..."
                rows={4}
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={handleSaveDescription}>
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditingDesc(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div
              className="cursor-pointer rounded-md p-2 text-sm text-muted-foreground hover:bg-accent"
              onClick={() => {
                if (isLocked) return;
                setDescription(card.description ?? "");
                setEditingDesc(true);
              }}
            >
              {card.description ? (
                <Markdown className="prose prose-sm dark:prose-invert max-w-none [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:rounded-md [&_code]:text-xs [&_a]:text-primary [&_a]:underline">
                  {card.description}
                </Markdown>
              ) : (
                <p>{isLocked ? "(no description)" : "Click to add description..."}</p>
              )}
            </div>
          )}
        </div>

        <Separator />

        {/* Members */}
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Users className="h-4 w-4" />
            Members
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
                      cardId: card!.id,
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
                    cardId: card!.id,
                    userId,
                  });
                }}
              >
                <SelectTrigger className="h-8 w-[160px]">
                  <UserPlus className="h-3 w-3" />
                  <SelectValue placeholder="Add member" />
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

        {/* Labels */}
        <LabelEditor cardId={card.id} projectId={projectId ?? ""} />

        {/* Agent Activity */}
        <AgentTaskStatus cardId={card.id} />

        <Separator />

        {/* Comments */}
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
            <MessageSquare className="h-4 w-4" />
            Comments
          </h3>
          <form onSubmit={handleAddComment} className="mb-4 flex gap-2">
            <Input
              placeholder="Write a comment..."
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={createComment.isPending}>
              Send
            </Button>
          </form>
          <div>
            <div className="space-y-3">
              {comments.map((comment) => {
                const author = allUsers.find((u) => u.id === comment.userId);
                const isBot = !!(author as { isBot?: number } | undefined)?.isBot;
                return (
                  <div
                    key={comment.id}
                    className={`flex gap-2 ${isBot ? "rounded-md border border-primary/20 bg-primary/5 p-2" : ""}`}
                  >
                    <Avatar className="h-6 w-6">
                      <AvatarFallback className={`text-xs ${isBot ? "bg-primary/20 text-primary" : ""}`}>
                        {isBot ? <Bot className="h-3 w-3" /> : (author?.name?.[0] ?? "?")}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">
                          {author?.name ?? "Unknown"}
                        </span>
                        {isBot && (
                          <Badge variant="outline" className="text-[10px] px-1 py-0">
                            bot
                          </Badge>
                        )}
                        {comment.agentTaskId && (
                          <button
                            className="text-[10px] text-primary hover:underline"
                            onClick={() => useAgentLogStore.getState().openTerminal(comment.agentTaskId!)}
                          >
                            Thought
                          </button>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {new Date(comment.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <Markdown className="prose prose-sm dark:prose-invert max-w-none text-sm [&_pre]:bg-muted [&_pre]:p-2 [&_pre]:rounded-md [&_pre]:text-xs [&_code]:text-xs [&_a]:text-primary [&_a]:underline [&_p]:my-1">
                        {comment.text}
                      </Markdown>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        </div>

        <Separator className="shrink-0" />

        {/* Actions — always visible at bottom */}
        <div className="flex shrink-0 justify-end gap-2 pt-1">
          {card.archivedAt ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                updateCard.mutate({ cardId: card!.id, archived: false });
              }}
            >
              Unarchive
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                updateCard.mutate({ cardId: card!.id, archived: true });
                closeCardDetail();
              }}
              disabled={isLocked}
            >
              <Archive className="mr-2 h-4 w-4" />
              Archive
            </Button>
          )}
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground/40 select-all font-mono">{card?.id}</p>
      </DialogContent>
    </Dialog>
  );
}
