import { describe, expect, it } from "vitest";

import {
  parseGtdToolResult,
  parseToolEnvelope,
  toolErr,
  toolOk,
  type ProjectsListResult,
} from "@liaoran/shared/agent/tool-results";

const PROJECTS: ProjectsListResult = {
  kind: "projects_list",
  includeArchived: false,
  projects: [
    {
      id: "p-1",
      name: "Alpha",
      dir: "/projects/alpha",
      archived: false,
      description: "First project",
    },
    { id: "p-2", name: "Beta", dir: null, archived: true, description: null },
  ],
};

describe("tool envelope protocol", () => {
  it("wraps success payloads and round-trips through the transcript string", () => {
    const raw = JSON.stringify(toolOk(PROJECTS));
    const env = parseToolEnvelope(raw);
    expect(env?.ok).toBe(true);
    expect(env?.data).toEqual(PROJECTS);
    // Convenience unwrap for card call-sites.
    expect(parseGtdToolResult(raw)).toEqual(PROJECTS);
  });

  it("carries structured errors instead of bare strings", () => {
    const raw = JSON.stringify(toolErr("not_found", "Task t-9 not found."));
    const env = parseToolEnvelope(raw);
    expect(env?.ok).toBe(false);
    expect(env?.data).toBeNull();
    expect(env?.error).toEqual({
      code: "not_found",
      message: "Task t-9 not found.",
      retryable: false,
    });
    expect(parseGtdToolResult(raw)).toBeNull();
  });

  it("rejects non-envelopes: markdown, plain strings, bare payloads, unknown kinds", () => {
    expect(parseToolEnvelope("# Projects (2)\n- p-1 …")).toBeNull();
    expect(parseToolEnvelope("Task t-9 not found.")).toBeNull();
    // A bare `{kind}` payload with no `ok` is not an envelope.
    expect(parseToolEnvelope(JSON.stringify(PROJECTS))).toBeNull();
    expect(
      parseGtdToolResult('{"ok":true,"data":{"kind":"unknown_thing"}}'),
    ).toBeNull();
  });
});
