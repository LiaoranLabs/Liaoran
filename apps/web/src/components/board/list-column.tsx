import type { List } from "@liaoran/shared";
import { POSITION_GAP } from "@liaoran/shared";
import { useCards, useCreateCard, useUpdateCard } from "@/hooks/use-cards";
import { useUpdateList } from "@/hooks/use-lists";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { useUiStore } from "@/stores/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useDroppable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Archive, Bot, MessageSquare, MoreHorizontal, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AddCard } from "./add-card";
import { CardItem } from "./card-item";

export function ListColumn({ list }: { list: List }) {
  const { projectId } = useParams();
  const { data: cards = [] } = useCards(list.id);
  const updateList = useUpdateList();
  const createCard = useCreateCard();
  const updateCard = useUpdateCard();
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const { data: projectAgents = [] } = useProjectAgents(projectId ?? "");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [chatPopoverOpen, setChatPopoverOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isChat = list.kind === "chat";

  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: list.id, data: { type: "list", list } });

  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: `list-drop-${list.id}`,
    data: { type: "list", list },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  // When editing becomes true, focus + select the input.
  // useEffect ensures this runs after the input is in the DOM,
  // and survives any focus-stealing from Radix dropdown unmount.
  useEffect(() => {
    if (!editing) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    // Also schedule a fallback in case Radix steals focus after rAF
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

  async function handleNewChatInList(agentId: string, agentName: string) {
    setChatPopoverOpen(false);
    const lastPosition = cards.length > 0 ? cards[cards.length - 1].position : 0;
    const card = await createCard.mutateAsync({
      listId: list.id,
      name: `Chat with ${agentName}`,
      position: lastPosition + POSITION_GAP,
    });
    await updateCard.mutateAsync({
      cardId: card.id,
      assigneeId: agentId,
      status: "discussion",
    });
    openCardDetail(card.id);
  }

  function commitRename() {
    if (!editing) return;
    const trimmed = name.trim();
    if (trimmed && trimmed !== list.name) {
      updateList.mutate({ listId: list.id, name: trimmed });
    }
    setEditing(false);
  }

  function handleBlur(e: React.FocusEvent) {
    // If focus moves to the dropdown trigger (the "..." button) inside the same
    // header row, don't commit — the user is just interacting with the menu.
    const related = e.relatedTarget as HTMLElement | null;
    if (related?.closest("[data-slot=dropdown-menu-trigger]")) return;
    commitRename();
  }

  return (
    <div
      ref={setSortableRef}
      style={style}
      className={`flex h-full w-72 shrink-0 flex-col rounded-[8px] border border-[#1c1d1f] bg-[#141516] ${list.archivedAt ? "opacity-50" : ""}`}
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
            {...attributes}
            {...listeners}
            className="flex flex-1 items-center gap-2 cursor-grab font-medium"
            onDoubleClick={startEditing}
          >
            {list.name}
            <Badge variant="secondary" className="text-xs">
              {cards.length}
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
                Rename
              </DropdownMenuItem>
            )}
            {list.archivedAt ? (
              <DropdownMenuItem
                onSelect={() => updateList.mutate({ listId: list.id, archived: false })}
              >
                <Archive className="h-4 w-4" />
                Unarchive
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => setConfirmArchive(true)}>
                <Archive className="h-4 w-4" />
                Archive
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        <div
          ref={setDroppableRef}
          className={`transition-all duration-200 rounded ${isOver ? "bg-primary/10 ring-1 ring-primary/20" : ""}`}
        >
          <SortableContext
            items={cards.map((c) => c.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="flex flex-col gap-2 pb-2" style={{ minHeight: 20 }}>
              {cards.map((card) => (
                <CardItem key={card.id} card={card} />
              ))}
            </div>
          </SortableContext>
        </div>
      </div>
      <div className="p-2">
        {isChat ? (
          <Popover open={chatPopoverOpen} onOpenChange={setChatPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="w-full justify-start text-muted-foreground"
                disabled={createCard.isPending}
              >
                <MessageSquare className="mr-2 h-4 w-4" />
                New Chat
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-1">
              {projectAgents.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">No agents in this project</p>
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
        ) : (
          <AddCard listId={list.id} existingCards={cards} />
        )}
      </div>
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title="Archive list"
        description={`Archive "${list.name}" and all its cards? You can unarchive later.`}
        confirmLabel="Archive"
        onConfirm={() => updateList.mutate({ listId: list.id, archived: true })}
      />
    </div>
  );
}
