import type { List } from "@liaoran/shared";

import type { TranslationKey } from "@/locales";
import type { BoardCardFilters } from "@/stores/ui";

export function hasActiveBoardCardFilters(filters: BoardCardFilters) {
  return filters.search.trim().length > 0 || filters.status !== "all" || filters.assigneeId !== "all";
}

type ListEmptyState = {
  kind: "empty" | "filtered";
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  actionLabelKey: TranslationKey;
};

export function getListEmptyState({
  listKind,
  totalCards,
  filteredCards,
  hasActiveFilters,
}: {
  listKind: List["kind"];
  totalCards: number;
  filteredCards: number;
  hasActiveFilters: boolean;
}): ListEmptyState | null {
  if (filteredCards > 0) {
    return null;
  }

  if (hasActiveFilters && totalCards > 0) {
    return {
      kind: "filtered",
      titleKey: "board.emptyList.filtered.title",
      descriptionKey: "board.emptyList.filtered.description",
      actionLabelKey: "board.emptyList.filtered.action",
    };
  }

  if (totalCards > 0) {
    return null;
  }

  if (listKind === "chat") {
    return {
      kind: "empty",
      titleKey: "board.emptyList.chat.title",
      descriptionKey: "board.emptyList.chat.description",
      actionLabelKey: "board.emptyList.chat.action",
    };
  }

  return {
    kind: "empty",
    titleKey: "board.emptyList.task.title",
    descriptionKey: "board.emptyList.task.description",
    actionLabelKey: "board.emptyList.task.action",
  };
}
