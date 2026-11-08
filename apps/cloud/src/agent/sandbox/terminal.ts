export async function openTerminal(
  container: Container,
  request: Request,
  options: { cwd: string; synchronize: () => Promise<void> },
): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade", { status: 426 });
  }
  const url = new URL(request.url);
  const session = url.searchParams.get("session") ?? "user";
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(session))
    return new Response("Invalid session", { status: 400 });
  const abort = new AbortController();
  const process = await container.exec(
    ["tmux", "new-session", "-A", "-s", session],
    {
      cwd: options.cwd,
      env: { TERM: "xterm-256color" },
      pty: {
        cols: Number(url.searchParams.get("cols")) || 80,
        rows: Number(url.searchParams.get("rows")) || 24,
      },
      signal: abort.signal,
    },
  );
  const [client, server] = Object.values(new WebSocketPair());
  server.binaryType = "arraybuffer";
  server.accept();
  const input = process.stdin!.getWriter();
  let pendingSync: Promise<void> | undefined;
  const synchronize = () =>
    (pendingSync ??= (options?.synchronize() ?? Promise.resolve()).finally(
      () => {
        pendingSync = undefined;
      },
    ));
  const interval = options
    ? setInterval(() => {
        void synchronize().catch(() => {
          if (server.readyState === WebSocket.OPEN)
            server.close(1011, "Workspace synchronization failed");
        });
      }, 2000)
    : undefined;
  server.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      try {
        const { cols, rows } = JSON.parse(event.data);
        if (
          Number.isInteger(cols) &&
          Number.isInteger(rows) &&
          cols > 0 &&
          rows > 0 &&
          cols <= 500 &&
          rows <= 500
        )
          process.resize(cols, rows);
      } catch {}
    } else {
      input.write(new Uint8Array(event.data)).catch(() => {});
    }
  });
  let exited = false;
  const markExited = () => {
    exited = true;
  };
  process.exitCode.then(markExited, markExited);
  const disconnect = () => {
    if (!exited) abort.abort();
  };
  server.addEventListener("close", disconnect);
  server.addEventListener("error", disconnect);
  const forward = async () => {
    try {
      for await (const bytes of process.stdout!) server.send(bytes);
      await process.exitCode;
      server.close(1000, "Terminal closed");
    } catch {
      if (server.readyState === WebSocket.OPEN)
        server.close(1011, "Terminal disconnected");
    } finally {
      clearInterval(interval);
      disconnect();
      try {
        await synchronize();
      } finally {
        input.releaseLock();
      }
    }
  };
  void forward().catch((error) =>
    console.error("Terminal synchronization failed", error),
  );
  return new Response(null, { status: 101, webSocket: client });
}
