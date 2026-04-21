import type { List } from "@liaoran/shared";

import type { TranslationKey } from "@/locales";
import type { BoardCardFilters } from "@/stores/ui";

export function hasActiveBoardCardFilters(filters: BoardCardFilters) {
  return filters.search.trim().length > 0 || filters.status !== "all" || filters.assigneeId !== "all";
}

type ListEmptyState = {
  kind: "empty";
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  actionLabelKey: TranslationKey;
};

export function getListEmptyState({
  listKind,
  totalCards,
  filteredCards,
}: {
  listKind: List["kind"];
  totalCards: number;
  filteredCards: number;
}): ListEmptyState | null {
  if (filteredCards > 0 || totalCards > 0) {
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

  return null;
}
