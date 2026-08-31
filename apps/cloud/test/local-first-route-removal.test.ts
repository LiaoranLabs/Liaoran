import { describe, expect, it } from "vitest";
import { app } from "../src/worker";

const ENTITY_REQUESTS = [
  { method: "GET", path: "/api/tasks" },
  { method: "POST", path: "/api/tasks" },
  { method: "POST", path: "/api/tasks/query" },
  { method: "POST", path: "/api/tasks/capture" },
  { method: "GET", path: "/api/tasks/task-1" },
  { method: "PATCH", path: "/api/tasks/task-1" },
  { method: "DELETE", path: "/api/tasks/task-1" },
  { method: "GET", path: "/api/projects" },
  { method: "POST", path: "/api/projects" },
  { method: "GET", path: "/api/projects/project-1" },
  { method: "PATCH", path: "/api/projects/project-1" },
  { method: "DELETE", path: "/api/projects/project-1" },
  { method: "GET", path: "/api/sections" },
  { method: "GET", path: "/api/labels" },
  { method: "GET", path: "/api/comments" },
] as const;

describe("local-first route cutover", () => {
  it("does not mount synced entity REST read/write routers", async () => {
    for (const request of ENTITY_REQUESTS) {
      const res = await app.request(
        request.path,
        { method: request.method },
        {} as Env,
      );
      expect(res.status, `${request.method} ${request.path}`).toBe(404);
    }
  });

  it("keeps the HTTP notifications API mounted (bell left entity sync)", async () => {
    const res = await app.request(
      "/api/notifications",
      { method: "GET" },
      {} as Env,
    );
    // Mounted and auth-gated — anything but "route absent".
    expect(res.status).not.toBe(404);
  });
});
