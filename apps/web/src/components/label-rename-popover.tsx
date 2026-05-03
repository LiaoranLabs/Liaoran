import type { Label } from "@liaoran/shared";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useRenameLabel } from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";

export function LabelRenamePopover({
  label,
  children,
  open,
  onOpenChange,
  onRenamed,
}: {
  label: Pick<Label, "name" | "kind">;
  children: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed?: (oldName: string, newName: string) => void;
}) {
  const { t } = useI18n();
  const rename = useRenameLabel();

  const isContext = label.kind === "context";
  const stripPrefix = (name: string) =>
    isContext ? name.replace(/^@+/, "") : name;
  const addPrefix = (name: string) =>
    isContext ? (name.startsWith("@") ? name : `@${name}`) : name;

  const [value, setValue] = useState(stripPrefix(label.name));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValue(stripPrefix(label.name));
      setError(null);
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

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3">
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
        <div className="mt-2 flex justify-end gap-2">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="xs"
            onClick={submit}
            disabled={
              !value.trim() ||
              addPrefix(value.trim()) === label.name ||
              rename.isPending
            }
          >
            {t("labels.rename.action")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
