import { z } from "zod";

export const ScheduleCategorySchema = z.enum([
  "task",
  "delivery",
  "maintenance",
  "runtime",
]);
export type ScheduleCategory = z.infer<typeof ScheduleCategorySchema>;

export const ScheduleEventSchema = z.object({
  id: z.string(),
  category: ScheduleCategorySchema,
  kind: z.enum([
    "task_reminder",
    "task_event",
    "dispatch_retry",
    "push_receipt",
    "reminder_integrity",
    "agent_schedule",
  ]),
  scheduledAt: z.iso.datetime().nullable(),
  targetId: z.string().nullable(),
  title: z.string().nullable(),
  callback: z.string().nullable(),
  intervalSeconds: z.number().positive().nullable(),
});
export type ScheduleEvent = z.infer<typeof ScheduleEventSchema>;

export const SchedulerStateSchema = z.object({
  alarmAt: z.iso.datetime().nullable(),
  events: z.array(ScheduleEventSchema),
  error: z.string().nullable(),
});
export type SchedulerState = z.infer<typeof SchedulerStateSchema>;
