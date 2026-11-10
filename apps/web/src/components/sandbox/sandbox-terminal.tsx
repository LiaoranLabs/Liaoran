import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { SANDBOX_API } from "@liaoran/shared/agent/sandbox-tools";

function connectTerminal(terminal: Terminal) {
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
    const connection = new WebSocket(url);
    socket = connection;
    connection.binaryType = "arraybuffer";
    connection.onopen = () => {
      if (disposed) {
        connection.close();
        return;
      }
      attempts = 0;
      terminal.reset();
      terminal.focus();
    };
    connection.onmessage = (event) => {
      if (!disposed && event.data instanceof ArrayBuffer)
        terminal.write(new Uint8Array(event.data));
    };
    connection.onclose = (event) => {
      if (disposed || event.code === 1000 || attempts >= 10) return;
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
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13 });
    const fit = new FitAddon();
    terminal.open(host);
    terminal.loadAddon(fit);
    fit.fit();
    const disconnect = connectTerminal(terminal);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    return () => {
      observer.disconnect();
      disconnect();
      terminal.dispose();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className={`w-full overflow-hidden rounded-md bg-black ${className}`}
    />
  );
}
