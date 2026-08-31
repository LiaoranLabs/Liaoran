import assert from "node:assert/strict";
import test from "node:test";
import type { CommentWithAuthor } from "../schemas/index.ts";
import { hydrateCommentAuthors } from "./author-hydration.ts";

function comment(userId: string): CommentWithAuthor {
  const now = new Date("2026-07-01T00:00:00.000Z");
  return {
    id: crypto.randomUUID(),
    taskId: crypto.randomUUID(),
    userId,
    text: "hello",
    agentTaskId: null,
    createdAt: now,
    updatedAt: now,
    author: null,
  };
}

test("hydrates local comments from known human and agent authors", () => {
  const humanComment = comment("user-1");
  const agentComment = comment("agent-1");

  const hydrated = hydrateCommentAuthors(
    [humanComment, agentComment],
    [
      {
        id: "user-1",
        name: "Ada",
        avatarUrl: "https://example.com/ada.png",
        isBot: false,
      },
      {
        id: "agent-1",
        name: "Liaoran",
        botConfig: { persona: "liaoran" },
      },
    ],
  );

  assert.deepEqual(hydrated[0]?.author, {
    id: "user-1",
    name: "Ada",
    avatarUrl: "https://example.com/ada.png",
    isBot: false,
  });
  assert.deepEqual(hydrated[1]?.author, {
    id: "agent-1",
    name: "Liaoran",
    avatarUrl: null,
    isBot: true,
  });
});

test("keeps an existing author snapshot when no known author matches", () => {
  const existing = {
    ...comment("missing-user"),
    author: {
      id: "missing-user",
      name: "Existing",
      avatarUrl: null,
      isBot: false,
    },
  };

  assert.equal(
    hydrateCommentAuthors([existing], [])[0]?.author,
    existing.author,
  );
});
