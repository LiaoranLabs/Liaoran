import type { PostgresSql } from "../db/postgres";

export async function addTaskParticipant(sql: PostgresSql, taskId: string, userId: string): Promise<void> {
  await sql.exec(
    `INSERT INTO task_members (task_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    taskId,
    userId,
  );
}
