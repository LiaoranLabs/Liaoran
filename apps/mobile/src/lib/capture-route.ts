import type { ProjectFilterValue } from "./task-filters";

interface CaptureRouteOptions {
  dueDate?: Date | null;
  project?: ProjectFilterValue;
}

export function captureRoute({
  dueDate,
  project,
}: CaptureRouteOptions = {}): string {
  const params: string[] = [];
  if (dueDate) {
    params.push(`dueDate=${encodeURIComponent(dueDate.toISOString())}`);
  }
  if (typeof project === "string" && project.length > 0) {
    params.push(`projectId=${encodeURIComponent(project)}`);
  }
  return params.length > 0 ? `/capture?${params.join("&")}` : "/capture";
}
