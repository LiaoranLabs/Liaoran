import { describe, expect, it } from "vitest";

import { getInvalidationKeysForWsType } from "./use-ws.helpers";

describe("getInvalidationKeysForWsType", () => {
  it("invalidates project-agents for project updates so sidebar agent lists refresh", () => {
    expect(getInvalidationKeysForWsType("project.updated")).toEqual(["projects", "project-agents"]);
  });

  it("returns an empty list for unknown events", () => {
    expect(getInvalidationKeysForWsType("unknown.event")).toEqual([]);
  });
});
