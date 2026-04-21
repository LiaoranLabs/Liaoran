export interface AgentRowStateCard {
  id: string;
  name: string;
  status: string;
  listId: string;
}

export interface AgentRowStateBoard {
  id: string;
}

export function getAgentRowState({
  currentBoardId,
  boards,
  assignedCards,
}: {
  currentBoardId?: string;
  boards: AgentRowStateBoard[];
  assignedCards: AgentRowStateCard[];
}) {
  const activeCards = assignedCards.filter(
    (card) => card.status !== "done" && card.status !== "drop",
  );
  const chatBoardId = currentBoardId ?? boards[0]?.id ?? null;

  return {
    activeCards,
    hasWork: activeCards.length > 0,
    isWorking: activeCards.some((card) => card.status === "in_progress"),
    chat: {
      visible: true,
      boardId: chatBoardId,
      disabled: !chatBoardId,
      shouldNavigateToBoard: !currentBoardId && !!chatBoardId,
    },
  };
}
