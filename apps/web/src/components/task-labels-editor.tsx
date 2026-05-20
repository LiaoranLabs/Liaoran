import type { Label, LabelKind } from "@liaoran/shared";
import { AtSign, Plus, Tag, Trash2, X } from "lucide-react";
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
import { isImeComposing } from "@/lib/keyboard";

const EDITOR_COPY = {
  label: {
    title: "task.detail.labels",
    addButton: "task.detail.addLabel",
    newItem: "task.detail.newLabel",
    placeholder: "task.detail.newLabelPlaceholder",
    remove: "task.detail.removeLabel",
    delete: "task.detail.deleteLabel",
  },
  context: {
    title: "task.detail.contexts",
    addButton: "task.detail.addContextButton",
    newItem: "task.detail.newContext",
    placeholder: "task.detail.addContext",
    remove: "task.detail.deleteContext",
    delete: "task.detail.deleteContext",
  },
} as const;

function normalizeTagName(name: string, kind: LabelKind): string {
  const trimmed = name.trim();
  if (kind !== "context") return trimmed;
  const withoutPrefix = trimmed.replace(/^@+/, "");
  return withoutPrefix ? `@${withoutPrefix}` : "";
}

function displayTagName(name: string, kind: LabelKind): string {
  return kind === "context" ? normalizeTagName(name, kind) : name;
}

type TaskLabelsEditorProps = {
  projectId: string | null;
  hideTitle?: boolean;
  kind?: LabelKind;
} & (
  | {
      /** Attached mode — the task already exists server-side, so
       *  attach/detach call the mutation hooks. */
      taskId: string;
      selectedNames?: never;
      onChange?: never;
    }
  | {
      /** Controlled (draft) mode — used by the create-task dialog
       *  where there's no task yet. Selection lives in `selectedNames`;
       *  caller persists labels after task creation. */
      taskId?: undefined;
      selectedNames: string[];
      onChange: (next: string[]) => void;
    }
);

export function TaskLabelsEditor({
  taskId,
  selectedNames,
  onChange,
  projectId,
  hideTitle = false,
  kind = "label",
}: TaskLabelsEditorProps) {
  const { t } = useI18n();
  const copy = EDITOR_COPY[kind];
  const Icon = kind === "context" ? AtSign : Tag;
  const { data: serverTaskLabels = [] } = useTaskLabels(taskId, kind);
  const { data: allLabels = [] } = useLabels(undefined, kind);
  const create = useCreateLabel();
  const del = useDeleteLabel();
  const attach = useAddTaskLabel();
  const detach = useRemoveTaskLabel();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [color, setColor] = useState<string>("gray");

  // In draft mode, "current labels" is the controlled selectedNames
  // resolved against allLabels (so we get colors/etc.). Names not in
  // allLabels yet (e.g., a context the user is about to create) fall
  // back to a synthetic Label-shaped object.
  const taskLabels: Label[] =
    taskId === undefined
      ? selectedNames.map((name) => {
          const known = allLabels.find(
            (l) =>
              normalizeTagName(l.name, kind).toLowerCase() ===
              normalizeTagName(name, kind).toLowerCase(),
          );
          return (
            known ??
            ({
              name,
              color: null,
              projectId,
              kind,
            } as unknown as Label)
          );
        })
      : serverTaskLabels;

  const taskLabelNames = new Set(
    taskLabels.map((label) => normalizeTagName(label.name, kind).toLowerCase()),
  );
  const candidateLabels = allLabels;
  const available = candidateLabels.filter(
    (label) =>
      !taskLabelNames.has(normalizeTagName(label.name, kind).toLowerCase()),
  );

  function attachLabel(name: string) {
    if (taskId === undefined) {
      onChange([...selectedNames, name]);
      setOpen(false);
    } else {
      attach.mutate(
        { labelName: name, taskId, kind },
        { onSuccess: () => setOpen(false) },
      );
    }
  }

  function detachLabel(name: string) {
    if (taskId === undefined) {
      onChange(selectedNames.filter((n) => n !== name));
    } else {
      detach.mutate({ labelName: name, taskId, kind });
    }
  }

  async function commitNew() {
    const name = normalizeTagName(draft, kind);
    if (!name) return;
    const exact = candidateLabels.find(
      (label) =>
        normalizeTagName(label.name, kind).toLowerCase() === name.toLowerCase(),
    );
    let label: Label | undefined = exact;
    if (!exact) {
      label = await create.mutateAsync({
        projectId,
        kind,
        name,
        color: kind === "context" ? "blue" : color,
      });
    }
    if (label) attachLabel(label.name);
    setDraft("");
    setOpen(false);
  }

  return (
    <div>
      {!hideTitle && (
        <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Icon className="h-3.5 w-3.5" />
          {t(copy.title)}
        </h3>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {taskLabels.map((label) => (
          <span
            key={label.name}
            className={`group inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${getLabelClasses(
              label.color ?? (kind === "context" ? "blue" : undefined),
            )}`}
          >
            {displayTagName(label.name, kind)}
            <button
              type="button"
              onClick={() => detachLabel(label.name)}
              className="opacity-0 transition group-hover:opacity-100"
              aria-label={t(copy.remove)}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button size="xs" variant="ghost" className="h-6 px-2 text-xs" />
            }
          >
            <Plus className="h-3 w-3" />
            {t(copy.addButton)}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-2">
            <div className="space-y-2">
              {available.length > 0 && (
                <div className="space-y-0.5">
                  {available.map((label) => (
                    <div
                      key={label.name}
                      className={`group flex items-center justify-between rounded px-2 py-1 text-xs ${getLabelClasses(
                        label.color ?? (kind === "context" ? "blue" : undefined),
                      )}`}
                    >
                      <button
                        type="button"
                        onClick={() => attachLabel(label.name)}
                        className="flex-1 text-left"
                      >
                        {displayTagName(label.name, kind)}
                      </button>
                      <button
                        type="button"
                        onClick={() => del.mutate({ name: label.name, projectId })}
                        className="opacity-0 transition group-hover:opacity-100"
                        aria-label={t(copy.delete)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-col gap-1.5 border-t border-border pt-2">
                <label className="text-xs text-muted-foreground">
                  {t(copy.newItem)}
                </label>
                {kind === "label" && (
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
                )}
                <div className="flex gap-1">
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeComposing(e)) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitNew();
                      }
                    }}
                    placeholder={t(copy.placeholder)}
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
