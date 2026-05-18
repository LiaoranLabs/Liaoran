import { expect, test } from "vitest";
import { attachCommentAuthors } from "../src/services/comment";

const baseComment = {
  id: "comment-1",
  taskId: "task-1",
  agentTaskId: null,
  text: "Looks good",
  createdAt: "2026-05-07 03:00:00",
  updatedAt: "2026-05-07 03:00:00",
};

test("attaches the current human author to task comments", () => {
  const [comment] = attachCommentAuthors(
    [{ ...baseComment, userId: "user-1" }],
    {
      human: { id: "user-1", name: "Zoe" },
      agents: [],
    },
  );

  expect(comment?.author).toEqual({
    id: "user-1",
    name: "Zoe",
    avatarUrl: null,
    isBot: false,
  });
});

test("attaches agent authors and leaves unknown author ids unresolved", () => {
  const comments = attachCommentAuthors(
    [
      { ...baseComment, id: "comment-agent", userId: "agent-1" },
      { ...baseComment, id: "comment-unknown", userId: "stale-user" },
    ],
    {
      human: { id: "user-1", name: "Zoe" },
      agents: [{ id: "agent-1", name: "Planner", avatarUrl: "agent.png" }],
    },
  );

  expect(comments[0]?.author).toEqual({
    id: "agent-1",
    name: "Planner",
    avatarUrl: "agent.png",
    isBot: true,
  });
  expect(comments[1]?.author).toBe(null);
});
