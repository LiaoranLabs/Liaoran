import { z } from "zod";
import { formatTranslation, translate, type Locale } from "./locales/index.ts";
import { NotificationSchema, TaskStatus } from "./schemas/index.ts";
import { formatDueDate } from "./util/due-date.ts";

export const TEAM_TASK_UPDATE_KIND = "team_task_updated";

const TeamTaskUpdatePayloadSchema = z.object({
  spaceId: z.string(),
  spaceName: z.string(),
  actorName: z.string(),
  taskTitle: z.string(),
  title: z.tuple([z.string(), z.string()]).optional(),
  description: z.string().nullable().optional(),
  comment: z.string().optional(),
  status: z.tuple([z.string(), z.string()]).optional(),
  dueDate: z.tuple([z.string().nullable(), z.string().nullable()]).optional(),
  assignment: z.enum(["assigned", "reassigned"]).optional(),
});

export type TeamTaskUpdatePayload = z.infer<typeof TeamTaskUpdatePayloadSchema>;

export const TeamTaskUpdateNotificationSchema = NotificationSchema.extend({
  kind: z.literal(TEAM_TASK_UPDATE_KIND),
  taskId: z.string().min(1),
  payload: TeamTaskUpdatePayloadSchema,
});

export type TeamTaskUpdateNotification = z.infer<typeof TeamTaskUpdateNotificationSchema>;

export function parseTeamTaskUpdates(rows: unknown[] = []): TeamTaskUpdateNotification[] {
  return rows.flatMap((row) => {
    const update = TeamTaskUpdateNotificationSchema.safeParse(row);
    return update.success ? [update.data] : [];
  });
}

export function formatTeamTaskUpdate(locale: Locale, update: TeamTaskUpdatePayload) {
  const title = formatTranslation(locale, update.comment !== undefined ? "liaoran.bell.teamTaskComment" : "liaoran.bell.teamTaskUpdate", {
    actor: update.actorName,
    title: update.taskTitle,
  });
  const changes = [update.spaceName];
  if (update.title) {
    const [from, to] = update.title;
    changes.push(formatTranslation(locale, "liaoran.bell.teamTaskTitle", { from, to }));
  }
  if (update.description !== undefined) {
    changes.push(update.description
      ? formatTranslation(locale, "liaoran.bell.teamTaskDescription", { text: update.description })
      : translate(locale, "liaoran.bell.teamTaskDescriptionCleared"));
  }
  if (update.comment) changes.push(update.comment);
  if (update.status) {
    const [from, to] = update.status.map((value) => {
      const status = TaskStatus.safeParse(value);
      return status.success ? translate(locale, `task.status.${status.data}`) : value;
    });
    changes.push(formatTranslation(locale, "liaoran.bell.teamTaskStatus", { from, to }));
  }
  if (update.dueDate) {
    const [from, to] = update.dueDate.map((value) =>
      formatDueDate(value) || translate(locale, "liaoran.bell.noDueDate"),
    );
    changes.push(formatTranslation(locale, "liaoran.bell.teamTaskDueDate", { from, to }));
  }
  if (update.assignment)
    changes.push(translate(
      locale,
      update.assignment === "assigned" ? "liaoran.bell.teamTaskAssigned" : "liaoran.bell.teamTaskReassigned",
    ));
  return { title, preview: changes.join(" · ") };
}
