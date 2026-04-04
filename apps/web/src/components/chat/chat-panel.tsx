import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useChatStore, type ChatEntry, type TextMessage } from "@/stores/chat";
import { useBoards } from "@/hooks/use-boards";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

// Types imported from store
const EMPTY_ENTRIES: ChatEntry[] = [];

// ─── SSE Parser ───────────────────────────────────────────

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

// ─── Components ───────────────────────────────────────────

function formatArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([key, value]) => {
      const str = typeof value === "string" ? value : JSON.stringify(value);
      if (str.length > 200) return `${key}="${str.slice(0, 80)}..."`;
      return str.includes(" ") ? `${key}="${str}"` : str;
    })
    .join(" ") || "(no args)";
}

function EntryView({ entry }: { entry: ChatEntry }) {
  if (entry.type === "tool_call") {
    return (
      <div className="my-1 rounded bg-[#0c0c14] px-3 py-2 font-mono text-xs">
        <span className="text-green-500">$ </span>
        <span className="text-blue-400">{entry.toolName}</span>{" "}
        <span className="text-green-300">{formatArgs(entry.args)}</span>
      </div>
    );
  }
  if (entry.type === "tool_result") {
    const isError = entry.result.startsWith("ERROR:");
    return (
      <pre className={`my-1 rounded bg-[#0c0c14] px-3 py-2 font-mono text-xs whitespace-pre-wrap ${isError ? "text-red-400" : "text-zinc-400"}`}>
        {entry.result.length > 300 ? entry.result.slice(0, 300) + "..." : entry.result}
      </pre>
    );
  }
  if (entry.type === "text" && entry.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-xs text-primary-foreground">
          {entry.content}
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-start">
      <div className="max-w-[80%] rounded-lg rounded-bl-sm border border-border bg-card px-3 py-2 text-xs">
        {entry.content || <span className="animate-pulse text-muted-foreground">...</span>}
      </div>
    </div>
  );
}

// ─── Chat Content ─────────────────────────────────────────

function ChatContent({ projectId, agentId, agentName }: { projectId: string; agentId: string; agentName: string }) {
  const queryClient = useQueryClient();
  const { data: boards } = useBoards(projectId);
  const firstBoardId = boards?.[0]?.id;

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
        body: JSON.stringify({ messages: history }),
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
  }, [input, isStreaming, entries, projectId, agentId, queryClient]);

  return (
    <>
      <SheetHeader className="shrink-0 px-4 pt-4 pb-3 border-b border-border">
        <SheetTitle className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-primary" />
          <span className="text-sm">{agentName}</span>
          {isStreaming && (
            <Badge variant="default" className="ml-auto gap-1 font-mono text-[10px]">
              <Loader2 className="h-3 w-3 animate-spin" />
              Thinking
            </Badge>
          )}
        </SheetTitle>
      </SheetHeader>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-3"
      >
        {entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <Bot className="mb-3 h-8 w-8 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">Send a message to {agentName}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {entries.map((entry, i) => (
              <EntryView key={i} entry={entry} />
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Input
            ref={inputRef}
            placeholder={`Message ${agentName}...`}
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
            className="flex-1 text-sm"
          />
          <Button onClick={sendMessage} disabled={isStreaming || !input.trim()} size="icon-sm">
            {isStreaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </>
  );
}

// ─── Global Panel ─────────────────────────────────────────

export function GlobalChatPanel() {
  const activeChat = useChatStore((s) => s.activeChat);
  const closeChat = useChatStore((s) => s.closeChat);

  return (
    <Sheet open={!!activeChat} onOpenChange={(open) => { if (!open) closeChat(); }} modal={false}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-lg p-0 flex flex-col shadow-2xl"
        aria-describedby={undefined}
        onInteractOutside={(e) => e.preventDefault()}
        onFocusOutside={(e) => e.preventDefault()}
      >
        {activeChat ? (
          <ChatContent
            projectId={activeChat.projectId}
            agentId={activeChat.agentId}
            agentName={activeChat.agentName}
          />
        ) : (
          <SheetHeader className="sr-only">
            <SheetTitle>Agent Chat</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}
