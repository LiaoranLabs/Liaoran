import { DurableObject } from "cloudflare:workers";

// One DO per Liaoran user. Holds the WebSocket connections that
// apps/web opens for live updates (task changes, comments, agent
// stream). WebSocket Hibernation API keeps idle connections cheap —
// the DO sleeps between events and wakes on fetch / WS message.
//
// Worker forwards /ws requests here for the authenticated user.
// Server-side broadcast happens via stub.fetch(POST /broadcast); the
// DO fans the body out to every connected socket.
export class UserRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/connect") {
      if (request.headers.get("upgrade") !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      // Hibernation: ctx.acceptWebSocket persists the socket across
      // DO sleep/wake cycles. webSocketMessage/Close fire on wakeup.
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const body = await request.text();
      const sockets = this.ctx.getWebSockets();
      let sent = 0;
      for (const ws of sockets) {
        try {
          ws.send(body);
          sent++;
        } catch {
          // dead socket; ignore
        }
      }
      return Response.json({ ok: true, sockets: sockets.length, sent });
    }

    return new Response("not found", { status: 404 });
  }

  // Apps/web doesn't currently send anything inbound; ignore.
  webSocketMessage(_ws: WebSocket, _message: ArrayBuffer | string) {
    /* no-op for spike */
  }

  webSocketClose(
    ws: WebSocket,
    code: number,
    _reason: string,
    _wasClean: boolean,
  ) {
    try {
      ws.close(code, "user-room close");
    } catch {
      // already closed
    }
  }
}
