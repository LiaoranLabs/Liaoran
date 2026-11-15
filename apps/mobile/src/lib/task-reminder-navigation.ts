import type { SpaceSummary } from "@liaoran/shared";

export function taskReminderNavigation(
  data: Record<string, unknown> | null | undefined,
  spaces: SpaceSummary[],
  userId: string,
): { space: SpaceSummary; url: string; unavailable: boolean } | null {
  if (!data || data.type !== "task_reminder") return null;
  const personal = spaces.find(
    (space) => space.kind === "personal" && space.id === userId,
  );
  const requested =
    typeof data.spaceId === "string" && data.spaceId ? data.spaceId : userId;
  const space = spaces.find((entry) => entry.id === requested) ?? personal;
  if (!space) return null;
  const unavailable = space.id !== requested;
  const url =
    !unavailable && typeof data.taskId === "string" && data.taskId
      ? `/tasks/${encodeURIComponent(data.taskId)}`
      : "/(tabs)/inbox";
  return { space, url, unavailable };
}
