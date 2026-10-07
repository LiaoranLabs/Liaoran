import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findMentionedAgent, withReplyMention } from "./agent-mentions.ts";

const agents = [
  { id: "id-ann", name: "Ann" },
  { id: "id-anna", name: "Anna" },
  { id: "id-secretary", name: "小秘书" },
];

describe("findMentionedAgent", () => {
  it("matches case-insensitively by name", () => {
    assert.equal(
      findMentionedAgent("please @ann handle this", agents)?.id,
      "id-ann",
    );
    assert.equal(findMentionedAgent("@ANNA take over", agents)?.id, "id-anna");
  });

  it("matches CJK names with no trailing space", () => {
    assert.equal(
      findMentionedAgent("@小秘书快点处理", agents)?.id,
      "id-secretary",
    );
  });

  it("never resolves a longer name to its prefix", () => {
    assert.equal(findMentionedAgent("@Anna please", agents)?.id, "id-anna");
  });

  it("matches by agent id", () => {
    assert.equal(
      findMentionedAgent("cc @id-secretary", agents)?.id,
      "id-secretary",
    );
  });

  it("earliest mention wins", () => {
    assert.equal(findMentionedAgent("@Ann then @小秘书", agents)?.id, "id-ann");
  });

  it("returns null without a mention or on partial words", () => {
    assert.equal(findMentionedAgent("no mentions here", agents), null);
    assert.equal(findMentionedAgent("email ann@example.com", agents), null);
    assert.equal(findMentionedAgent("@annual report", agents), null);
  });
});

describe("withReplyMention", () => {
  it("prefixes a mention the dispatcher resolves to the replied agent", () => {
    const text = withReplyMention("看一下", "小秘书");
    assert.equal(text, "@小秘书 看一下");
    assert.equal(findMentionedAgent(text, agents)?.id, "id-secretary");
  });

  it("does not repeat the mention on a second reply", () => {
    assert.equal(withReplyMention("@Ann hi", "Ann"), "@Ann hi");
  });
});
