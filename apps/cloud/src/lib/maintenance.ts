import { errorMessage, log } from "./log";

export async function runMaintenance(
  tasks: Record<string, Promise<unknown> | null>,
  alert: (subject: string, details: string[]) => Promise<unknown>,
): Promise<void> {
  const names = Object.keys(tasks);
  const results = await Promise.allSettled(Object.values(tasks));
  const failed = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [
          {
            task: names[index],
            reason: result.reason,
            error: errorMessage(result.reason),
            errors:
              result.reason instanceof AggregateError
                ? result.reason.errors.map(errorMessage)
                : [],
          },
        ]
      : [],
  );
  if (!failed.length) return;
  for (const { task, error, errors } of failed)
    log.warn("maintenance", "scheduled task failed", { task, error, errors });
  const message = `Scheduled maintenance failed: ${failed.map(({ task }) => task).join(", ")}`;
  await alert(
    message,
    failed.map(({ task, error, errors }) =>
      [`${task}: ${error}`, ...errors].join("\n"),
    ),
  ).catch((error) =>
    log.warn("maintenance", "alert failed", { error: errorMessage(error) }),
  );
  throw new AggregateError(
    failed.map(({ reason }) => reason),
    message,
  );
}
