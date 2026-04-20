import type { Card } from "@liaoran/shared";

import type { BoardCardFilters } from "@/stores/ui";

export const BOARD_STATUS_LABEL_KEYS = {
  draft: "board.status.draft",
  ready: "board.status.ready",
  in_progress: "board.status.in_progress",
  discussion: "board.status.discussion",
  blocked: "board.status.blocked",
  done: "board.status.done",
} as const;

const BOARD_STATUS_SEARCH_TEXTS: Record<keyof typeof BOARD_STATUS_LABEL_KEYS, string[]> = {
  draft: ["needs setup"],
  ready: ["ready to run"],
  in_progress: ["running"],
  discussion: ["waiting for reply"],
  blocked: ["blocked"],
  done: ["done"],
};

const BOARD_CARD_KIND_SEARCH_TEXTS = {
  chat: ["chat"],
  work: ["task"],
  execution: ["task"],
} as const;

export type BoardCardSearchData = {
  assigneeName?: string | null;
  labelNames?: string[];
  searchableTexts?: string[];
};

export function isCardDragDisabled(card: Pick<Card, "kind" | "status">) {
  return card.kind === "chat" || card.status === "in_progress";
}

export function getBoardCardTypeLabelKey(kind: Card["kind"]) {
  return kind === "chat" ? "board.cardKind.chat" : "board.cardKind.task";
}

function parseChecklistSearchTexts(checklist: string | null | undefined) {
  if (!checklist) return [];

  try {
    const parsed = JSON.parse(checklist) as Array<{ text?: unknown }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item?.text === "string" ? item.text : null))
      .filter((value): value is string => !!value);
  } catch {
    return [];
  }
}

export function getBoardCardSearchTexts(
  card: Pick<Card, "name" | "description" | "kind" | "status" | "checklist">,
  searchData: BoardCardSearchData = {},
) {
  const statusSearchTexts = BOARD_STATUS_SEARCH_TEXTS[card.status as keyof typeof BOARD_STATUS_SEARCH_TEXTS] ?? [];
  const kindSearchTexts = BOARD_CARD_KIND_SEARCH_TEXTS[card.kind as keyof typeof BOARD_CARD_KIND_SEARCH_TEXTS] ?? [];

  return [
    card.name,
    card.description,
    card.kind,
    ...kindSearchTexts,
    card.status,
    card.status.replaceAll("_", " "),
    ...statusSearchTexts,
    searchData.assigneeName,
    ...parseChecklistSearchTexts(card.checklist),
    ...(searchData.labelNames ?? []),
    ...(searchData.searchableTexts ?? []),
  ].filter((value): value is string => !!value);
}

export function matchesBoardCardFilters(
  card: Pick<Card, "name" | "description" | "kind" | "status" | "assigneeId" | "checklist">,
  filters: BoardCardFilters,
  searchData: BoardCardSearchData = {},
) {
  if (filters.status !== "all" && card.status !== filters.status) {
    return false;
  }

  if (filters.assigneeId === "none") {
    if (card.assigneeId) {
      return false;
    }
  } else if (filters.assigneeId !== "all" && card.assigneeId !== filters.assigneeId) {
    return false;
  }

  const searchTerms = filters.search
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (searchTerms.length === 0) {
    return true;
  }

  const searchableTexts = getBoardCardSearchTexts(card, searchData).map((value) => value.toLocaleLowerCase());
  return searchTerms.every((term) => searchableTexts.some((value) => value.includes(term)));
}

export function filterCardsForBoard<T extends Pick<Card, "name" | "description" | "kind" | "status" | "assigneeId" | "checklist">>(
  cards: T[],
  filters: BoardCardFilters,
  getSearchData?: (card: T) => BoardCardSearchData,
) {
  return cards.filter((card) => matchesBoardCardFilters(card, filters, getSearchData?.(card)));
}
