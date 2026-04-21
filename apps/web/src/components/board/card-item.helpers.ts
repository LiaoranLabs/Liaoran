import type { Card } from "@liaoran/shared";

import type { TranslationKey } from "@/locales";
import type { BoardCardFilters } from "@/stores/ui";

export const BOARD_STATUS_LABEL_KEYS: Record<Card["status"], TranslationKey> = {
  draft: "board.status.draft",
  ready: "board.status.ready",
  in_progress: "board.status.in_progress",
  discussion: "board.status.discussion",
  blocked: "board.status.blocked",
  done: "board.status.done",
  drop: "board.status.drop",
} as const;

export type BoardCardDisplayState =
  | "not_ready"
  | "ready"
  | "queued"
  | "running"
  | "waiting_for_reply"
  | "needs_review"
  | "blocked"
  | "done";

export type BoardCardAgentStatus = "queued" | "running";

export const BOARD_DISPLAY_STATE_LABEL_KEYS: Record<BoardCardDisplayState, TranslationKey> = {
  not_ready: "board.status.draft",
  ready: "board.status.ready",
  queued: "board.agentQueued",
  running: "agent.running",
  waiting_for_reply: "board.inDiscussion",
  needs_review: "board.displayState.needs_review",
  blocked: "board.status.blocked",
  done: "board.status.done",
};

export const BOARD_AGENT_STATUS_LABEL_KEYS: Record<BoardCardAgentStatus, TranslationKey> = {
  queued: "board.agentQueued",
  running: "agent.running",
};

export const BOARD_STATUS_DISPLAY_STATES: Record<Card["status"], BoardCardDisplayState> = {
  draft: "not_ready",
  ready: "ready",
  in_progress: "needs_review",
  discussion: "waiting_for_reply",
  blocked: "blocked",
  done: "done",
  drop: "done",
};

const BOARD_DISPLAY_STATE_SEARCH_TEXTS: Record<BoardCardDisplayState, string[]> = {
  not_ready: ["not ready"],
  ready: ["ready"],
  queued: ["queued"],
  running: ["running"],
  waiting_for_reply: ["waiting for reply"],
  needs_review: ["needs review"],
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
  memberNames?: string[];
  searchableTexts?: string[];
  isAgentPending?: boolean;
  isAgentRunning?: boolean;
};

export function getBoardCardAgentStatus({
  isAgentPending = false,
  isAgentRunning = false,
}: {
  isAgentPending?: boolean;
  isAgentRunning?: boolean;
}): BoardCardAgentStatus | null {
  if (isAgentRunning) {
    return "running";
  }

  if (isAgentPending) {
    return "queued";
  }

  return null;
}

export function getBoardCardDisplayState({
  status,
  isAgentPending = false,
  isAgentRunning = false,
}: {
  status: Card["status"];
  isAgentPending?: boolean;
  isAgentRunning?: boolean;
}): BoardCardDisplayState {
  const agentStatus = getBoardCardAgentStatus({ isAgentPending, isAgentRunning });
  if (agentStatus === "running") {
    return "running";
  }

  if (agentStatus === "queued") {
    return "queued";
  }

  return BOARD_STATUS_DISPLAY_STATES[status] ?? "not_ready";
}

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
  const displayState = getBoardCardDisplayState({
    status: card.status,
    isAgentPending: searchData.isAgentPending,
    isAgentRunning: searchData.isAgentRunning,
  });
  const displayStateSearchTexts = BOARD_DISPLAY_STATE_SEARCH_TEXTS[displayState] ?? [];
  const kindSearchTexts = BOARD_CARD_KIND_SEARCH_TEXTS[card.kind as keyof typeof BOARD_CARD_KIND_SEARCH_TEXTS] ?? [];

  return [...new Set([
    card.name,
    card.description,
    card.kind,
    ...kindSearchTexts,
    card.status,
    card.status.replaceAll("_", " "),
    displayState,
    displayState.replaceAll("_", " "),
    ...displayStateSearchTexts,
    searchData.assigneeName,
    ...(searchData.memberNames ?? []),
    ...parseChecklistSearchTexts(card.checklist),
    ...(searchData.labelNames ?? []),
    ...(searchData.searchableTexts ?? []),
  ].filter((value): value is string => !!value))];
}

export function matchesBoardCardFilters(
  card: Pick<Card, "name" | "description" | "kind" | "status" | "assigneeId" | "checklist"> & {
    memberIds?: string[];
  },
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
  } else if (filters.assigneeId !== "all") {
    // Match if the agent is either the card assignee OR a card member.
    // Filter by involvement, not strict assignment — cards where an agent
    // was added as a member (but never assigned) used to be invisible.
    const isAssignee = card.assigneeId === filters.assigneeId;
    const isMember = (card.memberIds ?? []).includes(filters.assigneeId);
    if (!isAssignee && !isMember) {
      return false;
    }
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
