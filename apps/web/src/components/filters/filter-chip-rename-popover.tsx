import { LabelRenamePopover } from "@/components/label-rename-popover";
import type { UseTaskFiltersResult } from "@/hooks/use-task-filters";
import type { FilterChipEditTarget } from "./task-filter-chip-rows";

export function FilterChipRenamePopover({
  target,
  filters,
  onClose,
}: {
  target: FilterChipEditTarget & { anchor: HTMLElement };
  filters: UseTaskFiltersResult;
  onClose: () => void;
}) {
  const isLabel = target.kind === "label";
  const selected = isLabel ? filters.user.labels : filters.user.contexts;
  const setSelected = isLabel ? filters.setLabels : filters.setContexts;
  return (
    <LabelRenamePopover
      label={target}
      anchor={target.anchor}
      open={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onRenamed={(oldName, newName) => {
        if (selected.includes(oldName))
          setSelected(
            selected.map((name) => (name === oldName ? newName : name)),
          );
      }}
      onDeleted={(deletedName) => {
        if (selected.includes(deletedName))
          setSelected(selected.filter((name) => name !== deletedName));
      }}
    />
  );
}
