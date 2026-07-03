import type { Label } from "@liaoran/shared";
import type * as React from "react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  getLabelClasses,
  LABEL_COLOR_OPTIONS,
  useDeleteLabel,
  useLabel,
  useRenameLabel,
  useSetLabelColor,
} from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

export function LabelRenamePopover({
  label,
  children,
  open,
  onOpenChange,
  onRenamed,
  onDeleted,
  anchor,
}: {
  label: Pick<Label, "name" | "kind">;
  children: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed?: (oldName: string, newName: string) => void;
  onDeleted?: (name: string) => void;
  /** Element the popover is positioned against (the clicked label chip). */
  anchor?: Element | null;
}) {
  const { t } = useI18n();
  const rename = useRenameLabel();
  const del = useDeleteLabel();
  const setColor = useSetLabelColor();
  // The live label carries the current color; falls back to gray (the display
  // default for a color-less label) so a swatch always reads as selected.
  const { data: liveLabel } = useLabel(label.name);
  const color = liveLabel?.color ?? "gray";

  function handleColor(next: string) {
    if (next === color) return;
    void setColor.mutateAsync({ name: label.name, color: next });
  }

  const isContext = label.kind === "context";
  const stripPrefix = (name: string) =>
    isContext ? name.replace(/^@+/, "") : name;
  const addPrefix = (name: string) =>
    isContext ? (name.startsWith("@") ? name : `@${name}`) : name;

  const [value, setValue] = useState(stripPrefix(label.name));
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(stripPrefix(label.name));
      setError(null);
      setConfirmingDelete(false);
    }
  }, [open, label.name]);

  async function submit() {
    const trimmed = value.trim();
    if (!trimmed) return;
    const newName = addPrefix(trimmed);
    if (newName === label.name) {
      onOpenChange(false);
      return;
    }
    try {
      await rename.mutateAsync({ oldName: label.name, newName });
      onRenamed?.(label.name, newName);
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message.includes("409") || message.includes("conflict")) {
        setError(t("labels.rename.conflict"));
      } else {
        setError(message || "Error");
      }
    }
  }

  async function handleDelete() {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    try {
      await del.mutateAsync({ name: label.name });
      onDeleted?.(label.name);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
      setConfirmingDelete(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={children as React.ReactElement} />
      <PopoverContent align="start" anchor={anchor} className="w-72 p-3">
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("labels.rename.title")}
        </label>
        <Input
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onOpenChange(false);
            }
          }}
          placeholder={t("labels.rename.placeholder")}
          className="h-8 text-sm"
        />
        {error && (
          <p className="mt-2 text-xs text-destructive">{error}</p>
        )}
        {/* Contexts (@name) don't carry a color — only labels are colorable. */}
        {!isContext && (
          <>
            <span className="mb-1.5 mt-3 block text-xs font-medium text-muted-foreground">
              {t("labels.color.title")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {LABEL_COLOR_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={option}
                  aria-pressed={option === color}
                  onClick={() => handleColor(option)}
                  className={cn(
                    "h-6 w-6 rounded-full border transition-transform",
                    getLabelClasses(option),
                    option === color
                      ? "ring-2 ring-ring ring-offset-1 ring-offset-background"
                      : "hover:scale-110",
                  )}
                />
              ))}
            </div>
          </>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <Button
            type="button"
            size="xs"
            variant={confirmingDelete ? "destructive" : "ghost"}
            onClick={handleDelete}
            disabled={del.isPending}
            className={
              confirmingDelete
                ? undefined
                : "text-destructive hover:text-destructive"
            }
          >
            {confirmingDelete
              ? t("labels.delete.confirm")
              : t("labels.delete.action")}
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="button" size="xs" onClick={submit}>
              {t("common.save")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
