import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  SANDBOX_API,
  SANDBOX_STATUS_LABEL_KEYS,
} from "@liaoran/shared/agent/sandbox-tools";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { scopedUrl } from "@/api/client";

type ConnectionPhase = "connecting" | "open" | "closed";

function connectTerminal(
  terminal: Terminal,
  onPhase: (phase: ConnectionPhase) => void,
) {
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let disposed = false;
  const encoder = new TextEncoder();
  const connect = () => {
    const url = new URL(`/api${SANDBOX_API}/terminal`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("cols", String(terminal.cols));
    url.searchParams.set("rows", String(terminal.rows));
    const connection = new WebSocket(scopedUrl(url.toString()));
    socket = connection;
    connection.binaryType = "arraybuffer";
    connection.onopen = () => {
      if (disposed) {
        connection.close();
        return;
      }
      attempts = 0;
      onPhase("open");
      terminal.reset();
      terminal.focus();
    };
    connection.onmessage = (event) => {
      if (!disposed && event.data instanceof ArrayBuffer)
        terminal.write(new Uint8Array(event.data));
    };
    connection.onclose = (event) => {
      if (disposed) return;
      if (event.code === 1000 || attempts >= 10) {
        onPhase("closed");
        return;
      }
      onPhase("connecting");
      retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15_000));
    };
    connection.onerror = () => connection.close();
  };
  const input = terminal.onData((data) => {
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(encoder.encode(data));
  });
  const resize = terminal.onResize(({ cols, rows }) => {
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ cols, rows }));
  });
  connect();
  return () => {
    disposed = true;
    clearTimeout(retry);
    socket?.close();
    input.dispose();
    resize.dispose();
  };
}

export function SandboxTerminal({
  className = "h-72",
}: {
  className?: string;
}) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<ConnectionPhase>("connecting");
  const [session, setSession] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setPhase("connecting");
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13 });
    const fit = new FitAddon();
    terminal.open(host);
    terminal.loadAddon(fit);
    fit.fit();
    const disconnect = connectTerminal(terminal, setPhase);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    return () => {
      observer.disconnect();
      disconnect();
      terminal.dispose();
    };
  }, [session]);

  return (
    <div className={`relative w-full ${className}`}>
      <div
        ref={hostRef}
        className="h-full w-full overflow-hidden rounded-md bg-black"
      />
      {phase !== "open" && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-md bg-black/80 text-sm text-white">
          {phase === "connecting" ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t(SANDBOX_STATUS_LABEL_KEYS.starting)}
            </>
          ) : (
            <>
              {t("sandbox.terminal.disconnected")}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setSession((n) => n + 1)}
              >
                {t("sandbox.terminal.reconnect")}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
