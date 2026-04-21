import { describe, expect, it } from "vitest";
import { shouldFoldByDefault } from "./index";

describe("tool renderer registry", () => {
  it("folds noisy search tool results by default", () => {
    expect(shouldFoldByDefault("glob")).toBe(true);
    expect(shouldFoldByDefault("grep")).toBe(true);
  });

  it("leaves tools without fold metadata expanded by default", () => {
    expect(shouldFoldByDefault("ls")).toBe(false);
  });
});
