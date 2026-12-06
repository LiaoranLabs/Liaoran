import { killWhileRunning } from "./processes.ts";

const SYNC_INTERVAL_MS = 2000;
const QUIET_AFTER_MS = 30_000;
const QUIET_SYNC_INTERVAL_MS = 15_000;

export async function openTerminal(
  container: Container,
  request: Request,
  options: {
    cwd: string;
    synchronize: () => Promise<void>;
    touch: () => Promise<void>;
    authorize: () => Promise<void>;
    beforeOpen: () => void;
    signal?: AbortSignal;
    lifetime?: AbortSignal;
  },
): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade", { status: 426 });
  }
  const url = new URL(request.url);
  const session = url.searchParams.get("session") ?? "user";
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(session))
    return new Response("Invalid session", { status: 400 });
  await options.authorize();
  options.signal?.throwIfAborted();
  options.beforeOpen();
  const process = await container.exec(
    ["tmux", "-u", "new-session", "-A", "-s", session],
    {
      cwd: options.cwd,
      signal: options.signal,
      env: { TERM: "xterm-256color", LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
      pty: {
        cols: Number(url.searchParams.get("cols")) || 80,
        rows: Number(url.searchParams.get("rows")) || 24,
      },
    },
  );
  try {
    options.signal?.throwIfAborted();
    options.beforeOpen();
  } catch (error) {
    killWhileRunning(process)();
    throw error;
  }
  const [client, server] = Object.values(new WebSocketPair());
  server.binaryType = "arraybuffer";
  server.accept();
  const input = process.stdin!.getWriter();
  const disconnect = killWhileRunning(process);
  let accessRevoked = false;
  const rejectAccess = () => {
    accessRevoked = true;
    clearInterval(interval);
    if (server.readyState === WebSocket.OPEN)
      server.close(1008, "Space access revoked");
    disconnect();
  };
  let pendingAuthorization: Promise<void> | undefined;
  const authorize = () =>
    (pendingAuthorization ??= options
      .authorize()
      .catch((error) => {
        rejectAccess();
        throw error;
      })
      .finally(() => {
        pendingAuthorization = undefined;
      }));
  let inputAt = Date.now();
  let touchedAt = 0;
  let syncedAt = 0;
  let pendingSync: Promise<void> | undefined;
  const synchronize = () => {
    if (options.lifetime?.aborted) return Promise.resolve();
    return (pendingSync ??= authorize()
      .then(async () => {
        if (options.lifetime?.aborted) return;
        syncedAt = Date.now();
        if (touchedAt < inputAt) {
          touchedAt = syncedAt;
          await options.touch();
        }
        await options.synchronize();
      })
      .finally(() => {
        pendingSync = undefined;
      }));
  };
  const interval = setInterval(() => {
    const now = Date.now();
    if (now - inputAt >= QUIET_AFTER_MS && now - syncedAt < QUIET_SYNC_INTERVAL_MS)
      return;
    void synchronize().catch(() => {
      if (server.readyState === WebSocket.OPEN)
        server.close(1011, "Workspace synchronization failed");
    });
  }, SYNC_INTERVAL_MS);
  const stopTerminal = () => {
    if (server.readyState === WebSocket.OPEN) server.close(1000, "Sandbox stopped");
    closeTerminal();
  };
  const closeTerminal = () => {
    clearInterval(interval);
    options.lifetime?.removeEventListener("abort", stopTerminal);
    disconnect();
  };
  options.lifetime?.addEventListener("abort", stopTerminal, { once: true });
  if (options.lifetime?.aborted) stopTerminal();
  server.addEventListener("message", (event) => {
    void authorize()
      .then(async () => {
        if (server.readyState !== WebSocket.OPEN) return;
        inputAt = Date.now();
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
              await process.resize(cols, rows);
          } catch {}
        } else {
          await input.write(new Uint8Array(event.data));
        }
      })
      .catch(rejectAccess);
  });
  server.addEventListener("close", closeTerminal);
  server.addEventListener("error", closeTerminal);
  const forward = async () => {
    try {
      for await (const bytes of process.stdout!) {
        await authorize();
        if (server.readyState !== WebSocket.OPEN) break;
        server.send(bytes);
      }
      await process.exitCode;
      server.close(1000, "Terminal closed");
    } catch {
      if (server.readyState === WebSocket.OPEN)
        server.close(1011, "Terminal disconnected");
    } finally {
      closeTerminal();
      try {
        if (!accessRevoked) await synchronize();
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
