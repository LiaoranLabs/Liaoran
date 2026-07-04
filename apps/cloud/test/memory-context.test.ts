import { describe, expect, it } from "vitest";

import {
  loadProjectMemory,
  memoryContextPath,
  writeProjectMemory,
} from "../src/agent/memory-context";
import {
  recallMemoryReferences,
  saveMemoryReference,
} from "../src/services/memory-reference";

class FakeWorkspace {
  files = new Map<string, string>();

  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }

  async writeFile(path: string, content: string): Promise<void> {
    this.files.set(path, content);
  }

  async mkdir(): Promise<void> {}

  async glob(pattern: string): Promise<Array<{ path: string }>> {
    const prefix = pattern.replace(/\*.*$/, "");
    return [...this.files.keys()]
      .filter((path) => path.startsWith(prefix) && path.endsWith(".md"))
      .map((path) => ({ path }));
  }
}

const PROJECT = { projectId: "p-1", projectName: "Alpha" };

describe("memory context block store", () => {
  it("returns null when the project has no memory at all", async () => {
    const ws = new FakeWorkspace();
    expect(await loadProjectMemory(ws, PROJECT)).toBeNull();
  });

  it("round-trips the curated digest through CONTEXT.md", async () => {
    const ws = new FakeWorkspace();
    await writeProjectMemory(ws, PROJECT, "- deploys happen on Fridays");
    expect(ws.files.has(memoryContextPath("Alpha"))).toBe(true);
    expect(await loadProjectMemory(ws, PROJECT)).toBe(
      "- deploys happen on Fridays",
    );
  });

  it("bootstraps from topic memory files when CONTEXT.md is absent", async () => {
    const ws = new FakeWorkspace();
    await saveMemoryReference(ws, {
      ...PROJECT,
      title: "Deploy cadence",
      content: "Deploys happen on Fridays.",
      kind: "convention",
    });
    const loaded = await loadProjectMemory(ws, PROJECT);
    expect(loaded).toContain("Deploy cadence");
    // Bootstrap is read-only: nothing was written.
    expect(ws.files.has(memoryContextPath("Alpha"))).toBe(false);
  });

  it("prefers the curated digest over the topic-file bootstrap", async () => {
    const ws = new FakeWorkspace();
    await saveMemoryReference(ws, {
      ...PROJECT,
      title: "Old fact",
      content: "Stale detail.",
    });
    await writeProjectMemory(ws, PROJECT, "curated digest");
    expect(await loadProjectMemory(ws, PROJECT)).toBe("curated digest");
  });

  it("keeps CONTEXT.md out of topic-file recall", async () => {
    const ws = new FakeWorkspace();
    await saveMemoryReference(ws, {
      ...PROJECT,
      title: "Real memory",
      content: "A durable fact.",
    });
    await writeProjectMemory(ws, PROJECT, "curated digest");
    const recalled = await recallMemoryReferences(ws, PROJECT);
    expect(recalled.map((m) => m.title)).toEqual(["Real memory"]);
  });
});
