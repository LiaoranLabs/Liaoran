import type { FileInfo } from "@cloudflare/shell";
import { describe, expect, it } from "vitest";

import {
  MEMORY_ROOT,
  formatMemoryReferences,
  recallMemoryReferences,
  saveMemoryReference,
} from "../src/services/memory-reference";
import {
  buildAgentMemoryExtractionPrompt,
  saveAgentRunMemoryReferences,
} from "../src/services/agent-memory-extractor";

class FakeWorkspace {
  private files = new Map<
    string,
    {
      content: string;
      mimeType: string;
      createdAt: number;
      updatedAt: number;
    }
  >();
  private dirs = new Set<string>(["/"]);
  private tick = 1;

  async readFile(path: string): Promise<string | null> {
    return this.files.get(path)?.content ?? null;
  }

  async writeFile(
    path: string,
    content: string,
    mimeType = "text/plain; charset=utf-8",
  ): Promise<void> {
    this.ensureParent(path);
    const existing = this.files.get(path);
    const now = this.tick++;
    this.files.set(path, {
      content,
      mimeType,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  async mkdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
    if (!opts?.recursive && !this.dirs.has(parentDir(path))) {
      throw new Error(`ENOENT: ${parentDir(path)}`);
    }
    const parts = path.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current += `/${part}`;
      this.dirs.add(current);
    }
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }

  async stat(path: string): Promise<FileInfo | null> {
    const file = this.files.get(path);
    if (file) {
      return {
        path,
        name: basename(path),
        type: "file",
        mimeType: file.mimeType,
        size: file.content.length,
        createdAt: file.createdAt,
        updatedAt: file.updatedAt,
      };
    }
    if (this.dirs.has(path)) {
      return {
        path,
        name: basename(path),
        type: "directory",
        mimeType: "",
        size: 0,
        createdAt: 0,
        updatedAt: 0,
      };
    }
    return null;
  }

  async readDir(dir = "/"): Promise<FileInfo[]> {
    const prefix = dir === "/" ? "/" : `${dir.replace(/\/+$/, "")}/`;
    const entries = new Map<string, FileInfo>();
    for (const path of [...this.dirs, ...this.files.keys()]) {
      if (path === dir || !path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      const stat = await this.stat(path);
      if (stat) entries.set(path, stat);
    }
    return [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  async glob(pattern: string): Promise<FileInfo[]> {
    const exactSuffix = "/*.md";
    if (!pattern.endsWith(exactSuffix)) return [];
    const dir = pattern.slice(0, -exactSuffix.length);
    const prefix = `${dir}/`;
    const matches: FileInfo[] = [];
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest.endsWith(".md") || rest.includes("/")) continue;
      const stat = await this.stat(path);
      if (stat) matches.push(stat);
    }
    return matches.sort((a, b) => a.path.localeCompare(b.path));
  }

  async rm(
    path: string,
    opts?: { recursive?: boolean; force?: boolean },
  ): Promise<void> {
    if (this.files.delete(path)) return;
    if (!this.dirs.has(path)) {
      if (opts?.force) return;
      throw new Error(`ENOENT: ${path}`);
    }
    const prefix = `${path.replace(/\/+$/, "")}/`;
    if (
      !opts?.recursive &&
      [...this.files.keys(), ...this.dirs].some((entry) =>
        entry.startsWith(prefix),
      )
    ) {
      throw new Error(`ENOTEMPTY: ${path}`);
    }
    for (const file of [...this.files.keys()]) {
      if (file.startsWith(prefix)) this.files.delete(file);
    }
    for (const dir of [...this.dirs]) {
      if (dir === path || dir.startsWith(prefix)) this.dirs.delete(dir);
    }
  }

  async readFileBytes(): Promise<Uint8Array | null> {
    throw new Error("not implemented");
  }
  async writeFileBytes(): Promise<void> {
    throw new Error("not implemented");
  }
  async appendFile(path: string, content: string): Promise<void> {
    await this.writeFile(path, `${(await this.readFile(path)) ?? ""}${content}`);
  }
  async lstat(path: string): Promise<FileInfo | null> {
    return this.stat(path);
  }
  async cp(): Promise<void> {
    throw new Error("not implemented");
  }
  async mv(): Promise<void> {
    throw new Error("not implemented");
  }
  async symlink(): Promise<void> {
    throw new Error("not implemented");
  }
  async readlink(): Promise<string> {
    throw new Error("not implemented");
  }

  private ensureParent(path: string) {
    const parent = parentDir(path);
    if (!this.dirs.has(parent)) {
      throw new Error(`ENOENT: ${parent}`);
    }
  }
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "";
}

describe("memory references", () => {
  it("stores project memory as markdown files under the UserWorkspace memory root", async () => {
    const workspace = new FakeWorkspace();

    const first = await saveMemoryReference(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      topic: "project:liaoran:workflow:agent-tools",
      kind: "workflow",
      title: "Agent tool workflow",
      content: "Cloud only exposes tools that have runtime implementations.",
      agentId: "agent-1",
      agentTaskId: "run-1",
      now: new Date("2026-05-29T10:00:00.000Z"),
    });

    expect(first.created).toBe(true);
    expect(first.memory.path).toBe(
      `${MEMORY_ROOT}/projects/Memory-Project/project-liaoran-workflow-agent-tools.md`,
    );
    expect(first.memory.title).toBe("Agent tool workflow");
    expect(first.memory.status).toBe("active");

    const file = await workspace.readFile(first.memory.path);
    expect(file).toContain("name: project-liaoran-workflow-agent-tools");
    expect(file).toContain('description: "Agent tool workflow"');
    expect(file).toContain("metadata:");
    expect(file).toContain("  node_type: memory");
    expect(file).toContain("  type: project");
    expect(file).not.toContain("originSessionId");
    expect(file).toContain("  projectId: project-1");
    expect(file).toContain('  projectName: "Memory Project"');
    expect(file).toContain("  topic: project:liaoran:workflow:agent-tools");
    expect(file).toContain("  kind: workflow");
    expect(file).toContain("## Summary");

    const second = await saveMemoryReference(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      topic: "project:liaoran:workflow:agent-tools",
      kind: "workflow",
      title: "Agent tool workflow",
      content: "Memory tools persist as markdown files in UserWorkspace.",
      agentId: "agent-1",
      agentTaskId: "run-2",
      now: new Date("2026-05-29T11:00:00.000Z"),
    });

    expect(second.created).toBe(false);
    expect(second.memory.path).toBe(first.memory.path);
    const updated = await workspace.readFile(first.memory.path);
    expect(updated).not.toContain("originSessionId");
    expect(updated).toContain("  agentTaskId: run-2");
    expect(updated).toContain("## Update 2026-05-29");
    expect(updated).toContain("Memory tools persist");

    const index = await workspace.readFile(
      `${MEMORY_ROOT}/projects/Memory-Project/MEMORY.md`,
    );
    expect(index).toContain(
      "- [Agent tool workflow](project-liaoran-workflow-agent-tools.md)",
    );

    const memories = await recallMemoryReferences(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      query: "runtime implementations",
    });
    expect(memories.map((memory) => memory.path)).toEqual([first.memory.path]);
  });

  it("formats an empty recall result explicitly", () => {
    expect(formatMemoryReferences([])).toBe("(no matching memory references)");
  });

  it("auto-saves only durable high-confidence run memory candidates", async () => {
    const workspace = new FakeWorkspace();
    const result = await saveAgentRunMemoryReferences(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      taskId: "task-1",
      taskTitle: "Implement memory",
      taskDescription: "Make project memory visible.",
      summary: "Memory should be stored in the UserWorkspace.",
      agentId: "agent-1",
      agentTaskId: "run-1",
      agentName: "Developer",
      extractCandidates: async () => [
        {
          title: "Memory files live in UserWorkspace",
          topic: "project:liaoran:decision:userworkspace-memory",
          kind: "decision",
          content:
            "Project memory is stored as markdown under UserWorkspace /.liaoran/memory so users and agents share the same durable files.",
          confidence: 0.92,
        },
        {
          title: "Temporary progress",
          topic: "project:liaoran:fact:temporary-progress",
          kind: "fact",
          content: "The implementation is halfway done.",
          confidence: 0.4,
        },
      ],
    });

    expect(result.saved).toBe(1);
    expect(result.rejected).toBe(1);

    const memories = await recallMemoryReferences(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      query: "UserWorkspace",
    });
    expect(memories).toHaveLength(1);
    expect(memories[0]?.title).toBe("Memory files live in UserWorkspace");
    expect(memories[0]?.path).toContain(
      `${MEMORY_ROOT}/projects/Memory-Project/`,
    );
  });

  it("rejects auto-memory candidates that look like secrets", async () => {
    const workspace = new FakeWorkspace();

    const result = await saveAgentRunMemoryReferences(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      summary: "Never persist secrets.",
      agentId: "agent-1",
      agentTaskId: "run-1",
      extractCandidates: async () => [
        {
          title: "API key",
          topic: "project:secret:fact:api-key",
          kind: "fact",
          content: "Use apiKey=synthetic-example for requests.",
          confidence: 0.99,
        },
      ],
    });

    expect(result.saved).toBe(0);
    expect(result.rejected).toBe(1);
    expect(
      await recallMemoryReferences(workspace, {
        projectId: "project-1",
        projectName: "Memory Project",
      }),
    ).toEqual([]);
  });

  it("instructs auto-memory extraction to follow the user's language", () => {
    const prompt = buildAgentMemoryExtractionPrompt({
      projectId: "project-1",
      projectName: "Memory Project",
      taskTitle: "记忆需要符合用户语言",
      taskDescription: "用户希望 memory file 的标题和正文使用中文。",
      summary: "保存项目记忆时，标题和正文应该跟随用户主语言。",
      runComments: ["topic 仍然要用稳定 slug，方便合并。"],
    });

    expect(prompt).toContain(
      "Write title and content in the user's dominant language",
    );
    expect(prompt).toContain("Keep topic as a stable ASCII slug");
    expect(prompt).toContain("记忆需要符合用户语言");
  });

  it("soft-archives old memory files when the active cap is exceeded", async () => {
    const workspace = new FakeWorkspace();

    const first = await saveMemoryReference(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      topic: "project:liaoran:fact:first",
      title: "First memory",
      content: "First durable memory should be archived when it is oldest.",
      maxActiveReferences: 2,
      now: new Date("2020-01-01T00:00:00.000Z"),
    });
    await saveMemoryReference(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      topic: "project:liaoran:fact:second",
      title: "Second memory",
      content: "Second durable memory should stay active.",
      maxActiveReferences: 2,
      now: new Date("2021-01-01T00:00:00.000Z"),
    });
    const third = await saveMemoryReference(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
      topic: "project:liaoran:fact:third",
      title: "Third memory",
      content: "Third durable memory should stay active.",
      maxActiveReferences: 2,
      now: new Date("2022-01-01T00:00:00.000Z"),
    });

    expect(third.archivedMemories.map((memory) => memory.path)).toEqual([
      first.memory.path,
    ]);

    const archived = await workspace.readFile(first.memory.path);
    expect(archived).toContain("status: archived");
    expect(archived).toContain("archivedAt:");

    const recalled = await recallMemoryReferences(workspace, {
      projectId: "project-1",
      projectName: "Memory Project",
    });
    expect(recalled.map((memory) => memory.title).sort()).toEqual([
      "Second memory",
      "Third memory",
    ]);

    const index = await workspace.readFile(
      `${MEMORY_ROOT}/projects/Memory-Project/MEMORY.md`,
    );
    expect(index).not.toContain("First memory");
    expect(index).toContain("Second memory");
    expect(index).toContain("Third memory");
  });
});
