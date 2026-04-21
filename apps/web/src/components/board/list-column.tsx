import type { List } from "@liaoran/shared";
import { api } from "@/api/client";
import { useCards } from "@/hooks/use-cards";
import { useUpdateList } from "@/hooks/use-lists";
import { useProjectAgents } from "@/hooks/use-project-agents";
import type { Label } from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";
import { useUiStore, type BoardCardFilters } from "@/stores/ui";
import { useAgentLogStore } from "@/stores/agent-logs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { CollisionPriority } from "@dnd-kit/abstract";
import { LIST_GROUP, SORTABLE_PLUGINS } from "@/components/board/dnd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Archive, Bot, MessageSquare, MoreHorizontal, Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useParams } from "react-router";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AddCard } from "./add-card";
import { CardItem } from "./card-item";
import { filterCardsForBoard } from "./card-item.helpers";
import { getListEmptyState, hasActiveBoardCardFilters } from "./list-column.helpers";

export function ListColumn({
  list,
  index,
  filters,
  includeArchived = false,
  onResetFilters,
}: {
  list: List;
  index: number;
  filters: BoardCardFilters;
  includeArchived?: boolean;
  onResetFilters: () => void;
}) {
  const { projectId } = useParams();
  const { t } = useI18n();
  const { data: cards = [] } = useCards(list.id, includeArchived);
  const updateList = useUpdateList();
  const openNewChat = useUiStore((s) => s.openNewChat);
  const { data: projectAgents = [] } = useProjectAgents(projectId ?? "");
  const pendingCardIds = useAgentLogStore((s) => s.pendingCardIds);
  const runningCardIds = useAgentLogStore((s) => s.runningCardIds);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [chatPopoverOpen, setChatPopoverOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const isChat = list.kind === "chat";
  const hasSearchQuery = filters.search.trim().length > 0;
  const cardLabelQueries = useQueries({
    queries: hasSearchQuery
      ? cards.map((card) => ({
          queryKey: ["card-labels", card.id],
          queryFn: () => api.get<Label[]>(`/cards/${card.id}/labels`),
        }))
      : [],
  });
  const labelNamesByCardId = useMemo(
    () =>
      Object.fromEntries(
        cards.map((card, index) => [card.id, (cardLabelQueries[index]?.data ?? []).map((label) => label.name)]),
      ) as Record<string, string[]>,
    [cardLabelQueries, cards],
  );
  const agentNameById = useMemo(
    () => Object.fromEntries(projectAgents.map((assignment) => [assignment.agentId, assignment.agent.name])),
    [projectAgents],
  );
  const filteredCards = useMemo(
    () =>
      filterCardsForBoard(cards, filters, (card) => ({
        assigneeName: card.assigneeId ? agentNameById[card.assigneeId] ?? null : null,
        // Agent members also count for search — "search agent hr" should find
        // a card where the hr agent is a member but not the assignee.
        memberNames: (card.memberIds ?? [])
          .map((id) => agentNameById[id])
          .filter((name): name is string => !!name),
        labelNames: labelNamesByCardId[card.id] ?? [],
        isAgentPending: pendingCardIds.has(card.id),
        isAgentRunning: runningCardIds.has(card.id),
      })),
    [agentNameById, cards, filters, labelNamesByCardId, pendingCardIds, runningCardIds],
  );
  const emptyState = getListEmptyState({
    listKind: list.kind,
    totalCards: cards.length,
    filteredCards: filteredCards.length,
    hasActiveFilters: hasActiveBoardCardFilters(filters),
  });

  const { ref: setSortableRef, isDragging } = useSortable({
    id: `list-sortable:${list.id}`,
    index,
    type: "list",
    accept: "list",
    group: LIST_GROUP,
    handle: handleRef,
    plugins: SORTABLE_PLUGINS,
    data: { type: "list", list },
  });

  const { ref: setDroppableRef, isDropTarget: isOver } = useDroppable({
    id: list.id,
    type: "column",
    accept: "card",
    collisionPriority: CollisionPriority.Low,
    data: { type: "column", list },
  });

  useEffect(() => {
    if (!editing) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const timer = setTimeout(() => {
      if (document.activeElement !== inputRef.current) {
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    }, 100);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [editing]);

  function startEditing() {
    setName(list.name);
    setEditing(true);
  }

  function handleNewChatInList(agentId: string, agentName: string) {
    setChatPopoverOpen(false);
    openNewChat(agentId, agentName);
  }

  function commitRename() {
    if (!editing) return;
    const trimmed = name.trim();
    if (trimmed && trimmed !== list.name) {
      updateList.mutate({ listId: list.id, name: trimmed });
    }
    setEditing(false);
  }

  function renderChatAction(className?: string) {
    return (
      <Popover open={chatPopoverOpen} onOpenChange={setChatPopoverOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            className={className ?? "w-full justify-start text-muted-foreground"}
          >
            <MessageSquare className="mr-2 h-4 w-4" />
            {t("board.newChat")}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-1">
          {projectAgents.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t("board.noAgentsInProject")}</p>
          ) : (
            projectAgents.map((pa) => (
              <button
                key={pa.agentId}
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                onClick={() => handleNewChatInList(pa.agentId, pa.agent.name)}
              >
                <Bot className="h-4 w-4 text-primary" />
                {pa.agent.name}
              </button>
            ))
          )}
        </PopoverContent>
      </Popover>
    );
  }

  function handleBlur(e: React.FocusEvent) {
    const related = e.relatedTarget as HTMLElement | null;
    if (related?.closest("[data-slot=dropdown-menu-trigger]")) return;
    commitRename();
  }

  return (
    <div
      ref={setSortableRef}
      className={`flex h-full w-72 shrink-0 flex-col rounded-[8px] border border-[#1c1d1f] bg-[#141516] ${list.archivedAt ? "opacity-50" : ""} ${isDragging ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-1 px-3 py-2">
        {editing ? (
          <Input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={handleBlur}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") setEditing(false);
            }}
            className="h-7 text-sm font-medium"
          />
        ) : (
          <div
            ref={handleRef}
            className="flex flex-1 cursor-grab items-center gap-2 font-medium"
            onDoubleClick={startEditing}
          >
            {list.name}
            <Badge variant="secondary" className="text-xs">
              {filteredCards.length}
            </Badge>
          </div>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" className="shrink-0">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!list.archivedAt && (
              <DropdownMenuItem onSelect={startEditing}>
                <Pencil className="h-4 w-4" />
                {t("board.rename")}
              </DropdownMenuItem>
            )}
            {list.archivedAt ? (
              <DropdownMenuItem
                onSelect={() => updateList.mutate({ listId: list.id, archived: false })}
              >
                <Archive className="h-4 w-4" />
                {t("board.unarchive")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => setConfirmArchive(true)}>
                <Archive className="h-4 w-4" />
                {t("board.archive")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        ref={setDroppableRef}
        className={`min-h-0 flex-1 overflow-y-auto px-2 transition-colors duration-200 ${isOver ? "bg-primary/10 ring-1 ring-inset ring-primary/20" : ""}`}
      >
        {emptyState ? (
          <div className="flex h-full items-center justify-center py-3">
            <div className="flex w-full flex-col items-center rounded-lg border border-dashed border-border/80 bg-background/40 px-4 py-8 text-center">
              <p className="text-sm font-medium">{t(emptyState.titleKey)}</p>
              <p className="mt-2 text-sm text-muted-foreground">{t(emptyState.descriptionKey)}</p>
              <div className="mt-4 w-full max-w-[12rem]">
                {emptyState.kind === "filtered" ? (
                  <Button className="w-full" onClick={onResetFilters}>
                    {t(emptyState.actionLabelKey)}
                  </Button>
                ) : isChat ? (
                  renderChatAction("w-full justify-center")
                ) : (
                  <AddCard listId={list.id} existingCards={cards} />
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col gap-2 pb-2">
            {filteredCards.map((card, cardIndex) => (
              <CardItem key={card.id} card={card} index={cardIndex} />
            ))}
          </div>
        )}
      </div>
      {!emptyState && (
        <div className="p-2">
          {isChat ? renderChatAction() : <AddCard listId={list.id} existingCards={cards} />}
        </div>
      )}
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={t("board.archiveList")}
        description={`${t("board.archiveListConfirmDescriptionPrefix")}${list.name}${t("board.archiveListConfirmDescriptionMiddle")}${t("board.archiveListConfirmDescriptionSuffix")}`}
        confirmLabel={t("board.archive")}
        onConfirm={() => updateList.mutate({ listId: list.id, archived: true })}
      />
    </div>
  );
}
