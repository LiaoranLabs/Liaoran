import { errorMessage, log } from "./log";

export async function runMaintenance(
  tasks: Record<string, Promise<unknown> | null>,
): Promise<void> {
  const names = Object.keys(tasks);
  const results = await Promise.allSettled(Object.values(tasks));
  const failed = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [{ task: names[index], reason: result.reason }]
      : [],
  );
  for (const { task, reason } of failed)
    log.warn("maintenance", "scheduled task failed", {
      task,
      error: errorMessage(reason),
      ...(reason instanceof AggregateError
        ? { errors: reason.errors.map(errorMessage) }
        : {}),
    });
  if (failed.length)
    throw new AggregateError(
      failed.map(({ reason }) => reason),
      `Scheduled maintenance failed: ${failed.map(({ task }) => task).join(", ")}`,
    );
}
