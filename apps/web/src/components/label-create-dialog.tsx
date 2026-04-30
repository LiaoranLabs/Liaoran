import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  LABEL_COLOR_OPTIONS,
  getLabelClasses,
  useCreateLabel,
} from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface LabelCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = global label */
  projectId?: string | null;
}

export function LabelCreateDialog({
  open,
  onOpenChange,
  projectId = null,
}: LabelCreateDialogProps) {
  const { t } = useI18n();
  const create = useCreateLabel();
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>("gray");

  useEffect(() => {
    if (open) {
      setName("");
      setColor("gray");
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    await create.mutateAsync({ projectId, name: trimmed, color });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("filters.addLabel")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="label-name">{t("task.detail.newLabel")}</Label>
            <Input
              id="label-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("task.detail.newLabelPlaceholder")}
              autoFocus
              required
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {LABEL_COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={c}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs transition",
                  getLabelClasses(c),
                  color === c && "ring-2 ring-foreground/30 ring-offset-2 ring-offset-background",
                )}
              >
                {c}
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!name.trim() || create.isPending}>
              {create.isPending ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
