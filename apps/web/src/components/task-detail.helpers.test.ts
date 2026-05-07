import { describe, expect, it } from "vitest";
import {
  findLiaoranAgent,
  getTaskStateValue,
  getTaskPillVariant,
  isLiaoranAgent,
} from "./task-detail.helpers";

describe("Liaoran agent helpers", () => {
  const liaoran = {
    id: "liaoran",
    botConfig: { persona: "liaoran", systemPrompt: "", tools: [] },
  };
  const developer = {
    id: "dev",
    botConfig: { persona: "full-stack-developer", systemPrompt: "", tools: [] },
  };
  const human = { id: "human", botConfig: null };

  it("detects Liaoran agents by persona", () => {
    expect(isLiaoranAgent(liaoran)).toBe(true);
    expect(isLiaoranAgent(developer)).toBe(false);
    expect(isLiaoranAgent(human)).toBe(false);
  });

  it("finds the configured Liaoran agent when one exists", () => {
    expect(findLiaoranAgent([human, developer, liaoran])).toBe(liaoran);
    expect(findLiaoranAgent([human, developer])).toBeUndefined();
  });
});

describe("getTaskStateValue", () => {
  it("maps waiting, someday, reference, done, and archived directly", () => {
    expect(getTaskStateValue({ status: "waiting" })).toBe("waiting");
    expect(getTaskStateValue({ status: "someday" })).toBe("someday");
    expect(getTaskStateValue({ status: "reference" })).toBe("reference");
    expect(getTaskStateValue({ status: "done" })).toBe("done");
    expect(getTaskStateValue({ status: "archived" })).toBe("archived");
  });

  it("maps dated open tasks to scheduled", () => {
    expect(
      getTaskStateValue({
        status: "next",
        dueDate: new Date("2026-05-15T00:00:00Z"),
      }),
    ).toBe("scheduled");
    expect(
      getTaskStateValue({
        status: "in_progress",
        dueDate: new Date("2026-05-10T00:00:00Z"),
      }),
    ).toBe("scheduled");
  });

  it("maps inbox and active open tasks to their user-facing state", () => {
    expect(getTaskStateValue({ status: "inbox" })).toBe("inbox");
    expect(getTaskStateValue({ status: "next" })).toBe("next");
    expect(getTaskStateValue({ status: "blocked" })).toBe("next");
  });
});

describe("getTaskPillVariant", () => {
  it("returns in_progress and blocked directly", () => {
    expect(getTaskPillVariant({ status: "in_progress" })).toBe("in_progress");
    expect(getTaskPillVariant({ status: "blocked" })).toBe("blocked");
  });

  it("delegates to getTaskStateValue for everything else", () => {
    expect(getTaskPillVariant({ status: "inbox" })).toBe("inbox");
    expect(getTaskPillVariant({ status: "next" })).toBe("next");
    expect(getTaskPillVariant({ status: "waiting" })).toBe("waiting");
    expect(getTaskPillVariant({ status: "done" })).toBe("done");
    expect(getTaskPillVariant({ status: "archived" })).toBe("archived");
    expect(
      getTaskPillVariant({
        status: "next",
        dueDate: new Date("2026-05-15T00:00:00Z"),
      }),
    ).toBe("scheduled");
  });
});
