import type { Card } from "@liaoran/shared";
import { useCardLabels, getLabelClasses } from "@/hooks/use-labels";
import { useUiStore } from "@/stores/ui";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Calendar } from "lucide-react";

function CardLabels({ cardId }: { cardId: string }) {
  const { data: labels } = useCardLabels(cardId);
  if (!labels || labels.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {labels.map((label) => {
        const colors = getLabelClasses(label.color);
        return (
          <span
            key={label.id}
            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${colors.bg} ${colors.text}`}
          >
            {label.name}
          </span>
        );
      })}
    </div>
  );
}

export function CardItem({ card }: { card: Card }) {
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: card.id, data: { type: "card", card } });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      onClick={() => openCardDetail(card.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openCardDetail(card.id);
        }
      }}
      className="cursor-pointer rounded-lg border border-border bg-background p-3 shadow-sm transition-all duration-150 hover:border-primary/20 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p className="text-sm">{card.name}</p>
      <CardLabels cardId={card.id} />
      {card.dueDate && (
        <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          <Calendar className="h-3 w-3" />
          {new Date(card.dueDate).toLocaleDateString()}
        </div>
      )}
    </div>
  );
}
