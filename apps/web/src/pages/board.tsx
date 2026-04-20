import { BoardHeader } from "@/components/board/board-header";
import { AddList } from "@/components/board/add-list";
import { ListColumn } from "@/components/board/list-column";
import { CardContent } from "@/components/board/card-item";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { useBoards } from "@/hooks/use-boards";
import { NewChatDialog } from "@/components/board/new-chat-dialog";
import { useUpdateCard, type CardWithMembers } from "@/hooks/use-cards";
import { useLists, useUpdateList } from "@/hooks/use-lists";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { useI18n } from "@/lib/i18n";
import { getPositionBetween, POSITION_GAP, type Card, type List } from "@liaoran/shared";
import {
  DragDropProvider,
  DragOverlay,
  PointerSensor,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/react";
import { PointerActivationConstraints } from "@dnd-kit/dom";
import { Skeleton } from "@/components/ui/skeleton";
import { useUiStore } from "@/stores/ui";
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";

const POINTER_SENSOR = PointerSensor.configure({
  activationConstraints: (event) =>
    event.pointerType === "touch"
      ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })],
});

export default function BoardPage() {
  const { projectId, boardId } = useParams();
  const { t } = useI18n();
  const { data: boards } = useBoards(projectId ?? "", true);
  const board = boards?.find((b) => b.id === boardId);
  const showArchived = useUiStore((s) => s.showArchived);
  const toggleShowArchived = useUiStore((s) => s.toggleShowArchived);
  const { data: lists = [], isLoading: listsLoading } = useLists(boardId ?? "", showArchived);
  const updateCard = useUpdateCard();
  const updateList = useUpdateList();
  const queryClient = useQueryClient();
  const [activeCard, setActiveCard] = useState<CardWithMembers | null>(null);
  const [activeList, setActiveList] = useState<List | null>(null);
  const movedRef = useRef<{ cardId: string; listId: string; position: number } | null>(null);
  const movedListRef = useRef<{ listId: string; position: number } | null>(null);

  useEffect(() => {
    if (boardId) {
      joinBoard(boardId);
      return () => leaveBoard(boardId);
    }
  }, [boardId]);

  function getCardsForList(listId: string): CardWithMembers[] {
    return queryClient.getQueryData<CardWithMembers[]>(["cards", { listId, includeArchived: showArchived }]) ?? [];
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.operation.source?.data as { type?: string; card?: CardWithMembers; list?: List } | undefined;
    if (data?.type === "card" && data.card) {
      setActiveCard(data.card);
    } else if (data?.type === "list" && data.list) {
      setActiveList(data.list);
    }
    movedRef.current = null;
    movedListRef.current = null;
  }

  function handleDragOver(event: DragOverEvent) {
    const { source, target } = event.operation;
    if (!source || !target) return;

    const sourceData = source.data as { type?: string; card?: CardWithMembers; list?: List } | undefined;
    const targetData = target.data as { type?: string; card?: Card; list?: List } | undefined;
    if (!sourceData) return;

    if (sourceData.type === "list") {
      if (!targetData || targetData.type !== "list" || !targetData.list || !sourceData.list) return;
      if (source.id === target.id) return;

      const activeList = sourceData.list;
      const overList = targetData.list;
      const oldIndex = lists.findIndex((l) => l.id === activeList.id);
      const overIdx = lists.findIndex((l) => l.id === overList.id);
      if (oldIndex === -1 || overIdx === -1 || oldIndex === overIdx) return;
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

      queryClient.setQueriesData<List[]>({ queryKey: ["lists"] }, (old) =>
        old
          ? old
              .map((l) => (l.id === activeList.id ? { ...l, position: newPosition } : l))
              .sort((a, b) => a.position - b.position)
          : old
      );

      movedListRef.current = { listId: activeList.id, position: newPosition };
      return;
    }

    if (sourceData.type !== "card" || !sourceData.card) return;

    const card: CardWithMembers = sourceData.card;

    let targetListId: string | null = null;
    let overCardInList: Card | null = null;

    if (targetData?.type === "card" && targetData.card) {
      targetListId = targetData.card.listId;
      overCardInList = targetData.card;
    } else if (targetData?.type === "list" && targetData.list) {
      targetListId = targetData.list.id;
    }

    if (!targetListId) return;

    if (overCardInList && overCardInList.id === card.id) return;

    if (card.kind === "chat") {
      if (targetListId !== card.listId) return;
    } else {
      const targetList = lists.find((l) => l.id === targetListId);
      if (targetList?.kind === "chat") return;
    }

    const sourceListId = movedRef.current?.listId ?? card.listId;
    const sourceCards = getCardsForList(sourceListId);
    const sourceIndex = sourceCards.findIndex((c) => c.id === card.id);

    let newPosition: number;
    if (sourceListId === targetListId) {
      if (!overCardInList) return;
      const overIndex = sourceCards.findIndex((c) => c.id === overCardInList.id);
      if (overIndex === -1 || overIndex === sourceIndex) return;
      const movingDown = sourceIndex < overIndex;
      const targetCards = sourceCards.filter((c) => c.id !== card.id);
      const targetIndex = targetCards.findIndex((c) => c.id === overCardInList.id);
      const before = movingDown
        ? targetCards[targetIndex]?.position ?? null
        : targetCards[targetIndex - 1]?.position ?? null;
      const after = movingDown
        ? targetCards[targetIndex + 1]?.position ?? null
        : targetCards[targetIndex]?.position ?? null;
      newPosition = getPositionBetween(before, after);

      queryClient.setQueryData<CardWithMembers[]>(
        ["cards", { listId: sourceListId, includeArchived: showArchived }],
        (old) =>
          (old ?? [])
            .map((c) => (c.id === card.id ? { ...c, position: newPosition } : c))
            .sort((a, b) => a.position - b.position)
      );

      movedRef.current = { cardId: card.id, listId: sourceListId, position: newPosition };
      return;
    }

    const targetCards = getCardsForList(targetListId).filter(
      (c) => c.id !== card.id
    );

    if (overCardInList) {
      const overIndex = targetCards.findIndex((c) => c.id === overCardInList.id);
      const before = targetCards[overIndex - 1]?.position ?? null;
      const after = targetCards[overIndex]?.position ?? null;
      newPosition = getPositionBetween(before, after);
    } else {
      const lastCard = targetCards[targetCards.length - 1];
      newPosition = lastCard ? lastCard.position + POSITION_GAP : POSITION_GAP;
    }

    queryClient.setQueryData<CardWithMembers[]>(
      ["cards", { listId: sourceListId, includeArchived: showArchived }],
      (old) => (old ?? []).filter((c) => c.id !== card.id)
    );
    queryClient.setQueryData<CardWithMembers[]>(
      ["cards", { listId: targetListId, includeArchived: showArchived }],
      (old) => [
        ...(old ?? []).filter((c) => c.id !== card.id),
        { ...card, listId: targetListId, position: newPosition },
      ].sort((a, b) => a.position - b.position)
    );

    movedRef.current = { cardId: card.id, listId: targetListId, position: newPosition };
  }

  function handleDragEnd(event: DragEndEvent) {
    const { source, target } = event.operation;
    setActiveCard(null);
    setActiveList(null);

    if (event.canceled || !target) {
      movedRef.current = null;
      movedListRef.current = null;
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      return;
    }

    const sourceData = source?.data as { type?: string; card?: CardWithMembers; list?: List } | undefined;
    if (!sourceData) return;

    if (sourceData.type === "list") {
      if (movedListRef.current) {
        updateList.mutate({
          listId: movedListRef.current.listId,
          position: movedListRef.current.position,
        });
        movedListRef.current = null;
      }
      return;
    }

    if (sourceData.type !== "card" || !sourceData.card) return;

    const card: CardWithMembers = sourceData.card;

    if (movedRef.current) {
      updateCard.mutate({
        cardId: movedRef.current.cardId,
        listId: movedRef.current.listId,
        position: movedRef.current.position,
      });
      movedRef.current = null;
      return;
    }

    const targetData = target.data as { type?: string; card?: Card; list?: List } | undefined;
    if (!targetData) return;

    const overCard = targetData.type === "card" && targetData.card ? targetData.card : null;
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

    queryClient.setQueryData<CardWithMembers[]>(
      ["cards", { listId: card.listId, includeArchived: showArchived }],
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
        <p className="text-muted-foreground">{t("board.notFound")}</p>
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
      <div className="flex min-h-0 flex-1">
        <DragDropProvider
          sensors={[POINTER_SENSOR]}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
        >
          <div className="flex flex-1 gap-3 overflow-x-auto p-4">
            {lists.map((list, index) => (
              <ListColumn
                key={list.id}
                list={list}
                index={index}
                includeArchived={showArchived}
              />
            ))}
            <AddList boardId={boardId!} existingLists={lists} />
          </div>
          <DragOverlay>
            {activeCard ? (
              <div className="w-[17rem]">
                <CardContent card={activeCard} isDragOverlay />
              </div>
            ) : activeList ? (
              <div className="flex h-full w-72 shrink-0 flex-col rounded-[8px] border border-[#1c1d1f] bg-[#141516] shadow-2xl">
                <div className="flex items-center gap-2 px-3 py-2 font-medium">
                  {activeList.name}
                </div>
              </div>
            ) : null}
          </DragOverlay>
        </DragDropProvider>
      </div>
      <CardDetailModal />
      <NewChatDialog />
    </div>
  );
}
