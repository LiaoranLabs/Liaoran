import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { QuickAddBar } from "@/components/quick-add-bar";
import { TaskItem } from "@/components/task-item";

export default function InboxPage() {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks({ status: "inbox" });

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("inbox.title")}</h1>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mb-4">
          <QuickAddBar />
        </div>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : tasks.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("inbox.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tasks.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
