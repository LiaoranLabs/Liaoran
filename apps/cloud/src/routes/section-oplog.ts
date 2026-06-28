import { buildClientSyncOp, type ClientSyncOp } from "@liaoran/shared";

const SECTION_REST_CLIENT_ID = "rest:sections";
type SectionCreateInput = {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
};
type SectionUpdateInput = {
  title?: string;
  description?: string | null;
  orderNum?: number | null;
  isCollapsed?: boolean | null;
  archivedAt?: string | null;
};

function opClock(now: string): string {
  return `${now}:0000:${SECTION_REST_CLIENT_ID}`;
}

function opId(parts: string[], now: string): string {
  return [...parts, now].join(":");
}

export async function buildCreateSectionOp(params: {
  sectionId: string;
  input: SectionCreateInput;
  now: string;
}): Promise<ClientSyncOp> {
  return buildClientSyncOp({
    opId: opId(["section", "create", params.sectionId], params.now),
    clientId: SECTION_REST_CLIENT_ID,
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO sections (id, project_id, title, description, order_num, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          params: [
            params.sectionId,
            params.input.projectId,
            params.input.title,
            params.input.description ?? null,
            params.input.orderNum ?? null,
            params.now,
            params.now,
          ],
        },
      ],
    },
    hlc: opClock(params.now),
    createdAt: params.now,
  });
}

export async function buildUpdateSectionOp(params: {
  sectionId: string;
  input: SectionUpdateInput;
  now: string;
}): Promise<ClientSyncOp> {
  const assignments: string[] = ["updated_at = ?"];
  const values: Array<string | number | boolean | null> = [params.now];
  if (params.input.title !== undefined) {
    assignments.push("title = ?");
    values.push(params.input.title);
  }
  if (params.input.description !== undefined) {
    assignments.push("description = ?");
    values.push(params.input.description);
  }
  if (params.input.orderNum !== undefined) {
    assignments.push("order_num = ?");
    values.push(params.input.orderNum);
  }
  if (params.input.isCollapsed !== undefined) {
    assignments.push("is_collapsed = ?");
    values.push(params.input.isCollapsed);
  }
  if (params.input.archivedAt !== undefined) {
    assignments.push("archived_at = ?");
    values.push(params.input.archivedAt);
  }
  values.push(params.sectionId);

  return buildClientSyncOp({
    opId: opId(["section", "update", params.sectionId], params.now),
    clientId: SECTION_REST_CLIENT_ID,
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: `UPDATE sections SET ${assignments.join(", ")} WHERE id = ?`,
          params: values,
        },
      ],
    },
    hlc: opClock(params.now),
    createdAt: params.now,
  });
}

export function buildArchiveSectionOp(params: {
  sectionId: string;
  now: string;
}): Promise<ClientSyncOp> {
  return buildUpdateSectionOp({
    sectionId: params.sectionId,
    input: { archivedAt: params.now },
    now: params.now,
  });
}

export function buildUnarchiveSectionOp(params: {
  sectionId: string;
  now: string;
}): Promise<ClientSyncOp> {
  return buildUpdateSectionOp({
    sectionId: params.sectionId,
    input: { archivedAt: null },
    now: params.now,
  });
}
