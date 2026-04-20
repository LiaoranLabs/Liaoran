import type { Card } from "@liaoran/shared";

import type { BoardCardFilters } from "@/stores/ui";

export function isCardDragDisabled(card: Pick<Card, "kind" | "status">) {
  return card.kind === "chat" || card.status === "in_progress";
}

export function matchesBoardCardFilters(
  card: Pick<Card, "name" | "description" | "status" | "assigneeId">,
  filters: BoardCardFilters,
) {
  if (filters.status !== "all" && card.status !== filters.status) {
    return false;
  }

  if (filters.assigneeId !== "all" && card.assigneeId !== filters.assigneeId) {
    return false;
  }

  const query = filters.search.trim().toLocaleLowerCase();
  if (!query) {
    return true;
  }

  return [card.name, card.description]
    .filter((value): value is string => !!value)
    .some((value) => value.toLocaleLowerCase().includes(query));
}

export function filterCardsForBoard<T extends Pick<Card, "name" | "description" | "status" | "assigneeId">>(
  cards: T[],
  filters: BoardCardFilters,
) {
  return cards.filter((card) => matchesBoardCardFilters(card, filters));
}
