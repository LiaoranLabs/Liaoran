import { describe, expect, it } from "vitest";
import {
  buildArchiveSectionOp,
  buildCreateSectionOp,
  buildUnarchiveSectionOp,
  buildUpdateSectionOp,
} from "../src/routes/section-oplog";

describe("section oplog route builders", () => {
  it("builds a create op with a stable entity id", async () => {
    const op = await buildCreateSectionOp({
      input: {
        projectId: "project-1",
        title: "Inbox",
        description: null,
        orderNum: 1,
      },
      now: "2026-06-28T00:00:00.000Z",
      sectionId: "section-1",
    });

    expect(op).toMatchObject({
      clientId: "rest:sections",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      createdAt: "2026-06-28T00:00:00.000Z",
    });
    expect(op.payload.statements).toEqual([
      {
        sql: "INSERT INTO sections (id, project_id, title, description, order_num, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [
          "section-1",
          "project-1",
          "Inbox",
          null,
          1,
          "2026-06-28T00:00:00.000Z",
          "2026-06-28T00:00:00.000Z",
        ],
      },
    ]);
    expect(op.payloadHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(op.opId).toContain("section:create:section-1:");
  });

  it("builds update, archive, and unarchive ops", async () => {
    const update = await buildUpdateSectionOp({
      sectionId: "section-1",
      input: { title: "Renamed" },
      now: "2026-06-28T00:01:00.000Z",
    });
    expect(update.kind).toBe("exec");
    expect(update.payload.statements[0]).toEqual({
      sql: "UPDATE sections SET updated_at = ?, title = ? WHERE id = ?",
      params: [
        "2026-06-28T00:01:00.000Z",
        "Renamed",
        "section-1",
      ],
    });

    const archive = await buildArchiveSectionOp({
      sectionId: "section-1",
      now: "2026-06-28T00:02:00.000Z",
    });
    expect(archive.kind).toBe("exec");
    expect(archive.payload.statements[0]).toEqual({
      sql: "UPDATE sections SET updated_at = ?, archived_at = ? WHERE id = ?",
      params: [
        "2026-06-28T00:02:00.000Z",
        "2026-06-28T00:02:00.000Z",
        "section-1",
      ],
    });

    const unarchive = await buildUnarchiveSectionOp({
      sectionId: "section-1",
      now: "2026-06-28T00:03:00.000Z",
    });
    expect(unarchive.kind).toBe("exec");
    expect(unarchive.payload.statements[0]).toEqual({
      sql: "UPDATE sections SET updated_at = ?, archived_at = ? WHERE id = ?",
      params: ["2026-06-28T00:03:00.000Z", null, "section-1"],
    });
  });
});
