import { Type } from "@sinclair/typebox";
import { asSchema } from "ai";
import { describe, expect, it } from "vitest";
import taskAgentSource from "../src/agent/liaoran-task-agent.ts?raw";
import { buildToolSet, type ToolDeps } from "../src/lib/agent-tools";
import { createSandboxTool } from "../src/lib/agent-tools/sandbox";
import { typeboxSchema } from "../src/lib/agent-tools/schema";

describe("typeboxSchema", () => {
  const schema = typeboxSchema(
    Type.Object({
      command: Type.String(),
      count: Type.Optional(Type.Number()),
    }),
  );

  it("rejects missing required fields with a readable error", async () => {
    const result = await schema.validate!({});
    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.error.message).toContain("/command");
  });

  it("rejects wrong field types", async () => {
    const result = await schema.validate!({ command: 42 });
    expect(result.success).toBe(false);
  });

  it("accepts valid input with optional fields omitted", async () => {
    const result = await schema.validate!({ command: "ls" });
    expect(result).toEqual({ success: true, value: { command: "ls" } });
  });

  it("repairs a JSON-stringified array field (model double-encoding)", async () => {
    // Reproduces the task_update contexts failure: the model sent
    // contexts as a JSON string instead of an array.
    const gtd = typeboxSchema(
      Type.Object({
        taskId: Type.String(),
        contexts: Type.Optional(
          Type.Union([Type.Array(Type.String()), Type.Null()]),
        ),
      }),
    );
    expect(
      await gtd.validate!({
        taskId: "t1",
        contexts: '["@computer", "@errands"]',
      }),
    ).toEqual({
      success: true,
      value: { taskId: "t1", contexts: ["@computer", "@errands"] },
    });
    // Garbage strings still fail.
    const bad = await gtd.validate!({ taskId: "t1", contexts: "not-json" });
    expect(bad.success).toBe(false);
  });

  it("never rewrites valid strings that merely look like JSON", async () => {
    const noteSchema = typeboxSchema(Type.Object({ note: Type.String() }));
    expect(await noteSchema.validate!({ note: '["a"]' })).toEqual({
      success: true,
      value: { note: '["a"]' },
    });
  });

  it("normalizes a missing argument to {} (codemode `tools.foo()` calls)", async () => {
    const allOptional = typeboxSchema(
      Type.Object({ includeArchived: Type.Optional(Type.Boolean()) }),
    );
    expect(await allOptional.validate!(undefined)).toEqual({
      success: true,
      value: {},
    });
    // Required fields still fail — as a readable error, not a crash.
    const result = await schema.validate!(undefined);
    expect(result.success).toBe(false);
  });
});

describe("cloud tool input validation", () => {
  it("sandbox rejects a no-args call at the schema layer", async () => {
    const tool = createSandboxTool({ sandbox: {} } as never)!;
    const result = await asSchema(tool.inputSchema).validate!({});
    expect(result.success).toBe(false);
  });

  // Structural guard: bare `jsonSchema()` carries no validate function,
  // so a tool builder regressing to it fails here — the exact gap that
  // let `sandbox (no args)` provision a container just to fail.
  it("every registered tool ships a validating input schema", () => {
    const tools = buildToolSet({
      db: undefined,
      billingEnv: undefined,
      controlDb: undefined,
      workspace: undefined,
      userId: "u1",
      userName: null,
      agentId: "a1",
      agentName: null,
      agentTaskId: "at1",
      broadcast: async () => {},
      braveSearchApiKey: "k",
      sandbox: { blockedReason: "structural test" },
    } as unknown as ToolDeps);
    expect(Object.keys(tools).length).toBeGreaterThanOrEqual(15);
    for (const [name, tool] of Object.entries(tools)) {
      expect(
        asSchema(tool.inputSchema).validate,
        `${name} has no runtime input validation — use typeboxSchema, not jsonSchema`,
      ).toBeTypeOf("function");
    }
  });

  // Inline tools aren't reachable through the registry; pin the task
  // agent's delegate tool at the source level.
  it("the task agent defines inline tools with typeboxSchema", () => {
    expect(taskAgentSource).toContain("typeboxSchema(");
    expect(taskAgentSource).not.toMatch(/\bjsonSchema[<(]/);
  });
});
