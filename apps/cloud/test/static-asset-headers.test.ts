import { describe, expect, it } from "vitest";
import { withCrossOriginIsolationHeaders } from "../src/worker";

describe("static asset headers", () => {
  it("adds cross-origin isolation headers needed by sqlite-wasm OPFS", async () => {
    const response = withCrossOriginIsolationHeaders(new Response("ok"));

    expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe(
      "same-origin",
    );
    expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe(
      "require-corp",
    );
    await expect(response.text()).resolves.toBe("ok");
  });
});
