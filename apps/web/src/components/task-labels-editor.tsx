import type { Label } from "@liaoran/shared";
import { Plus, Tag, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  getLabelClasses,
  LABEL_COLOR_OPTIONS,
  useAddTaskLabel,
  useCreateLabel,
  useDeleteLabel,
  useLabels,
  useRemoveTaskLabel,
  useTaskLabels,
} from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";

export function TaskLabelsEditor({
  taskId,
  projectId,
  hideTitle = false,
}: {
  taskId: string;
  projectId: string | null;
  hideTitle?: boolean;
}) {
  const { t } = useI18n();
  const { data: taskLabels = [] } = useTaskLabels(taskId);
  const { data: projectLabels = [] } = useLabels(projectId);
  const create = useCreateLabel();
  const del = useDeleteLabel();
  const attach = useAddTaskLabel();
  const detach = useRemoveTaskLabel();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [color, setColor] = useState<string>("gray");

  const taskLabelIds = new Set(taskLabels.map((l) => l.id));
  const available = projectLabels.filter((l) => !taskLabelIds.has(l.id));

  async function commitNew() {
    const name = draft.trim();
    if (!name) return;
    const exact = projectLabels.find(
      (l) => l.name.toLowerCase() === name.toLowerCase(),
    );
    let label: Label | undefined = exact;
    if (!exact) {
      label = await create.mutateAsync({ projectId, name, color });
    }
    if (label) {
      await attach.mutateAsync({ labelId: label.id, taskId });
    }
    setDraft("");
  }

  return (
    <div>
      {!hideTitle && (
        <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Tag className="h-3.5 w-3.5" />
          {t("task.detail.labels")}
        </h3>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {taskLabels.map((label) => (
          <span
            key={label.id}
            className={`group inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${getLabelClasses(
              label.color,
            )}`}
          >
            {label.name}
            <button
              type="button"
              onClick={() => detach.mutate({ labelId: label.id, taskId })}
              className="opacity-0 transition group-hover:opacity-100"
              aria-label={t("task.detail.removeLabel")}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="xs" variant="ghost" className="h-6 px-2 text-xs">
              <Plus className="h-3 w-3" />
              {t("task.detail.addLabel")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-2">
            <div className="space-y-2">
              {available.length > 0 && (
                <div className="space-y-0.5">
                  {available.map((label) => (
                    <div
                      key={label.id}
                      className={`group flex items-center justify-between rounded px-2 py-1 text-xs ${getLabelClasses(
                        label.color,
                      )}`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          attach.mutate(
                            { labelId: label.id, taskId },
                            { onSuccess: () => setOpen(false) },
                          );
                        }}
                        className="flex-1 text-left"
                      >
                        {label.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => del.mutate({ id: label.id, projectId })}
                        className="opacity-0 transition group-hover:opacity-100"
                        aria-label={t("task.detail.deleteLabel")}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-col gap-1.5 border-t border-border pt-2">
                <label className="text-[11px] text-muted-foreground">
                  {t("task.detail.newLabel")}
                </label>
                <div className="flex gap-1">
                  {LABEL_COLOR_OPTIONS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`h-4 w-4 rounded-full border ${getLabelClasses(c)} ${
                        color === c ? "ring-2 ring-foreground/30" : ""
                      }`}
                      aria-label={c}
                    />
                  ))}
                </div>
                <div className="flex gap-1">
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitNew();
                      }
                    }}
                    placeholder={t("task.detail.newLabelPlaceholder")}
                    className="h-7 text-xs"
                  />
                  <Button
                    size="xs"
                    onClick={commitNew}
                    disabled={!draft.trim() || create.isPending}
                  >
                    {t("common.save")}
                  </Button>
                </div>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
