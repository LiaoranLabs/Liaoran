import type { Task } from "@liaoran/shared";
import { useMemo } from "react";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskItem } from "./task-item";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { sortTasksByDueOrCreatedDesc } from "@/lib/task-order";

function startOfDay(value: Date) {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d;
}

function bucketByDate(tasks: Task[]): { overdue: Task[]; today: Task[] } {
  const now = startOfDay(new Date());
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  const overdue: Task[] = [];
  const today: Task[] = [];
  for (const task of tasks) {
    if (task.status === "done" || task.status === "archived") continue;
    if (!task.dueDate) continue;
    const due = startOfDay(new Date(task.dueDate));
    if (due.getTime() < now.getTime()) overdue.push(task);
    else if (due.getTime() < tomorrow.getTime()) today.push(task);
  }
  return {
    overdue: sortTasksByDueOrCreatedDesc(overdue),
    today: sortTasksByDueOrCreatedDesc(today),
  };
}

export function TodayPage() {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks();
  const { overdue, today } = useMemo(() => bucketByDate(tasks), [tasks]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("today.title")}</h1>
      </div>
      <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : (
          <>
            {overdue.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-sm font-medium text-red-400">
                  {t("today.overdue")}{" "}
                  <span className="text-xs text-muted-foreground">({overdue.length})</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {overdue.map((task) => (
                    <TaskItem key={task.id} task={task} />
                  ))}
                </div>
              </section>
            )}

            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">
                {t("today.today")}{" "}
                <span className="text-xs text-muted-foreground">({today.length})</span>
              </h2>
              {today.length === 0 ? (
                <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  {t("today.empty")}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {today.map((task) => (
                    <TaskItem key={task.id} task={task} />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
