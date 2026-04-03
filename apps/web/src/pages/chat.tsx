import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAgents } from "@/hooks/use-agents";
import { ArrowLeft, Bot, Loader2, Send, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";

interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  args?: object;
  result?: string;
}

function ToolCallBlock({ message }: { message: ChatMessage }) {
  const argsDisplay = message.args
    ? Object.entries(message.args)
        .map(([key, value]) => {
          const str =
            typeof value === "string" ? value : JSON.stringify(value);
          if (str.length > 200) {
            return `${key}="${str.slice(0, 80)}..." (${str.length} chars)`;
          }
          return str.includes(" ") ? `${key}="${str}"` : `${key}=${str}`;
        })
        .join(" ")
    : "";

  return (
    <div className="my-2 rounded-lg bg-[#0c0c14] p-3 font-mono text-[13px] leading-[1.6]">
      <div className="flex items-baseline gap-2">
        <span className="select-none text-green-500">$</span>
        <span className="text-blue-400">{message.toolName}</span>
        <span className="text-green-300">{argsDisplay || "(no args)"}</span>
      </div>
      {message.result && (
        <pre className="mt-1 whitespace-pre-wrap break-all pl-5 text-zinc-400">
          {message.result}
        </pre>
      )}
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === "tool") {
    return (
      <div className="flex justify-start">
        <div className="max-w-[85%]">
          <ToolCallBlock message={message} />
        </div>
      </div>
    );
  }

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[75%] items-start gap-2">
          <div className="rounded-lg rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground">
            <p className="whitespace-pre-wrap text-sm">{message.content}</p>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/20">
            <User className="h-4 w-4 text-primary" />
          </div>
        </div>
      </div>
    );
  }

  // assistant
  return (
    <div className="flex justify-start">
      <div className="flex max-w-[75%] items-start gap-2">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card border border-border">
          <Bot className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="rounded-lg rounded-bl-sm border border-border bg-card px-4 py-2.5">
          <p className="whitespace-pre-wrap text-sm text-card-foreground">
            {message.content}
            {message.content === "" && (
              <span className="inline-block animate-pulse text-muted-foreground">
                ...
              </span>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ChatPage() {
  const { projectId, agentId } = useParams();
  const { data: agents } = useAgents();
  const agent = agents?.find((a) => a.id === agentId);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUp.current = distanceFromBottom > 50;
  }, []);

  useEffect(() => {
    if (!userScrolledUp.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming || !projectId || !agentId) return;

    const userMessage: ChatMessage = { role: "user", content: text };
    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setInput("");
    setIsStreaming(true);

    // Add a placeholder assistant message
    const assistantIndex = updatedMessages.length;
    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

    try {
      const response = await fetch(
        `/api/chat/${projectId}/${agentId}/message`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ messages: updatedMessages }),
        },
      );

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantText = "";

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        assistantText += decoder.decode(value, { stream: true });
        setMessages((prev) => {
          const next = [...prev];
          next[assistantIndex] = {
            role: "assistant",
            content: assistantText,
          };
          return next;
        });
      }
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : "Failed to send message";
      setMessages((prev) => {
        const next = [...prev];
        next[assistantIndex] = {
          role: "assistant",
          content: `Error: ${errorMessage}`,
        };
        return next;
      });
    } finally {
      setIsStreaming(false);
      inputRef.current?.focus();
    }
  }, [input, isStreaming, messages, projectId, agentId]);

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
          <span className="font-medium text-foreground">
            {agent?.name ?? "Agent"}
          </span>
          {agent?.botConfig?.model && (
            <span className="text-xs text-muted-foreground">
              ({agent.botConfig.model})
            </span>
          )}
        </div>
      </div>

      {/* Messages area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-6"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center">
            <Bot className="mb-4 h-12 w-12 text-muted-foreground/40" />
            <p className="text-lg font-medium text-muted-foreground">
              Start a conversation
            </p>
            <p className="mt-1 text-sm text-muted-foreground/60">
              Send a message to {agent?.name ?? "the agent"} to get started.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((msg, i) => (
              <MessageBubble key={i} message={msg} />
            ))}
          </div>
        )}
      </div>

      {/* Input bar */}
      <div className="shrink-0 border-t border-border bg-card px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <Input
            ref={inputRef}
            placeholder="Type a message..."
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
