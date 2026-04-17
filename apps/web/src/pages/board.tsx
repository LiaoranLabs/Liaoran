import { BoardHeader } from "@/components/board/board-header";
import { AddList } from "@/components/board/add-list";
import { ListColumn } from "@/components/board/list-column";
import { CardContent } from "@/components/board/card-item";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { useBoards } from "@/hooks/use-boards";
import { NewChatDialog } from "@/components/board/new-chat-dialog";
import { useUpdateCard } from "@/hooks/use-cards";
import { useLists, useUpdateList } from "@/hooks/use-lists";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { getPositionBetween, POSITION_GAP } from "@liaoran/shared";
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type MeasuringConfiguration,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Skeleton } from "@/components/ui/skeleton";
import { useUiStore } from "@/stores/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import type { Card } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";

const MOUSE_SENSOR_OPTIONS = { activationConstraint: { distance: 5 } };
const TOUCH_SENSOR_OPTIONS = { activationConstraint: { delay: 250, tolerance: 5 } };
const MEASURING: MeasuringConfiguration = {
  droppable: { strategy: MeasuringStrategy.Always },
};

export default function BoardPage() {
  const { projectId, boardId } = useParams();
  const { data: boards } = useBoards(projectId ?? "", true);
  const board = boards?.find((b) => b.id === boardId);
  const showArchived = useUiStore((s) => s.showArchived);
  const toggleShowArchived = useUiStore((s) => s.toggleShowArchived);
  const { data: lists = [], isLoading: listsLoading } = useLists(boardId ?? "", showArchived);
  const listIds = useMemo(() => lists.map((list) => list.id), [lists]);
  const updateCard = useUpdateCard();
  const updateList = useUpdateList();
  const queryClient = useQueryClient();
  const [activeCard, setActiveCard] = useState<Card | null>(null);
  const movedRef = useRef<{ cardId: string; listId: string; position: number } | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR_OPTIONS),
    useSensor(TouchSensor, TOUCH_SENSOR_OPTIONS)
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

    // Guard: after an optimistic cross-list insert, the dragged card is itself
    // a sortable droppable in the target list, so pointerWithin may report it
    // as the `over` target. `findIndex(card.id)` inside targetCards (which
    // excludes the dragged card) would return -1 and blow up the position
    // calc. Keep the last-known movedRef.current instead of recomputing.
    if (overCardInList && overCardInList.id === card.id) return;

    // Chat cards can reorder within their list but not move to other lists
    if (card.kind === "chat") {
      if (targetListId !== card.listId) return;
    } else {
      // Block non-chat cards from dropping onto chat lists
      const targetList = lists.find((l) => l.id === targetListId);
      if (targetList?.kind === "chat") return;
    }

    const sourceListId = movedRef.current?.listId ?? card.listId;

    // Same-list reorders are handled entirely in handleDragEnd
    if (sourceListId === targetListId) return;

    // Cross-list move: calculate position and do optimistic cache update
    const targetCards = getCardsForList(targetListId).filter(
      (c) => c.id !== card.id
    );

    let newPosition: number;
    if (overCardInList) {
      const overIndex = targetCards.findIndex((c) => c.id === overCardInList!.id);

      // dnd-kit reference pattern: "below over item" means the dragged card's
      // top has moved past the over-card's bottom. This is strict on purpose —
      // while the dragged card still overlaps the over-card, treat the insert
      // point as BEFORE it.
      const translated = active.rect.current.translated;
      const isBelowOverItem =
        translated != null &&
        translated.top > over.rect.top + over.rect.height;
      const insertIdx = overIndex + (isBelowOverItem ? 1 : 0);

      const before = targetCards[insertIdx - 1]?.position ?? null;
      const after = targetCards[insertIdx]?.position ?? null;
      newPosition = getPositionBetween(before, after);
    } else {
      const lastCard = targetCards[targetCards.length - 1];
      newPosition = lastCard ? lastCard.position + POSITION_GAP : POSITION_GAP;
    }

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

    // Optimistic update: reorder the cache now so the card sits at its new
    // position when the drag overlay plays its drop animation. Without this,
    // the overlay animates back to the card's original rect and only after the
    // server responds does the card jump to where it should be.
    queryClient.setQueryData<Card[]>(
      ["cards", { listId: card.listId }],
      (old) =>
        (old ?? [])
          .map((c) => (c.id === card.id ? { ...c, position: newPosition } : c))
          .sort((a, b) => a.position - b.position)
    );

    updateCard.mutate({
      cardId: card.id,
      listId: card.listId,
      position: newPosition,
    });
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
      <BoardHeader
        board={board}
        showArchived={showArchived}
        onToggleArchived={toggleShowArchived}
      />
      <div className="flex flex-1 min-h-0">
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        measuring={MEASURING}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex flex-1 gap-3 overflow-x-auto p-4">
          <SortableContext
            items={listIds}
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
            <div className="w-[17rem]">
              <CardContent card={activeCard} isDragOverlay />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      </div>
      <CardDetailModal />
      <NewChatDialog />
    </div>
  );
}
