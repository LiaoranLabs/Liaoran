import { BoardHeader } from "@/components/board/board-header";
import { AddList } from "@/components/board/add-list";
import { ListColumn } from "@/components/board/list-column";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { useBoards } from "@/hooks/use-boards";
import { useUpdateCard, useCreateCard } from "@/hooks/use-cards";
import { useLists, useCreateList, useUpdateList } from "@/hooks/use-lists";
import { useUiStore } from "@/stores/ui";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { getPositionBetween, POSITION_GAP } from "@liaoran/shared";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { Archive, Bot, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import type { Card } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";

export default function BoardPage() {
  const { projectId, boardId } = useParams();
  const { data: boards } = useBoards(projectId ?? "");
  const board = boards?.find((b) => b.id === boardId);
  const [showArchived, setShowArchived] = useState(false);
  const { data: lists = [], isLoading: listsLoading } = useLists(boardId ?? "", showArchived);
  const updateCard = useUpdateCard();
  const createList = useCreateList();
  const updateList = useUpdateList();
  const createCard = useCreateCard();
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const { data: projectAgents = [] } = useProjectAgents(projectId ?? "");
  const [chatPopoverOpen, setChatPopoverOpen] = useState(false);
  const queryClient = useQueryClient();
  const [activeCard, setActiveCard] = useState<Card | null>(null);
  const movedRef = useRef<{ cardId: string; listId: string; position: number } | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } })
  );

  useEffect(() => {
    if (boardId) {
      joinBoard(boardId);
      return () => leaveBoard(boardId);
    }
  }, [boardId]);

  function getCardsForList(listId: string): Card[] {
    return queryClient.getQueryData<Card[]>(["cards", { listId }]) ?? [];
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current;
    if (data?.type === "card") {
      setActiveCard(data.card);
    }
    movedRef.current = null;
  }

  function handleDragOver(event: DragOverEvent) {
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current;
    const overData = over.data.current;
    if (!activeData || activeData.type !== "card") return;

    const card: Card = activeData.card;

    // Determine the target list
    let targetListId: string | null = null;
    let overCardInList: Card | null = null;

    if (overData?.type === "card") {
      targetListId = overData.card.listId;
      overCardInList = overData.card;
    } else if (overData?.type === "list") {
      targetListId = overData.list.id;
    }

    if (!targetListId) return;

    // Chat cards can reorder within their list but not move to other lists
    if (card.kind === "chat") {
      if (targetListId !== card.listId) return;
    } else {
      // Block non-chat cards from dropping onto chat lists
      const targetList = lists.find((l) => l.id === targetListId);
      if (targetList?.kind === "chat") return;
    }

    const sourceListId = movedRef.current?.listId ?? card.listId;
    if (sourceListId === targetListId && !overCardInList) return;

    // Calculate position
    const targetCards = getCardsForList(targetListId).filter(
      (c) => c.id !== card.id
    );

    let newPosition: number;
    if (overCardInList && targetListId === sourceListId) {
      // Reordering within the same list
      const overIndex = targetCards.findIndex((c) => c.id === overCardInList!.id);
      const before = targetCards[overIndex - 1]?.position ?? null;
      const after = targetCards[overIndex]?.position ?? null;
      newPosition = getPositionBetween(before, after);
    } else if (overCardInList) {
      // Dropping onto a card in a different list
      const overIndex = targetCards.findIndex((c) => c.id === overCardInList!.id);
      const before = targetCards[overIndex - 1]?.position ?? null;
      const after = targetCards[overIndex]?.position ?? null;
      newPosition = getPositionBetween(before, after);
    } else {
      // Dropping onto an empty list or the list itself
      const lastCard = targetCards[targetCards.length - 1];
      newPosition = lastCard ? lastCard.position + POSITION_GAP : POSITION_GAP;
    }

    // Optimistic update: move card between lists in the cache
    if (sourceListId !== targetListId) {
      // Remove from source
      queryClient.setQueryData<Card[]>(
        ["cards", { listId: sourceListId }],
        (old) => (old ?? []).filter((c) => c.id !== card.id)
      );
      // Add to target
      queryClient.setQueryData<Card[]>(
        ["cards", { listId: targetListId }],
        (old) => [
          ...(old ?? []).filter((c) => c.id !== card.id),
          { ...card, listId: targetListId, position: newPosition },
        ].sort((a, b) => a.position - b.position)
      );
    }

    movedRef.current = { cardId: card.id, listId: targetListId, position: newPosition };
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveCard(null);

    if (!over) {
      movedRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      return;
    }

    const activeData = active.data.current;
    if (!activeData) return;

    // List reordering
    if (activeData.type === "list") {
      const overData = over.data.current;
      if (!overData || overData.type !== "list") return;
      if (active.id === over.id) return;

      const activeList = activeData.list;
      const overList = overData.list;
      const oldIndex = lists.findIndex((l) => l.id === activeList.id);
      const overIdx = lists.findIndex((l) => l.id === overList.id);
      const movingRight = oldIndex < overIdx;

      const otherLists = lists.filter((l) => l.id !== activeList.id);
      const targetIndex = otherLists.findIndex((l) => l.id === overList.id);
      const before = movingRight
        ? otherLists[targetIndex]?.position ?? null
        : otherLists[targetIndex - 1]?.position ?? null;
      const after = movingRight
        ? otherLists[targetIndex + 1]?.position ?? null
        : otherLists[targetIndex]?.position ?? null;
      const newPosition = getPositionBetween(before, after);

      updateList.mutate({ listId: activeList.id, position: newPosition });
      return;
    }

    // Card reordering
    if (activeData.type !== "card") return;

    const card: Card = activeData.card;

    if (movedRef.current) {
      updateCard.mutate({
        cardId: movedRef.current.cardId,
        listId: movedRef.current.listId,
        position: movedRef.current.position,
      });
      movedRef.current = null;
      return;
    }

    // Same-list reorder when no dragOver fired a cross-list move
    const overData = over.data.current;
    if (!overData) return;

    const overCard = overData.type === "card" ? overData.card : null;
    if (!overCard || overCard.id === card.id) return;

    const allCards = getCardsForList(card.listId);
    const oldIndex = allCards.findIndex((c) => c.id === card.id);
    const overIdx = allCards.findIndex((c) => c.id === overCard.id);
    const movingDown = oldIndex < overIdx;

    const targetCards = allCards.filter((c) => c.id !== card.id);
    const targetIndex = targetCards.findIndex((c) => c.id === overCard.id);
    const before = movingDown
      ? targetCards[targetIndex]?.position ?? null
      : targetCards[targetIndex - 1]?.position ?? null;
    const after = movingDown
      ? targetCards[targetIndex + 1]?.position ?? null
      : targetCards[targetIndex]?.position ?? null;
    const newPosition = getPositionBetween(before, after);

    updateCard.mutate({
      cardId: card.id,
      listId: card.listId,
      position: newPosition,
    });
  }

  async function handleNewChat(agentId: string, agentName: string) {
    setChatPopoverOpen(false);

    let chatList = lists.find((l) => l.kind === "chat");

    if (!chatList) {
      const lastPosition = lists.length > 0 ? lists[lists.length - 1].position : 0;
      chatList = await createList.mutateAsync({
        boardId: boardId!,
        name: "Chat",
        position: lastPosition + POSITION_GAP,
        kind: "chat",
      });
    }

    const chatCards = queryClient.getQueryData<Card[]>(["cards", { listId: chatList.id }]) ?? [];
    const lastCardPosition = chatCards.length > 0 ? chatCards[chatCards.length - 1].position : 0;

    const card = await createCard.mutateAsync({
      listId: chatList.id,
      name: `Chat with ${agentName}`,
      position: lastCardPosition + POSITION_GAP,
    });

    // Set assignee and status to discussion — chat cards stay in discussion permanently
    await updateCard.mutateAsync({
      cardId: card.id,
      assigneeId: agentId,
      status: "discussion",
    });

    openCardDetail(card.id);
  }

  if (!board) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Board not found</p>
      </div>
    );
  }

  if (listsLoading) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between px-4 py-3">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-8 w-32" />
        </div>
        <div className="flex flex-1 gap-3 p-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex w-72 shrink-0 flex-col rounded-[8px] border border-[#1c1d1f] bg-[#141516] p-3">
              <Skeleton className="mb-3 h-5 w-24" />
              <div className="space-y-2">
                <Skeleton className="h-16 w-full rounded-[8px]" />
                <Skeleton className="h-12 w-full rounded-[8px]" />
                <Skeleton className="h-14 w-full rounded-[8px]" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <BoardHeader board={board} />
        <div className="flex items-center gap-2 px-4">
          <Popover open={chatPopoverOpen} onOpenChange={setChatPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="default"
                size="sm"
                disabled={createList.isPending || createCard.isPending}
              >
                <MessageSquare className="mr-2 h-4 w-4" />
                New Chat
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-1">
              {projectAgents.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">No agents in this project</p>
              ) : (
                projectAgents.map((pa) => (
                  <button
                    key={pa.agentId}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    onClick={() => handleNewChat(pa.agentId, pa.agent.name)}
                  >
                    <Bot className="h-4 w-4 text-primary" />
                    {pa.agent.name}
                  </button>
                ))
              )}
            </PopoverContent>
          </Popover>
          <Button
            variant={showArchived ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setShowArchived(!showArchived)}
          >
            <Archive className="mr-2 h-4 w-4" />
            {showArchived ? "Hide Archived" : "Show Archived"}
          </Button>
        </div>
      </div>
      <div className="flex flex-1 min-h-0">
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex flex-1 gap-3 overflow-x-auto p-4">
          <SortableContext
            items={lists.map((l) => l.id)}
            strategy={horizontalListSortingStrategy}
          >
            {lists.map((list) => (
              <ListColumn key={list.id} list={list} />
            ))}
          </SortableContext>
          <AddList boardId={boardId!} existingLists={lists} />
        </div>
        <DragOverlay>
          {activeCard ? (
            <div className="w-72 rotate-[2deg] scale-105 rounded-[8px] border border-primary/30 bg-card p-3 shadow-2xl shadow-primary/10 transition-transform">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                <p className="flex-1 text-sm font-medium">{activeCard.name}</p>
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      </div>
      <CardDetailModal />
    </div>
  );
}
