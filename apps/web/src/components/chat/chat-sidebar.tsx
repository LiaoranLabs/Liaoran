import Markdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  CHAT_SIDEBAR_DEFAULT_WIDTH,
  useChatStore,
  type ChatEntry,
  type TextMessage,
} from "@/stores/chat";
import { useBoards } from "@/hooks/use-boards";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, ChevronLeft, ChevronRight, GripVertical, Loader2, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import {
  getChatSidebarDisplayWidth,
  getResizedChatSidebarWidth,
} from "./chat-sidebar.helpers";

const EMPTY_ENTRIES: ChatEntry[] = [];

// ─── SSE helpers ──────────────────────────────────────────

function handleSSEEvent(eventType: string, data: string, entries: ChatEntry[]): ChatEntry[] {
  const updated = [...entries];
  try {
    const parsed = JSON.parse(data);
    switch (eventType) {
      case "text":
        updated.push({ type: "text", role: "assistant", content: parsed.content });
        break;
      case "tool_call":
        updated.push({ type: "tool_call", toolName: parsed.toolName, args: parsed.args ?? {} });
        break;
      case "tool_result":
        updated.push({
          type: "tool_result",
          toolName: parsed.toolName,
          result: typeof parsed.result === "string" ? parsed.result : JSON.stringify(parsed.result),
        });
        break;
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
      case "error":
        updated.push({ type: "text", role: "assistant", content: `Error: ${parsed.message}` });
        break;
    }
  } catch { /* ignore */ }
  return updated;
}

function parseSSEBuffer(buffer: string) {
  const events: Array<{ event: string; data: string }> = [];
  const blocks = buffer.split("\n\n");
  const remaining = blocks.pop() ?? "";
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

function formatArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([key, value]) => {
      const str = typeof value === "string" ? value : JSON.stringify(value);
      if (str.length > 120) return `${key}="${str.slice(0, 60)}..."`;
      return str.includes(" ") ? `${key}="${str}"` : str;
    })
    .join(" ") || "(no args)";
}

// ─── Entry rendering ──────────────────────────────────────

function ToolResultView({ result, isError }: { result: string; isError: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = result.length > 300;
  const display = isLong && !expanded ? result.slice(0, 300) : result;

  return (
    <div>
      <pre
        className={`rounded bg-[#0c0c14] px-2 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all ${isError ? "text-red-400" : "text-zinc-400"} ${isLong ? "cursor-pointer" : ""}`}
        onClick={() => isLong && setExpanded(!expanded)}
      >
        {display}{isLong && !expanded && "..."}
      </pre>
      {isLong && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="mt-0.5 text-[10px] text-muted-foreground hover:text-foreground"
        >
          {expanded ? "Show less" : "Show full output"}
        </button>
      )}
    </div>
  );
}

function EntryView({ entry }: { entry: ChatEntry }) {
  if (entry.type === "tool_call") {
    return (
      <div className="rounded bg-[#0c0c14] px-2 py-1.5 font-mono text-[11px] leading-relaxed">
        <span className="text-green-500">$ </span>
        <span className="text-blue-400">{entry.toolName}</span>{" "}
        <span className="text-green-300 break-all">{formatArgs(entry.args)}</span>
      </div>
    );
  }
  if (entry.type === "tool_result") {
    const isError = entry.result.startsWith("ERROR:");
    return <ToolResultView result={entry.result} isError={isError} />;
  }
  if (entry.type === "text" && entry.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-lg rounded-br-sm bg-primary px-2.5 py-1.5 text-[12px] text-primary-foreground">
          {entry.content}
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] rounded-lg rounded-bl-sm border border-border bg-card px-2.5 py-1.5 text-[12px]">
        {entry.content ? (
          <Markdown className="prose prose-sm dark:prose-invert max-w-none text-[12px] leading-relaxed [&_pre]:bg-muted [&_pre]:p-2 [&_pre]:rounded-md [&_pre]:text-[11px] [&_code]:text-[11px] [&_a]:text-primary [&_a]:underline [&_p]:my-1 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_h1]:text-sm [&_h2]:text-xs [&_h3]:text-xs [&_blockquote]:text-[11px] [&_blockquote]:border-primary/30">
            {entry.content}
          </Markdown>
        ) : (
          <span className="animate-pulse text-muted-foreground">...</span>
        )}
      </div>
    </div>
  );
}

// ─── Chat content ─────────────────────────────────────────

function ChatContent({ projectId, agentId, agentName }: { projectId: string; agentId: string; agentName: string }) {
  const queryClient = useQueryClient();
  const { boardId: routeBoardId } = useParams();
  const { data: boards } = useBoards(projectId);
  const firstBoardId = boards?.[0]?.id;
  const currentBoardId = routeBoardId || firstBoardId;

  const sessionKey = `${projectId}:${agentId}`;
  const entries = useChatStore((s) => s.sessions[sessionKey]?.entries) ?? EMPTY_ENTRIES;
  const storeSetEntries = useChatStore((s) => s.setEntries);

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sseBuffer = useRef("");

  useEffect(() => {
    if (firstBoardId) {
      joinBoard(firstBoardId);
      return () => leaveBoard(firstBoardId);
    }
  }, [firstBoardId]);

  // When the board changes, inject a context-switch notice into the conversation
  const prevBoardId = useRef(currentBoardId);
  useEffect(() => {
    if (!currentBoardId || currentBoardId === prevBoardId.current) return;
    prevBoardId.current = currentBoardId;
    const boardName = boards?.find((b) => b.id === currentBoardId)?.name;
    if (boardName && entries.length > 0) {
      storeSetEntries(projectId, agentId, [
        ...entries,
        { type: "text", role: "user", content: `[Switched to board: ${boardName}]` },
      ]);
    }
  }, [currentBoardId, boards, entries, storeSetEntries, projectId, agentId]);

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
    if (!text || isStreaming) return;

    const userEntry: ChatEntry = { type: "text", role: "user", content: text };
    storeSetEntries(projectId, agentId, [...entries, userEntry]);
    setInput("");
    setIsStreaming(true);
    sseBuffer.current = "";

    const history = [...entries, userEntry]
      .filter((e): e is TextMessage => e.type === "text")
      .map((e) => ({ role: e.role, content: e.content }));

    try {
      const response = await fetch(`/api/chat/${projectId}/${agentId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ messages: history, boardId: currentBoardId }),
      });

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
        const { events, remaining } = parseSSEBuffer(sseBuffer.current);
        sseBuffer.current = remaining;
        for (const evt of events) {
          if (evt.event === "done") continue;
          const current = useChatStore.getState().getEntries(projectId, agentId);
          storeSetEntries(projectId, agentId, handleSSEEvent(evt.event, evt.data, current));
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to send";
      const current = useChatStore.getState().getEntries(projectId, agentId);
      storeSetEntries(projectId, agentId, [...current, { type: "text", role: "assistant", content: `Error: ${msg}` }]);
    } finally {
      setIsStreaming(false);
      inputRef.current?.focus();
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    }
  }, [input, isStreaming, entries, projectId, agentId, queryClient, storeSetEntries, currentBoardId]);

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 py-3"
      >
        {entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <Bot className="mb-2 h-6 w-6 text-muted-foreground/30" />
            <p className="text-xs text-muted-foreground">
              Send a message to {agentName}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {entries.map((entry, i) => (
              <EntryView key={i} entry={entry} />
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Input
            ref={inputRef}
            placeholder={`Message...`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }}
            disabled={isStreaming}
            autoFocus
            className="h-8 flex-1 text-xs"
          />
          <Button onClick={sendMessage} disabled={isStreaming || !input.trim()} size="icon-xs">
            {isStreaming ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
          </Button>
        </div>
      </div>
    </>
  );
}

// ─── Right Sidebar ────────────────────────────────────────

export function ChatSidebar() {
  const { projectId: routeProjectId } = useParams();
  const activeChat = useChatStore((s) => s.activeChat);
  const closeChat = useChatStore((s) => s.closeChat);
  const sidebarMode = useChatStore((s) => s.sidebarMode);
  const sidebarWidth = useChatStore((s) => s.sidebarWidth);
  const toggleSidebar = useChatStore((s) => s.toggleSidebar);
  const setSidebarWidth = useChatStore((s) => s.setSidebarWidth);

  const resizeState = useRef<{ startX: number; startWidth: number } | null>(null);
  const [isResizing, setIsResizing] = useState(false);

  const isCollapsed = sidebarMode === "collapsed";
  const displayWidth = getChatSidebarDisplayWidth(sidebarMode, sidebarWidth);

  // Auto-close chat when navigating to a different project
  useEffect(() => {
    if (activeChat && routeProjectId && routeProjectId !== activeChat.projectId) {
      closeChat();
    }
  }, [routeProjectId, activeChat, closeChat]);

  useEffect(() => {
    if (!isResizing) return;

    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handlePointerMove = (event: PointerEvent) => {
      if (!resizeState.current) return;
      const deltaX = event.clientX - resizeState.current.startX;
      setSidebarWidth(getResizedChatSidebarWidth(resizeState.current.startWidth, deltaX));
    };

    const stopResizing = () => {
      resizeState.current = null;
      setIsResizing(false);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);

    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };
  }, [isResizing, setSidebarWidth]);

  if (!activeChat) return null;

  return (
    <aside
      className={cn(
        "relative flex shrink-0 flex-col border-l border-border bg-background",
        isResizing ? "select-none transition-none" : "transition-[width] duration-150 ease-out",
      )}
      style={{ width: displayWidth }}
    >
      {!isCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat sidebar"
          className="absolute inset-y-0 left-0 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center"
          onDoubleClick={() => setSidebarWidth(CHAT_SIDEBAR_DEFAULT_WIDTH)}
          onPointerDown={(event) => {
            event.preventDefault();
            resizeState.current = { startX: event.clientX, startWidth: sidebarWidth };
            setIsResizing(true);
          }}
        >
          <span className="h-10 w-px rounded-full bg-border/80" />
        </div>
      )}

      <div
        className={cn(
          "shrink-0 border-border",
          isCollapsed
            ? "flex h-full flex-col items-center gap-3 px-2 py-3"
            : "flex items-center justify-between border-b px-3 py-2 pl-4",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            isCollapsed && "flex-col gap-3",
          )}
          title={activeChat.agentName}
        >
          <Bot className="h-4 w-4 shrink-0 text-primary" />
          {!isCollapsed && <span className="truncate text-sm font-medium">{activeChat.agentName}</span>}
        </div>

        <div className={cn("flex items-center gap-1", isCollapsed && "flex-col")}>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={toggleSidebar}
            aria-label={isCollapsed ? "Expand chat sidebar" : "Collapse chat sidebar"}
            title={isCollapsed ? "Expand chat" : "Collapse chat"}
          >
            {isCollapsed ? <ChevronLeft className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={closeChat} aria-label="Close chat" title="Close chat">
            <X className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {!isCollapsed ? (
        <ChatContent
          projectId={activeChat.projectId}
          agentId={activeChat.agentId}
          agentName={activeChat.agentName}
        />
      ) : (
        <div className="flex flex-1 items-start justify-center px-2 pt-1">
          <GripVertical className="h-4 w-4 text-muted-foreground/40" />
        </div>
      )}
    </aside>
  );
}
