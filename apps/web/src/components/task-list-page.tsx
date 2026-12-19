import type { TaskStatus } from "@liaoran/shared";
import type { TranslationKey } from "@/locales/schema";
import { FilteredTaskListBody } from "@/components/filters/filtered-task-list-view";
import { TaskFilterPanel } from "@/components/filters/task-filter-panel";
import { TaskSortMenu } from "@/components/task-sort-menu";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderScope } from "@/lib/task-order-scopes";
import { QuickAddBar } from "./quick-add-bar";

const STATUS_PAGE_DEFAULTS = { statuses: [] };

interface TaskListPageProps {
  status: TaskStatus;
  titleKey: TranslationKey;
  subtitleKey?: TranslationKey;
  headerExtras?: React.ReactNode;
  emptyKey: TranslationKey;
  showCapture?: boolean;

  intro?: React.ReactNode;

  belowCapture?: React.ReactNode;

  emptyState?: React.ReactNode;

  showSort?: boolean;
}

export function TaskListPage({
  status,
  titleKey,
  subtitleKey,
  headerExtras,
  emptyKey,
  showCapture,
  intro,
  belowCapture,
  emptyState,
  showSort = true,
}: TaskListPageProps) {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks({ status });

  const filters = useTaskFilters({
    pageKey: `status:${status}`,
    tasks,
    defaults: STATUS_PAGE_DEFAULTS,
  });

  return (
    <div className="task-page">
      <div className="task-page-heading">
        <div className="flex items-center gap-3">
          <h1 className="task-page-title ink-underline">{t(titleKey)}</h1>
          {headerExtras}
        </div>
        {subtitleKey && (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t(subtitleKey)}
          </p>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-(--page-pad) pb-8">
        {intro && <div className="mb-4">{intro}</div>}
        {showCapture && (
          <div className="mb-5">
            <QuickAddBar />
          </div>
        )}
        {belowCapture && <div className="mb-4">{belowCapture}</div>}
        <div className="mb-6">
          <TaskFilterPanel
            className="border-0 p-0"
            filters={filters}
            hiddenAxes={["status"]}
            projects={filters.projects}
            searchAccessory={
              showSort ? (
                <TaskSortMenu
                  value={filters.user.sortKeys}
                  onChange={filters.setSortKeys}
                />
              ) : undefined
            }
          />
        </div>
        {tasks.length === 0 && !isLoading && emptyState ? (
          emptyState
        ) : (
          <FilteredTaskListBody
            filtered={filters.filtered}
            isLoading={isLoading}
            emptyMessage={t(emptyKey)}
            orderScope={taskOrderScope.status(status)}
            sortKeys={filters.user.sortKeys}
          />
        )}
      </div>
    </div>
  );
}
