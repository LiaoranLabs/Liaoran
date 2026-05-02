import type { TaskStatus } from "@liaoran/shared";
import { useMemo } from "react";
import type { TranslationKey } from "@/locales/schema";
import { sortTasksByDueOrCreatedDesc } from "@/lib/task-order";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { QuickAddBar } from "./quick-add-bar";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskItem } from "./task-item";

interface TaskListPageProps {
  status: TaskStatus;
  titleKey: TranslationKey;
  subtitleKey?: TranslationKey;
  emptyKey: TranslationKey;
  showCapture?: boolean;
  /** Optional guide content rendered before capture/list controls. */
  intro?: React.ReactNode;
  /** Slot for status-specific actions rendered between QuickAddBar and the list. */
  belowCapture?: React.ReactNode;
  /** Optional custom zero-state for surfaces that need stronger onboarding. */
  emptyState?: React.ReactNode;
}

export function TaskListPage({
  status,
  titleKey,
  subtitleKey,
  emptyKey,
  showCapture,
  intro,
  belowCapture,
  emptyState,
}: TaskListPageProps) {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks({ status });
  const sortedTasks = useMemo(() => sortTasksByDueOrCreatedDesc(tasks), [tasks]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t(titleKey)}</h1>
        {subtitleKey && (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t(subtitleKey)}
          </p>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {intro && <div className="mb-4">{intro}</div>}
        {showCapture && (
          <div className="mb-4">
            <QuickAddBar />
          </div>
        )}
        {belowCapture && <div className="mb-4">{belowCapture}</div>}
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : sortedTasks.length === 0 ? (
          emptyState ?? (
            <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              {t(emptyKey)}
            </div>
          )
        ) : (
          <div className="flex flex-col gap-2">
            {sortedTasks.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
