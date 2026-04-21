import { BoardHeader } from "@/components/board/board-header";
import { AddList } from "@/components/board/add-list";
import { ListColumn } from "@/components/board/list-column";
import { CardContent } from "@/components/board/card-item";
import { filterCardsForBoard } from "@/components/board/card-item.helpers";
import { ListTodo } from "lucide-react";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { useBoards } from "@/hooks/use-boards";
import { NewChatDialog } from "@/components/board/new-chat-dialog";
import { useUpdateCard, type CardWithMembers } from "@/hooks/use-cards";
import { useLists, useUpdateList } from "@/hooks/use-lists";
import { useProjectAgents } from "@/hooks/use-project-agents";
import type { Label } from "@/hooks/use-labels";
import { useProjectUsers } from "@/hooks/use-users";
import { joinBoard, leaveBoard } from "@/hooks/use-ws";
import { useI18n } from "@/lib/i18n";
import { getPositionBetween, type List } from "@liaoran/shared";
import {
  DragDropProvider,
  DragOverlay,
  PointerSensor,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/react";
import { PointerActivationConstraints } from "@dnd-kit/dom";
import { arrayMove, move } from "@dnd-kit/helpers";
import { Skeleton } from "@/components/ui/skeleton";
import { defaultBoardCardFilters, useUiStore } from "@/stores/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";

const POINTER_SENSOR = PointerSensor.configure({
  activationConstraints: (event) =>
    event.pointerType === "touch"
      ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })],
});

type DragData =
  | { type: "card"; card: CardWithMembers }
  | { type: "list"; list: List }
  | { type: "column"; list: List };

export default function BoardPage() {
  const { projectId, boardId } = useParams();
  const { t } = useI18n();
  const { data: boards } = useBoards(projectId ?? "", true);
  const board = boards?.find((b) => b.id === boardId);
  const showArchived = useUiStore((s) => s.showArchived);
  const toggleShowArchived = useUiStore((s) => s.toggleShowArchived);
  const boardCardFilters = useUiStore((s) =>
    boardId ? (s.boardCardFiltersByBoard[boardId] ?? defaultBoardCardFilters) : defaultBoardCardFilters,
  );
  const setBoardCardFilters = useUiStore((s) => s.setBoardCardFilters);
  const resetBoardCardFilters = useUiStore((s) => s.resetBoardCardFilters);
  const { data: lists = [], isLoading: listsLoading } = useLists(boardId ?? "", showArchived);
  const { data: projectAgents = [] } = useProjectAgents(projectId ?? "");
  const { data: projectUsers = [] } = useProjectUsers(projectId ?? "");
  const updateCard = useUpdateCard();
  const updateList = useUpdateList();
  const queryClient = useQueryClient();
  const [activeCard, setActiveCard] = useState<CardWithMembers | null>(null);
  const [activeList, setActiveList] = useState<List | null>(null);
  const dragOriginRef = useRef<{ type: "card" | "list"; id: string; listId?: string; index: number } | null>(null);
  const assigneeOptions = useMemo(
    () => projectAgents.map((assignment) => ({ id: assignment.agentId, name: assignment.agent.name })),
    [projectAgents],
  );
  const memberNameById = useMemo(
    () => ({
      ...Object.fromEntries(projectUsers.map((user) => [user.id, user.name])),
      ...Object.fromEntries(projectAgents.map((assignment) => [assignment.agentId, assignment.agent.name])),
    }),
    [projectAgents, projectUsers],
  );

  useEffect(() => {
    if (boardId) {
      joinBoard(boardId);
      return () => leaveBoard(boardId);
    }
  }, [boardId]);

  const cardsKey = (listId: string) => ["cards", { listId, includeArchived: showArchived }] as const;
  const getCards = (listId: string) =>
    queryClient.getQueryData<CardWithMembers[]>(cardsKey(listId)) ?? [];
  const setCards = (listId: string, cards: CardWithMembers[]) =>
    queryClient.setQueryData<CardWithMembers[]>(cardsKey(listId), cards);
  const buildCardsByList = () =>
    Object.fromEntries(lists.map((l) => [l.id, getCards(l.id)])) as Record<string, CardWithMembers[]>;

  const findCardLocation = (cardId: string) => {
    for (const list of lists) {
      const cards = getCards(list.id);
      const index = cards.findIndex((c) => c.id === cardId);
      if (index !== -1) return { listId: list.id, index, cards };
    }
    return null;
  };

  const getCardSearchData = (card: CardWithMembers) => ({
    assigneeName: card.assigneeId ? memberNameById[card.assigneeId] ?? null : null,
    memberNames: (card.memberIds ?? [])
      .map((id) => memberNameById[id])
      .filter((name): name is string => !!name),
    labelNames: queryClient.getQueryData<Label[]>(["card-labels", card.id])?.map((label) => label.name) ?? [],
  });

  function handleDragStart(event: DragStartEvent) {
    const data = event.operation.source?.data as DragData | undefined;
    if (data?.type === "card") {
      setActiveCard(data.card);
      const loc = findCardLocation(data.card.id);
      dragOriginRef.current = { type: "card", id: data.card.id, listId: loc?.listId, index: loc?.index ?? -1 };
    } else if (data?.type === "list") {
      setActiveList(data.list);
      const index = lists.findIndex((l) => l.id === data.list.id);
      dragOriginRef.current = { type: "list", id: data.list.id, index };
    }
  }

  function handleDragOver(event: DragOverEvent) {
    const { source, target } = event.operation;
    if (!source || !target) return;
    const sourceData = source.data as DragData | undefined;
    const targetData = target.data as DragData | undefined;

    if (sourceData?.type === "list") {
      if (targetData?.type !== "list") return;
      const sourceListId = sourceData.list.id;
      const targetListId = targetData.list.id;
      if (sourceListId === targetListId) return;
      queryClient.setQueriesData<List[]>({ queryKey: ["lists"] }, (old) => {
        if (!old) return old;
        const sourceIndex = old.findIndex((l) => l.id === sourceListId);
        const targetIndex = old.findIndex((l) => l.id === targetListId);
        if (sourceIndex === -1 || targetIndex === -1) return old;
        return arrayMove(old, sourceIndex, targetIndex);
      });
      return;
    }

    if (sourceData?.type !== "card") return;

    const targetListId =
      targetData?.type === "card" ? targetData.card.listId
      : targetData?.type === "column" ? targetData.list.id
      : null;
    if (!targetListId) return;

    const targetList = lists.find((l) => l.id === targetListId);
    if (targetList?.kind === "chat" && targetListId !== sourceData.card.listId) return;

    const before = buildCardsByList();
    const after = move(before, event);
    for (const list of lists) {
      if (before[list.id] === after[list.id]) continue;
      setCards(
        list.id,
        after[list.id].map((c) => (c.listId === list.id ? c : { ...c, listId: list.id })),
      );
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    setActiveCard(null);
    setActiveList(null);

    if (event.canceled || !origin) {
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      return;
    }

    if (origin.type === "list") {
      const updatedLists = queryClient.getQueryData<List[]>(["lists", { boardId, includeArchived: showArchived }]) ?? lists;
      const idx = updatedLists.findIndex((l) => l.id === origin.id);
      if (idx === -1 || idx === origin.index) return;
      const position = getPositionBetween(
        updatedLists[idx - 1]?.position ?? null,
        updatedLists[idx + 1]?.position ?? null,
      );
      queryClient.setQueriesData<List[]>({ queryKey: ["lists"] }, (old) =>
        old
          ? old
              .map((l) => (l.id === origin.id ? { ...l, position } : l))
              .sort((a, b) => a.position - b.position)
          : old,
      );
      updateList.mutate({ listId: origin.id, position });
      return;
    }

    const loc = findCardLocation(origin.id);
    if (!loc) return;
    if (loc.listId === origin.listId && loc.index === origin.index) return;

    const position = getPositionBetween(
      loc.cards[loc.index - 1]?.position ?? null,
      loc.cards[loc.index + 1]?.position ?? null,
    );
    setCards(
      loc.listId,
      loc.cards
        .map((c) => (c.id === origin.id ? { ...c, position, listId: loc.listId } : c))
        .sort((a, b) => a.position - b.position),
    );
    updateCard.mutate({ cardId: origin.id, listId: loc.listId, position });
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
        filters={boardCardFilters}
        assigneeOptions={assigneeOptions}
        onFiltersChange={(filters) => {
          if (!boardId) return;
          setBoardCardFilters(boardId, filters);
        }}
        onResetFilters={() => {
          if (!boardId) return;
          resetBoardCardFilters(boardId);
        }}
      />
      <div className="flex min-h-0 flex-1">
        <DragDropProvider
          sensors={[POINTER_SENSOR]}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
        >
          <div className="flex flex-1 gap-3 overflow-x-auto p-4">
            {lists.length === 0 ? (
              <div className="flex min-h-full w-full items-center justify-center px-4 py-12">
                <div className="flex max-w-lg flex-col items-center rounded-xl border border-dashed border-border px-8 py-12 text-center">
                  <ListTodo className="mb-4 h-10 w-10 text-muted-foreground" />
                  <h2 className="text-xl font-semibold">{t("board.emptyBoard.title")}</h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {t("board.emptyBoard.description")}
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground/80">
                    {t("board.emptyBoard.hint")}
                  </p>
                  <div className="mt-5">
                    <AddList
                      boardId={boardId!}
                      existingLists={lists}
                      buttonLabel={t("board.emptyBoard.action")}
                      buttonVariant="default"
                      buttonClassName="h-10"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                {lists.map((list, index) => (
                  <ListColumn
                    key={list.id}
                    list={list}
                    index={index}
                    filters={boardCardFilters}
                    includeArchived={showArchived}
                  />
                ))}
                <AddList boardId={boardId!} existingLists={lists} />
              </>
            )}
          </div>
          <DragOverlay>
            {activeCard ? (
              <div className="w-[17rem]">
                <CardContent card={activeCard} isDragOverlay />
              </div>
            ) : activeList ? (
              <div className="flex h-full w-72 shrink-0 flex-col overflow-hidden rounded-[8px] border border-[#1c1d1f] bg-[#141516] shadow-2xl">
                <div className="flex items-center gap-2 px-3 py-2 font-medium">
                  {activeList.name}
                </div>
                <div className="min-h-0 flex-1 overflow-hidden px-2">
                  <div className="flex flex-col gap-2 pb-2">
                    {filterCardsForBoard(getCards(activeList.id), boardCardFilters, getCardSearchData).map((card) => (
                      <CardContent key={card.id} card={card} />
                    ))}
                  </div>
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
