import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBoards } from "@/hooks/use-boards";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bot, Loader2, Send, Terminal, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";

// ─── Types ────────────────────────────────────────────────

interface TextMessage {
  type: "text";
  role: "user" | "assistant";
  content: string;
}

interface ToolCallMessage {
  type: "tool_call";
  toolName: string;
  args: Record<string, unknown>;
}

interface ToolResultMessage {
  type: "tool_result";
  toolName: string;
  result: string;
}

type ChatEntry = TextMessage | ToolCallMessage | ToolResultMessage;

// ─── Components ───────────────────────────────────────────

function formatArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([key, value]) => {
      const str = typeof value === "string" ? value : JSON.stringify(value);
      if (str.length > 200) return `${key}="${str.slice(0, 80)}..." (${str.length} chars)`;
      return str.includes(" ") || str.includes("\n") ? `${key}="${str}"` : str;
    })
    .join(" ") || "(no args)";
}

function ToolCallBlock({ entry }: { entry: ToolCallMessage }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="select-none text-green-500">$</span>
      <span className="text-blue-400">{entry.toolName}</span>
      <span className="text-green-300 break-all">{formatArgs(entry.args)}</span>
    </div>
  );
}

function ToolResultBlock({ entry }: { entry: ToolResultMessage }) {
  const isError = entry.result.startsWith("ERROR:");
  const [expanded, setExpanded] = useState(false);
  const isLong = entry.result.length > 300;
  const display = isLong && !expanded ? entry.result.slice(0, 300) + "..." : entry.result;

  return (
    <div>
      <pre
        className={`whitespace-pre-wrap break-all ${isError ? "text-red-400" : "text-zinc-400"} ${isLong ? "cursor-pointer" : ""}`}
        onClick={() => isLong && setExpanded(!expanded)}
      >
        {display}
      </pre>
      {isLong && !expanded && (
        <span className="text-xs text-zinc-600">(click to expand)</span>
      )}
    </div>
  );
}

function EntryView({ entry }: { entry: ChatEntry }) {
  if (entry.type === "tool_call" || entry.type === "tool_result") {
    return null; // rendered in ToolGroup
  }

  if (entry.type === "text" && entry.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[75%] items-start gap-2">
          <div className="rounded-lg rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground">
            <p className="whitespace-pre-wrap text-sm">{entry.content}</p>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/20">
            <User className="h-4 w-4 text-primary" />
          </div>
        </div>
      </div>
    );
  }

  // assistant text
  return (
    <div className="flex justify-start">
      <div className="flex max-w-[75%] items-start gap-2">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-card">
          <Bot className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="rounded-lg rounded-bl-sm border border-border bg-card px-4 py-2.5">
          <p className="whitespace-pre-wrap text-sm text-card-foreground">
            {entry.content}
            {entry.content === "" && (
              <span className="inline-block animate-pulse text-muted-foreground">...</span>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Groups consecutive tool_call + tool_result entries into a terminal block */
function renderEntries(entries: ChatEntry[]) {
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < entries.length) {
    const entry = entries[i];

    if (entry.type === "tool_call" || entry.type === "tool_result") {
      // Collect consecutive tool entries into one terminal block
      const toolEntries: ChatEntry[] = [];
      while (i < entries.length && (entries[i].type === "tool_call" || entries[i].type === "tool_result")) {
        toolEntries.push(entries[i]);
        i++;
      }

      elements.push(
        <div key={`tools-${i}`} className="flex justify-start">
          <div className="flex max-w-[85%] items-start gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-[#0c0c14]">
              <Terminal className="h-4 w-4 text-green-500" />
            </div>
            <div className="flex-1 rounded-lg border border-zinc-800 bg-[#0c0c14] px-4 py-3 font-mono text-[13px] leading-[1.6]">
              {toolEntries.map((te, j) => (
                <div key={j}>
                  {te.type === "tool_call" && <ToolCallBlock entry={te} />}
                  {te.type === "tool_result" && <ToolResultBlock entry={te} />}
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    } else {
      elements.push(<EntryView key={i} entry={entry} />);
      i++;
    }
  }

  return elements;
}

// ─── SSE Parser ───────────────────────────────────────────

/** Parse a single SSE event and return updated entries */
function handleSSEEvent(
  eventType: string,
  data: string,
  entries: ChatEntry[],
): ChatEntry[] {
  const updated = [...entries];

  try {
    const parsed = JSON.parse(data);

    switch (eventType) {
      case "text": {
        updated.push({ type: "text", role: "assistant", content: parsed.content });
        break;
      }
      case "tool_call": {
        updated.push({ type: "tool_call", toolName: parsed.toolName, args: parsed.args ?? {} });
        break;
      }
      case "tool_result": {
        updated.push({
          type: "tool_result",
          toolName: parsed.toolName,
          result: typeof parsed.result === "string" ? parsed.result : JSON.stringify(parsed.result),
        });
        break;
      }
      case "text_delta": {
        // Streaming: append delta to last assistant text entry, or create one
        const lastEntry = updated[updated.length - 1];
        if (lastEntry && lastEntry.type === "text" && lastEntry.role === "assistant") {
          updated[updated.length - 1] = {
            ...lastEntry,
            content: lastEntry.content + parsed.content,
          };
        } else {
          updated.push({ type: "text", role: "assistant", content: parsed.content });
        }
        break;
      }
      case "error": {
        updated.push({ type: "text", role: "assistant", content: `Error: ${parsed.message}` });
        break;
      }
    }
  } catch {
    // Ignore parse errors
  }

  return updated;
}

/** Parse SSE text buffer into events */
function parseSSEBuffer(buffer: string): { events: Array<{ event: string; data: string }>; remaining: string } {
  const events: Array<{ event: string; data: string }> = [];
  const blocks = buffer.split("\n\n");
  const remaining = blocks.pop() ?? ""; // Last incomplete block

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = "message";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data = line.slice(6);
    }
    if (data) events.push({ event, data });
  }

  return { events, remaining };
}

// ─── Page ─────────────────────────────────────────────────

export default function ChatPage() {
  const { projectId, agentId } = useParams();
  const { data: agents = [] } = useProjectAgents(projectId ?? "");
  const agent = agents.find((assignment) => assignment.agentId === agentId)?.agent;
  const { data: projectBoards } = useBoards(projectId ?? "");
  const queryClient = useQueryClient();

  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Join the first board room so we receive WS updates from agent tool calls
  const firstBoardId = projectBoards?.[0]?.id;
  useEffect(() => {
    if (firstBoardId) {
      joinBoard(firstBoardId);
      return () => leaveBoard(firstBoardId);
    }
  }, [firstBoardId]);
  const sseBuffer = useRef("");

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    userScrolledUp.current = el.scrollHeight - el.scrollTop - el.clientHeight > 50;
  }, []);

  useEffect(() => {
    if (!userScrolledUp.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries]);

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming || !projectId || !agentId) return;

    const userEntry: ChatEntry = { type: "text", role: "user", content: text };
    setEntries((prev) => [...prev, userEntry]);
    setInput("");
    setIsStreaming(true);
    sseBuffer.current = "";

    // Build message history for the API (only text messages)
    const history = [...entries, userEntry]
      .filter((e): e is TextMessage => e.type === "text")
      .map((e) => ({ role: e.role, content: e.content }));

    try {
      const response = await fetch(
        `/api/chat/${projectId}/${agentId}/message`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ messages: history }),
        },
      );

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer.current += decoder.decode(value, { stream: true });

        // Parse complete SSE events
        const { events, remaining } = parseSSEBuffer(sseBuffer.current);
        sseBuffer.current = remaining;

        for (const evt of events) {
          if (evt.event === "done") continue;
          setEntries((prev) => handleSSEEvent(evt.event, evt.data, prev));
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to send message";
      setEntries((prev) => [...prev, { type: "text", role: "assistant", content: `Error: ${msg}` }]);
    } finally {
      setIsStreaming(false);
      inputRef.current?.focus();
      // Refresh all data in case agent modified cards/lists/boards/projects
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    }
  }, [input, isStreaming, entries, projectId, agentId, queryClient]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Header */}
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3">
        <Link to={`/projects/${projectId}`}>
          <Button variant="ghost" size="sm" className="gap-1.5">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
        </Link>
        <div className="h-5 w-px bg-border" />
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-primary/70" />
          <span className="font-medium">{agent?.name ?? "Agent"}</span>
          {agent?.botConfig?.model && (
            <Badge variant="outline" className="font-mono text-xs">
              {agent.botConfig.model}
            </Badge>
          )}
        </div>
        {isStreaming && (
          <Badge variant="default" className="ml-auto gap-1 font-mono text-[10px]">
            <Loader2 className="h-3 w-3 animate-spin" />
            Thinking...
          </Badge>
        )}
      </div>

      {/* Messages area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-6"
      >
        {entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center">
            <Bot className="mb-4 h-12 w-12 text-muted-foreground/40" />
            <p className="text-lg font-medium text-muted-foreground">
              Start a conversation
            </p>
            <p className="mt-1 text-sm text-muted-foreground/60">
              Send a message to {agent?.name ?? "the agent"}. It can run commands, edit files, and manage the board.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {renderEntries(entries)}
          </div>
        )}
      </div>

      {/* Input bar */}
      <div className="shrink-0 border-t border-border bg-card px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <Input
            ref={inputRef}
            placeholder={`Message ${agent?.name ?? "agent"}...`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isStreaming}
            autoFocus
            className="flex-1"
          />
          <Button
            onClick={sendMessage}
            disabled={isStreaming || !input.trim()}
            size="icon"
          >
            {isStreaming ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
