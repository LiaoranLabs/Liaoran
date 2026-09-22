import { describe, expect, it } from "vitest";
import { canonicalSha256 } from "../src/lib/hash";

describe("canonical JSON hashing", () => {
  it("preserves persisted decision identities and ignores nested object key order", async () => {
    const expected =
      "c461c47a913352f1a21e3f2ea49e1fd34754c0dc12cb7366e4636d5e186c6c6e";
    expect(await canonicalSha256({ b: 2, a: { d: 4, c: 3 } })).toBe(expected);
    expect(await canonicalSha256({ a: { c: 3, d: 4 }, b: 2 })).toBe(expected);
    expect(
      await canonicalSha256(["tenant", "task", "2026-09-23T00:00:00.000Z"]),
    ).toBe("a63a705d4cda0d78dc37da0e77647cdd7ac3315f1fdbf865c007bc36744af525");
  });
});
