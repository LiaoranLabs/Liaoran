import { expect, test } from "vitest";
import routeSource from "../src/routes/comments.ts?raw";
import serviceSource from "../src/services/comment.ts?raw";

test("human comment creation no longer writes legacy action rows", () => {
  expect(routeSource).not.toContain("logCommentAction");
  expect(serviceSource).not.toContain("logCommentAction");
  expect(serviceSource).not.toContain("schema.actions");
  expect(serviceSource).not.toContain('"comment.create"');
});
