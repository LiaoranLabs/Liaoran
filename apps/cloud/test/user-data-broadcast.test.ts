import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { broadcastToUser } from "../src/lib/broadcast";
import { UserData } from "../src/user-data";

function nextMessage(socket: WebSocket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Missing broadcast")),
      2000,
    );
    socket.addEventListener(
      "message",
      (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)));
      },
      { once: true },
    );
  });
}

describe("UserData RPC broadcast", () => {
  it("accepts large change-reference batches without forwarding entity payloads", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await expect(
      stub.afterEntityWrite(userId, {
        head: 0,
        published: 0,
        changed: Array.from({ length: 10_000 }, (_, index) => ({
          entity: "projects" as const,
          key: [`${index}:${"x".repeat(180)}`] as [string],
        })),
      }),
    ).resolves.toBeUndefined();
  });

  it("delivers unchanged events over the existing WebSocket", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const response = await stub.fetch("http://user-data/connect", {
      headers: { upgrade: "websocket", "x-liaoran-user-id": userId },
    });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    socket.accept();
    await expect(nextMessage(socket)).resolves.toMatchObject({
      type: "sync.changed",
    });
    try {
      const event = {
        type: "workspace.file-share-changed",
        path: "/📁/文件.txt",
      };
      const message = nextMessage(socket);
      await broadcastToUser(env.UserData, userId, event);
      await expect(message).resolves.toEqual(event);
    } finally {
      socket.close();
    }
  });

  it("does not expose internal command or test routes in production", async () => {
    const stub = env.UserData.get(env.UserData.idFromName(crypto.randomUUID()));
    await runInDurableObject(stub, async (_instance, state) => {
      const production = new UserData(state, env);
      for (const [method, path] of [
        ["POST", "/broadcast"],
        ["POST", "/sync/mutate"],
        ["GET", "/sync/deltas"],
        ["GET", "/sync/bootstrap"],
        ["GET", "/reminders/_test-list"],
        ["POST", "/reminders/_test-fire"],
        ["POST", "/reminders/reconcile-task"],
      ]) {
        expect(
          (
            await production.fetch(
              new Request(`http://user-data${path}`, { method }),
            )
          ).status,
        ).toBe(404);
      }
    });
  });
});
