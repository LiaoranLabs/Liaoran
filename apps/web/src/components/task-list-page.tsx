import type { TaskStatus } from "@liaoran/shared";
import type { TranslationKey } from "@/locales/schema";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { QuickAddBar } from "./quick-add-bar";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskItem } from "./task-item";

interface TaskListPageProps {
  status: TaskStatus;
  titleKey: TranslationKey;
  emptyKey: TranslationKey;
  showCapture?: boolean;
  /** Slot for status-specific actions rendered between QuickAddBar and the list. */
  belowCapture?: React.ReactNode;
}

export function TaskListPage({
  status,
  titleKey,
  emptyKey,
  showCapture,
  belowCapture,
}: TaskListPageProps) {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks({ status });

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t(titleKey)}</h1>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {showCapture && (
          <div className="mb-4">
            <QuickAddBar />
          </div>
        )}
        {belowCapture && <div className="mb-4">{belowCapture}</div>}
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : tasks.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t(emptyKey)}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tasks.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
