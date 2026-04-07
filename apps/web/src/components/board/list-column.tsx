import type { List } from "@liaoran/shared";
import { useCards } from "@/hooks/use-cards";
import { useUpdateList } from "@/hooks/use-lists";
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
import { Archive, MoreHorizontal, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AddCard } from "./add-card";
import { CardItem } from "./card-item";

export function ListColumn({ list }: { list: List }) {
  const { data: cards = [] } = useCards(list.id);
  const updateList = useUpdateList();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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
      className={`flex h-full w-72 shrink-0 flex-col rounded-[8px] border border-[rgba(255,255,255,0.05)] bg-[rgba(255,255,255,0.02)] ${list.archivedAt ? "opacity-50" : ""}`}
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
        <AddCard listId={list.id} existingCards={cards} />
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
