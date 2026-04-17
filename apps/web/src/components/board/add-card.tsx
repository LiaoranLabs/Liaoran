import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCreateCard } from "@/hooks/use-cards";
import { useI18n } from "@/lib/i18n";
import { POSITION_GAP } from "@liaoran/shared";
import type { Card } from "@liaoran/shared";
import { Plus, X } from "lucide-react";
import { useState } from "react";

export function AddCard({
  listId,
  existingCards,
}: {
  listId: string;
  existingCards: Card[];
}) {
  const { t } = useI18n();
  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState("");
  const createCard = useCreateCard();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;

    const lastPosition =
      existingCards.length > 0
        ? existingCards[existingCards.length - 1].position
        : 0;

    await createCard.mutateAsync({
      listId,
      name: name.trim(),
      position: lastPosition + POSITION_GAP,
    });

    setName("");
  }

  if (!isAdding) {
    return (
      <Button
        variant="ghost"
        className="w-full justify-start text-muted-foreground"
        onClick={() => setIsAdding(true)}
      >
        <Plus className="mr-2 h-4 w-4" />
        {t("board.addCard")}
      </Button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <Input
        placeholder={t("board.cardNamePlaceholder")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
        onBlur={() => {
          if (!name.trim()) setIsAdding(false);
        }}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={createCard.isPending}>
          {t("board.addAction")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setIsAdding(false);
            setName("");
          }}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}
