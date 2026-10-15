import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { userBubbleDisplayText } from "./brief-display.ts";

describe("userBubbleDisplayText", () => {
  it("shows only the comment from a comment-triggered brief", () => {
    const brief =
      "The user just left a new comment on task abc:\n\n<user_comment>\n?\n</user_comment>\n\nRespond via task_comment. The project workspace is mounted.";
    assert.equal(userBubbleDisplayText(brief), "?");
  });

  it("keeps multi-line comments intact", () => {
    const brief =
      "lead:\n\n<user_comment>\nline1\nline2?\n</user_comment>\n\ntail";
    assert.equal(userBubbleDisplayText(brief), "line1\nline2?");
  });

  it("passes ordinary messages through unchanged", () => {
    assert.equal(
      userBubbleDisplayText("just a chat message"),
      "just a chat message",
    );
  });

  it("falls back to the full text for an empty block", () => {
    const brief = "lead:\n\n<user_comment>\n</user_comment>\n\ntail";
    assert.equal(userBubbleDisplayText(brief), brief);
  });
});

describe("userBubbleDisplayText for dispatch briefs", () => {
  it("hides a system brief that carries no user comment", () => {
    assert.equal(
      userBubbleDisplayText("Scheduled automation run: recurring task", true),
      null,
    );
  });

  it("still shows the user's comment inside a brief", () => {
    const brief = "lead:\n\n<user_comment>\nplease\n</user_comment>\n\ntail";
    assert.equal(userBubbleDisplayText(brief, true), "please");
  });
});
