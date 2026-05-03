import type { Task } from "@liaoran/shared";
import { AtSign, Tag } from "lucide-react";
import { useMemo } from "react";
import { FILTERS } from "@/components/filters";
import type { LabelWithCount } from "@/hooks/use-labels";
import type { UseTaskFiltersResult } from "@/hooks/use-task-filters";
import { useI18n } from "@/lib/i18n";
import type { TaskFilterChipRowConfig } from "./task-filter-panel";

export type FilterChipKind = "label" | "context";
export interface FilterChipEditTarget {
  name: string;
  kind: FilterChipKind;
}

export function useTaskFilterChipRows({
  tasks,
  filters,
  labels,
  contextLabels,
  onEdit,
}: {
  tasks: Task[];
  filters: UseTaskFiltersResult;
  labels: LabelWithCount[];
  contextLabels: LabelWithCount[];
  onEdit?: (target: FilterChipEditTarget) => void;
}): TaskFilterChipRowConfig[] {
  const { t } = useI18n();

  const builtInCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of FILTERS) {
      out[f.key] = tasks.filter(f.match).length;
    }
    return out;
  }, [tasks]);

  return useMemo(
    () => [
      {
        id: "built-in",
        title: t("filters.section.builtIn"),
        items: FILTERS.map((f) => ({
          id: f.key,
          label: t(f.labelKey),
          count: builtInCounts[f.key] ?? 0,
          icon: f.icon,
          active: filters.user.builtInFilterKey === f.key,
          onClick: () =>
            filters.setBuiltInFilterKey(
              filters.user.builtInFilterKey === f.key ? null : f.key,
            ),
        })),
      },
      {
        id: "labels",
        title: t("filters.section.labels"),
        emptyLabel: t("filters.allLabels"),
        emptyActive: filters.user.labelName === null,
        onEmptyClick: () => filters.setLabelName(null),
        emptyMessage: t("filters.labelsEmpty"),
        items: labels.map((label) => ({
          id: label.name,
          label: label.name,
          count: label.taskCount,
          icon: Tag,
          iconColor: label.color,
          active: filters.user.labelName === label.name,
          onClick: () =>
            filters.setLabelName(
              filters.user.labelName === label.name ? null : label.name,
            ),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? () => onEdit({ name: label.name, kind: "label" })
            : undefined,
        })),
      },
      {
        id: "contexts",
        title: t("filters.section.contexts"),
        emptyLabel: t("filters.allContexts"),
        emptyActive: filters.user.contextName === null,
        onEmptyClick: () => filters.setContextName(null),
        emptyMessage: t("filters.contextsEmpty"),
        items: contextLabels.map((context) => ({
          id: context.name,
          label: context.name.replace(/^@+/, ""),
          count: context.taskCount,
          icon: AtSign,
          iconColor: context.color,
          active: filters.user.contextName === context.name,
          onClick: () =>
            filters.setContextName(
              filters.user.contextName === context.name ? null : context.name,
            ),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? () => onEdit({ name: context.name, kind: "context" })
            : undefined,
        })),
      },
    ],
    [builtInCounts, contextLabels, filters, labels, onEdit, t],
  );
}
