import { describe, expect, it } from "vitest";
import { SQLITE_OPEN_FLAGS } from "./sqlite-worker-config";

describe("sqlite worker config", () => {
  it("does not enable sqlite-wasm SQL trace logging by default", () => {
    expect(SQLITE_OPEN_FLAGS).toContain("c");
    expect(SQLITE_OPEN_FLAGS).not.toContain("t");
  });
});
