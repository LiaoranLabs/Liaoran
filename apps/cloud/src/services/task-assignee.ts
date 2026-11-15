import { HTTPException } from "hono/http-exception";
import type { PostgresSql } from "../db/postgres";

export class TaskAssigneeError extends HTTPException {
  readonly code = "invalid_task_assignee";
  constructor() {
    super(422, { message: "Choose an active organization member or an agent from this space." });
  }
}

export async function resolveTaskAssignee(
  sql: PostgresSql,
  tenantId: string,
  assigneeId: string | null | undefined,
  actorUserId?: string,
): Promise<{ assigneeId: string | null; human: boolean }> {
  const targetId = assigneeId === undefined ? actorUserId ?? null : assigneeId;
  const [target] = await sql.exec<{
    tenantKind: string;
    kind: string | null;
    active: boolean;
    member: boolean;
    bot: boolean;
  }>(
    `SELECT t.kind AS "tenantKind", u.kind,
       (u.deleted_at IS NULL AND u.deletion_requested_at IS NULL) AS active,
       EXISTS (SELECT 1 FROM organization_members m WHERE t.kind = 'organization'
         AND m.organization_id = t.id AND m.user_id = $2) AS member,
       EXISTS (SELECT 1 FROM agents a WHERE t.kind = 'organization'
         AND a.id = $2 AND a.bot_config IS NOT NULL) AS bot
     FROM "user" t LEFT JOIN "user" u ON u.id = $2 WHERE t.id = $1`,
    tenantId, targetId,
  );
  if (target?.tenantKind !== "organization")
    return { assigneeId: assigneeId ?? null, human: false };
  if (targetId === null) return { assigneeId: null, human: false };
  if (target?.kind === "person" && target.active && target.member)
    return { assigneeId: targetId, human: true };
  if (target?.kind == null && target?.bot)
    return { assigneeId: targetId, human: false };
  throw new TaskAssigneeError();
}
