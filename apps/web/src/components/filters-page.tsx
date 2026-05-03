import type { Task } from "@liaoran/shared";
import { AtSign, Pencil, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { LabelRenamePopover } from "./label-rename-popover";
import { FILTERS } from "./filters";
import { FilteredTaskListShell } from "./filters/filtered-task-list-view";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useLabelTasks, useLabelsWithCounts } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { applyFilters } from "@/lib/task-filters";
import { resolveChipHex } from "@/lib/chip-color";
import { cn } from "@/lib/utils";

function chipIconColorStyle(color: string | null | undefined) {
  const hex = resolveChipHex(color);
  if (!hex) return undefined;
  return { color: hex.length === 7 ? `${hex}cc` : hex };
}

export function FiltersPage() {
  const { t } = useI18n();

  // Server hides archived by default; fetch with includeArchived so the user's
  // status toolbar can opt them in client-side.
  const { data: allTasks = [], isLoading: tasksLoading } = useTasks({
    includeArchived: true,
  });
  const { data: labels = [] } = useLabelsWithCounts(undefined);
  const { data: contextLabels = [] } = useLabelsWithCounts(undefined, "context");
  const { data: projects = [] } = useProjects();

  const filters = useTaskFilters({
    tasks: allTasks,
    projects,
  });

  // Label/context chip selection swaps the task source. The hook's `filtered`
  // is computed against `allTasks`, so we re-apply user filters against the
  // chip-selected source and override `filtered` in the controller below.
  const { data: labelTasks = [] } = useLabelTasks(filters.user.labelName ?? null);
  const { data: contextTasks = [] } = useLabelTasks(filters.user.contextName ?? null);

  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    kind: "label" | "context";
  } | null>(null);

  // Counts for the built-in chip badges. Use the unfiltered all-tasks set so
  // users see the absolute population (matches existing behaviour).
  const builtInCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of FILTERS) {
      out[f.key] = allTasks.filter(f.match).length;
    }
    return out;
  }, [allTasks]);

  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, { id: p.id, name: p.name });
    return m;
  }, [projects]);

  const tasksForList: Task[] = filters.user.labelName
    ? labelTasks
    : filters.user.contextName
      ? contextTasks
      : allTasks;

  const filteredForList = useMemo(
    () => applyFilters(tasksForList, {}, filters.user, new Date(), { projectsById }),
    [tasksForList, filters.user, projectsById],
  );

  const controller = useMemo(
    () => ({ ...filters, filtered: filteredForList }),
    [filters, filteredForList],
  );

  const beforeList = (
    <div className="flex flex-col">
      {/* Built-in filter chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.builtIn")}
        </span>
        {FILTERS.map((f) => {
          const Icon = f.icon;
          const active = filters.user.builtInFilterKey === f.key;
          const count = builtInCounts[f.key] ?? 0;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() =>
                filters.setBuiltInFilterKey(active ? null : f.key)
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
                active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
              )}
            >
              <Icon className="h-3 w-3" />
              <span>{t(f.labelKey)}</span>
              <span className="text-muted-foreground/70">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Label chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.labels")}
        </span>
        <button
          type="button"
          onClick={() => filters.setLabelName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            filters.user.labelName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allLabels")}
        </button>
        {labels.map((label) => {
          const active = filters.user.labelName === label.name;
          return (
            <div key={label.name} className="group relative inline-flex items-center">
              <button
                type="button"
                onClick={() =>
                  filters.setLabelName(active ? null : label.name)
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 pr-6 text-xs transition",
                  active
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                )}
              >
                <Tag className="h-3 w-3" style={chipIconColorStyle(label.color)} />
                <span>{label.name}</span>
                <span className="text-muted-foreground/70">{label.taskCount}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameTarget({ name: label.name, kind: "label" });
                }}
                aria-label={t("labels.rename.action")}
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-foreground"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Context chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.contexts")}
        </span>
        <button
          type="button"
          onClick={() => filters.setContextName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            filters.user.contextName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allContexts")}
        </button>
        {contextLabels.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("filters.contextsEmpty")}
          </span>
        ) : (
          contextLabels.map((context) => {
            const active = filters.user.contextName === context.name;
            return (
              <div key={context.name} className="group relative inline-flex items-center">
                <button
                  type="button"
                  onClick={() =>
                    filters.setContextName(active ? null : context.name)
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 pr-6 text-xs transition",
                    active
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                  )}
                >
                  <AtSign
                    className="h-3 w-3"
                    style={chipIconColorStyle(context.color)}
                  />
                  <span>{context.name.replace(/^@+/, "")}</span>
                  <span className="text-muted-foreground/70">
                    {context.taskCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenameTarget({ name: context.name, kind: "context" });
                  }}
                  aria-label={t("labels.rename.action")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      <FilteredTaskListShell
        title={t("filters.title")}
        filters={controller}
        isLoading={tasksLoading}
        projects={projects}
        hiddenAxes={["label", "context"]}
        beforeList={beforeList}
      />
      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label" && filters.user.labelName === oldName) {
              filters.setLabelName(newName);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === oldName) {
              filters.setContextName(newName);
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label" && filters.user.labelName === name) {
              filters.setLabelName(null);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === name) {
              filters.setContextName(null);
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
    </>
  );
}
