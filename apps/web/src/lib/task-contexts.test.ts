import { describe, expect, it } from "vitest";
import {
  addContext,
  normalizeContext,
  parseContexts,
  removeContext,
} from "./task-contexts";

describe("task context helpers", () => {
  it("parseContexts handles arrays, JSON strings, empty input, and bad input", () => {
    expect(parseContexts(["@a"])).toEqual(["@a"]);
    expect(parseContexts(JSON.stringify(["@a", "@b"]))).toEqual(["@a", "@b"]);
    expect(parseContexts(JSON.stringify(["legacy"]))).toEqual(["@legacy"]);
    expect(parseContexts(null)).toEqual([]);
    expect(parseContexts(undefined)).toEqual([]);
    expect(parseContexts("")).toEqual([]);
    expect(parseContexts("not json")).toEqual([]);
    expect(parseContexts(JSON.stringify({ context: "@a" }))).toEqual([]);
  });

  it("parseContexts normalizes names but preserves duplicate parsed contexts", () => {
    expect(parseContexts([" legacy ", "@@phone", "", 42, "@phone"])).toEqual([
      "@legacy",
      "@phone",
      "@phone",
    ]);
  });

  it("normalizes one leading @ and rejects empty values", () => {
    expect(normalizeContext("work")).toBe("@work");
    expect(normalizeContext("@work")).toBe("@work");
    expect(normalizeContext("@@work")).toBe("@work");
    expect(normalizeContext("  @phone  ")).toBe("@phone");
    expect(normalizeContext("")).toBeNull();
    expect(normalizeContext("@@")).toBeNull();
  });

  it("addContext appends normalized values without duplicates", () => {
    expect(addContext(["@work"], "phone")).toEqual(["@work", "@phone"]);
    expect(addContext(["@work"], "@work")).toEqual(["@work"]);
    expect(addContext(["@work"], "  ")).toEqual(["@work"]);
  });

  it("removeContext drops only the requested item", () => {
    expect(removeContext(["@work", "@phone"], "@work")).toEqual(["@phone"]);
    expect(removeContext(["@work"], "@phone")).toEqual(["@work"]);
  });
});
