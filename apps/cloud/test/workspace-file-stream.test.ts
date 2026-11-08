import { describe, expect, it } from "vitest";
import { parseByteRange } from "../src/lib/workspace-file-stream";

describe("parseByteRange", () => {
  it("ignores absent, malformed, and multi-range headers", () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange(null, 100)).toBeNull();
    expect(parseByteRange("bytes=", 100)).toBeNull();
    expect(parseByteRange("bytes=0-5,10-20", 100)).toBeNull();
    expect(parseByteRange("items=0-5", 100)).toBeNull();
    expect(parseByteRange("bytes=5-2", 100)).toBeNull();
  });

  it("parses start-end, open-ended, and suffix forms", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({
      length: 10,
      offset: 0,
    });
    expect(parseByteRange("bytes=90-", 100)).toEqual({
      length: 10,
      offset: 90,
    });
    expect(parseByteRange("bytes=-10", 100)).toEqual({
      length: 10,
      offset: 90,
    });
  });

  it("clamps an end past the file to the last byte", () => {
    expect(parseByteRange("bytes=95-200", 100)).toEqual({
      length: 5,
      offset: 95,
    });
    expect(parseByteRange("bytes=-500", 100)).toEqual({
      length: 100,
      offset: 0,
    });
  });

  it("flags ranges past the end as unsatisfiable", () => {
    expect(parseByteRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=150-160", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-0", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=0-", 0)).toBe("unsatisfiable");
  });
});
