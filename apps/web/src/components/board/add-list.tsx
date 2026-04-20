import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCreateList } from "@/hooks/use-lists";
import { useI18n } from "@/lib/i18n";
import { POSITION_GAP } from "@liaoran/shared";
import type { List } from "@liaoran/shared";
import { Plus, X } from "lucide-react";
import { useState, type ComponentProps } from "react";

export function AddList({
  boardId,
  existingLists,
  buttonLabel,
  buttonVariant = "outline",
  buttonClassName,
}: {
  boardId: string;
  existingLists: List[];
  buttonLabel?: string;
  buttonVariant?: ComponentProps<typeof Button>["variant"];
  buttonClassName?: string;
}) {
  const { t } = useI18n();
  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState("");
  const createList = useCreateList();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;

    const lastPosition =
      existingLists.length > 0
        ? existingLists[existingLists.length - 1].position
        : 0;

    await createList.mutateAsync({
      boardId,
      name: name.trim(),
      position: lastPosition + POSITION_GAP,
    });

    setName("");
    setIsAdding(false);
  }

  if (!isAdding) {
    return (
      <Button
        variant={buttonVariant}
        className={buttonClassName ?? "h-auto w-72 shrink-0 justify-start p-3"}
        onClick={() => setIsAdding(true)}
      >
        <Plus className="mr-2 h-4 w-4" />
        {buttonLabel ?? t("board.addList")}
      </Button>
    );
  }

  return (
    <div className="w-72 shrink-0 rounded-lg border border-border bg-secondary/50 p-3">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <Input
          placeholder={t("board.listNamePlaceholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={createList.isPending}>
            {t("board.addListAction")}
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
    </div>
  );
}
