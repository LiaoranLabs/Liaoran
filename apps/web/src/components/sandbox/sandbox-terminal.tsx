import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { useQueryClient } from "@tanstack/react-query";
import { SANDBOX_API } from "@liaoran/shared/agent/sandbox-tools";
import { sandboxStatusQuery } from "@liaoran/shared/hooks/use-sandbox";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { api, scopedUrl } from "@/api/client";

type ConnectionPhase = "connecting" | "open" | "closed";
const CONNECT_WINDOW_MS = 120_000;

function connectTerminal(
  terminal: Terminal,
  onPhase: (phase: ConnectionPhase) => void,
  isStarting: () => Promise<boolean>,
) {
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let handshake: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let deadline = Date.now() + CONNECT_WINDOW_MS;
  let disposed = false;
  const encoder = new TextEncoder();
  const connect = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      onPhase("closed");
      return;
    }
    const url = new URL(`/api${SANDBOX_API}/terminal`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("cols", String(terminal.cols));
    url.searchParams.set("rows", String(terminal.rows));
    const connection = new WebSocket(scopedUrl(url.toString()));
    socket = connection;
    let opened = false;
    handshake = setTimeout(() => connection.close(), remaining);
    connection.binaryType = "arraybuffer";
    connection.onopen = () => {
      clearTimeout(handshake);
      if (disposed) {
        connection.close();
        return;
      }
      opened = true;
      attempts = 0;
      onPhase("open");
      terminal.reset();
      terminal.focus();
    };
    connection.onmessage = (event) => {
      if (!disposed && event.data instanceof ArrayBuffer)
        terminal.write(new Uint8Array(event.data));
    };
    connection.onclose = async (event) => {
      clearTimeout(handshake);
      if (disposed) return;
      const starting = !opened && event.code !== 1000 && (await isStarting());
      if (disposed) return;
      if (starting) attempts = 0;
      if (opened || starting) deadline = Date.now() + CONNECT_WINDOW_MS;
      const remaining = deadline - Date.now();
      if (event.code === 1000 || event.code === 1008 || attempts >= 10 || remaining <= 0) {
        onPhase("closed");
        return;
      }
      onPhase("connecting");
      retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15_000, remaining));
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
    clearTimeout(handshake);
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
  const queryClient = useQueryClient();

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13 });
    const fit = new FitAddon();
    terminal.open(host);
    terminal.loadAddon(fit);
    fit.fit();
    const disconnect = connectTerminal(terminal, setPhase, () =>
      queryClient
        .fetchQuery({ ...sandboxStatusQuery(api), staleTime: 2000 })
        .then(
          (sandbox) => sandbox.status === "starting",
          () => false,
        ),
    );
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    return () => {
      observer.disconnect();
      disconnect();
      terminal.dispose();
    };
  }, [session, queryClient]);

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
              {t("sandbox.terminal.connecting")}
            </>
          ) : (
            <>
              {t("sandbox.terminal.disconnected")}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setPhase("connecting");
                  setSession((n) => n + 1);
                }}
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
