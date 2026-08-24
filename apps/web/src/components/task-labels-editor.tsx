import type { Label, LabelKind } from "@liaoran/shared";
import {
  AtSign,
  Plus,
  Search,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
  LABEL_COLOR_OPTIONS,
  getLabelClasses,
  useAddTaskLabel,
  useCreateLabel,
  useDeleteLabel,
  useLabels,
  useRemoveTaskLabel,
  useTaskLabels,
} from "@/hooks/use-labels";
import { resolveChipHex } from "@/lib/chip-color";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";

const EDITOR_COPY = {
  label: {
    title: "task.detail.labels",
    addButton: "task.detail.addLabel",
    pickerPlaceholder: "task.detail.labelPickerPlaceholder",
    createFromQuery: "task.detail.createLabelFromQuery",
    empty: "task.detail.noLabelMatches",
  },
  context: {
    title: "task.detail.contexts",
    addButton: "task.detail.addContextButton",
    pickerPlaceholder: "task.detail.contextPickerPlaceholder",
    createFromQuery: "task.detail.createContextFromQuery",
    empty: "task.detail.noContextMatches",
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

function tagKey(name: string, kind: LabelKind): string {
  return normalizeTagName(name, kind).toLowerCase();
}

function matchesQuery(label: Label, kind: LabelKind, query: string): boolean {
  const q = query.trim().replace(/^@+/, "").toLowerCase();
  if (!q) return true;
  return displayTagName(label.name, kind)
    .replace(/^@+/, "")
    .toLowerCase()
    .includes(q);
}

function solidLabelColor(color: string | null | undefined): string | undefined {
  return resolveChipHex(color ?? undefined);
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
  hideTitle = false,
  kind = "label",
}: TaskLabelsEditorProps) {
  const { t } = useI18n();
  const copy = EDITOR_COPY[kind];
  const Icon = kind === "context" ? AtSign : Tag;
  const { data: serverTaskLabels = [] } = useTaskLabels(taskId, kind);
  const { data: allLabels = [] } = useLabels(kind);
  const create = useCreateLabel();
  const del = useDeleteLabel();
  const attach = useAddTaskLabel();
  const detach = useRemoveTaskLabel();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [createColor, setCreateColor] = useState("gray");
  const [deletedKeys, setDeletedKeys] = useState<Set<string>>(new Set());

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
              kind,
            } as unknown as Label)
          );
        })
      : serverTaskLabels;

  const visibleTaskLabels = useMemo(
    () =>
      taskLabels.filter((label) => !deletedKeys.has(tagKey(label.name, kind))),
    [deletedKeys, kind, taskLabels],
  );

  const taskLabelKeys = useMemo(
    () => new Set(visibleTaskLabels.map((label) => tagKey(label.name, kind))),
    [kind, visibleTaskLabels],
  );

  const pickerLabels = useMemo(() => {
    const byKey = new Map<string, Label>();
    for (const label of allLabels) {
      const key = tagKey(label.name, kind);
      if (!deletedKeys.has(key)) byKey.set(key, label);
    }
    for (const label of visibleTaskLabels) {
      const key = tagKey(label.name, kind);
      byKey.set(key, byKey.get(key) ?? label);
    }
    return Array.from(byKey.values()).sort((a, b) =>
      displayTagName(a.name, kind).localeCompare(displayTagName(b.name, kind)),
    );
  }, [allLabels, deletedKeys, kind, visibleTaskLabels]);

  const filteredLabels = useMemo(
    () => pickerLabels.filter((label) => matchesQuery(label, kind, query)),
    [kind, pickerLabels, query],
  );

  const selectedLabels = filteredLabels.filter((label) =>
    taskLabelKeys.has(tagKey(label.name, kind)),
  );
  const unselectedLabels = filteredLabels.filter(
    (label) => !taskLabelKeys.has(tagKey(label.name, kind)),
  );
  const normalizedQuery = normalizeTagName(query, kind);
  const exactQueryMatch = normalizedQuery
    ? pickerLabels.find((label) => tagKey(label.name, kind) === tagKey(normalizedQuery, kind))
    : undefined;
  const canCreate = normalizedQuery.length > 0 && !exactQueryMatch;

  function attachLabel(name: string, closeAfterAttach = false) {
    if (taskLabelKeys.has(tagKey(name, kind))) return;
    if (taskId === undefined) {
      onChange([...selectedNames, name]);
      if (closeAfterAttach) setOpen(false);
    } else {
      attach.mutate(
        { labelName: name, taskId, kind },
        { onSuccess: () => closeAfterAttach && setOpen(false) },
      );
    }
  }

  function detachLabel(name: string) {
    if (taskId === undefined) {
      const key = tagKey(name, kind);
      onChange(selectedNames.filter((n) => tagKey(n, kind) !== key));
    } else {
      detach.mutate({ labelName: name, taskId, kind });
    }
  }

  function toggleLabel(name: string) {
    if (taskLabelKeys.has(tagKey(name, kind))) {
      detachLabel(name);
    } else {
      attachLabel(name);
    }
  }

  async function commitQuery() {
    const name = normalizedQuery;
    if (!name) return;
    if (exactQueryMatch) {
      attachLabel(exactQueryMatch.name);
      setQuery("");
      return;
    }
    const label = await create.mutateAsync({
      kind,
      name,
      color: kind === "context" ? "blue" : createColor,
    });
    if (label) {
      const key = tagKey(label.name, kind);
      setDeletedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
    if (label) attachLabel(label.name);
    setQuery("");
  }

  function handlePermanentDelete(label: Label) {
    const key = tagKey(label.name, kind);
    const confirmed = window.confirm(
      t("labels.delete.permanentConfirm").replace(
        "{name}",
        displayTagName(label.name, kind),
      ),
    );
    if (!confirmed) return;
    del.mutate(
      { name: label.name },
      {
        onSuccess: () => {
          setDeletedKeys((prev) => new Set(prev).add(key));
          if (taskId === undefined) {
            onChange(selectedNames.filter((n) => tagKey(n, kind) !== key));
          }
        },
      },
    );
  }

  return (
    <div>
      {!hideTitle && (
        <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Icon className="h-3.5 w-3.5" />
          {t(copy.title)}
        </h3>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTaskLabels.map((label) => (
            <PopoverTrigger
              key={label.name}
              render={
                <button
                  type="button"
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs outline-none transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30 ${getLabelClasses(
                    label.color ?? (kind === "context" ? "blue" : undefined),
                  )}`}
                />
              }
            >
              <Icon className="h-3 w-3 shrink-0" />
              {/* Context chips render bare names — the @ prefix is the
                  icon's job here. */}
              <span>
                {kind === "context"
                  ? label.name.trim().replace(/^@+/, "")
                  : label.name}
              </span>
            </PopoverTrigger>
          ))}
          <PopoverTrigger
            render={
              <Button size="xs" variant="ghost" className="h-6 px-2 text-xs" />
            }
          >
            {visibleTaskLabels.length === 0 ? (
              <Icon className="h-3 w-3" />
            ) : (
              <Plus className="h-3 w-3" />
            )}
            {t(copy.addButton)}
          </PopoverTrigger>
        </div>
        <PopoverContent
          align="start"
          disableAnchorTracking
          className="w-72 gap-0 overflow-hidden p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposing(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitQuery();
                }
              }}
              placeholder={t(copy.pickerPlaceholder)}
              className="h-9 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
            />
          </div>
          {canCreate && (
            <CreatePickerPanel
              label={t(copy.createFromQuery).replace("{name}", normalizedQuery)}
              withColor={kind === "label"}
              color={createColor}
              onColorChange={setCreateColor}
              onCreate={commitQuery}
              disabled={create.isPending}
            />
          )}
          <div
            role="listbox"
            aria-multiselectable="true"
            className="max-h-72 overflow-y-auto overscroll-contain p-1"
          >
            {selectedLabels.map((label) => (
              <PickerRow
                key={`selected:${label.name}`}
                label={displayTagName(label.name, kind)}
                color={label.color ?? (kind === "context" ? "blue" : undefined)}
                icon={Icon}
                checked
                onClick={() => toggleLabel(label.name)}
                onDelete={() => handlePermanentDelete(label)}
                deleteLabel={t("labels.delete.action")}
                disabled={del.isPending}
              />
            ))}

            {selectedLabels.length > 0 && unselectedLabels.length > 0 && (
              <Separator className="my-1" />
            )}

            {unselectedLabels.map((label) => (
              <PickerRow
                key={label.name}
                label={displayTagName(label.name, kind)}
                color={label.color ?? (kind === "context" ? "blue" : undefined)}
                icon={Icon}
                onClick={() => toggleLabel(label.name)}
                onDelete={() => handlePermanentDelete(label)}
                deleteLabel={t("labels.delete.action")}
                disabled={del.isPending}
              />
            ))}

            {!canCreate && filteredLabels.length === 0 && (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t(copy.empty)}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function CreatePickerPanel({
  color,
  disabled,
  label,
  onColorChange,
  onCreate,
  withColor,
}: {
  color: string;
  disabled?: boolean;
  label: string;
  onColorChange: (value: string) => void;
  onCreate: () => void;
  withColor: boolean;
}) {
  return (
    <div className="border-b border-border p-1">
      {withColor && (
        <div className="flex items-center gap-1 px-2 pb-1 pt-2">
          {LABEL_COLOR_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onColorChange(option)}
              aria-label={`Set label color to ${option}`}
              aria-pressed={color === option}
              className={`flex size-5 items-center justify-center rounded-full border transition ${
                color === option
                  ? "border-primary ring-2 ring-ring/30"
                  : "border-border hover:border-foreground/30"
              }`}
            >
              <span
                aria-hidden="true"
                className="size-3 rounded-full"
                style={{ backgroundColor: solidLabelColor(option) }}
              />
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onCreate}
        disabled={disabled}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          <Plus className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
    </div>
  );
}

function PickerRow({
  checked = false,
  color,
  deleteLabel,
  disabled,
  icon: Icon,
  label,
  onClick,
  onDelete,
}: {
  checked?: boolean;
  color?: string | null;
  deleteLabel?: string;
  disabled?: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      role="option"
      aria-selected={checked}
      aria-checked={checked}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onClick={() => {
        if (!disabled) onClick();
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      }}
      className="group flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      <Checkbox
        checked={checked}
        tabIndex={-1}
        className="pointer-events-none"
        aria-hidden="true"
      />
      <Icon
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
        style={{ color: solidLabelColor(color) }}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {onDelete && (
        <button
          type="button"
          aria-label={deleteLabel}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          className="rounded p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-30"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
