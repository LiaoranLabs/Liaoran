import { Sparkles } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface AutoLiaoranBadgeProps {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function AutoLiaoranBadge({
  pressed,
  onPressedChange,
  disabled,
  className,
}: AutoLiaoranBadgeProps) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={t("task.create.autoLiaoran.a11y")}
      title={t("task.create.autoLiaoran.tooltip")}
      disabled={disabled}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition disabled:cursor-not-allowed disabled:opacity-50",
        pressed
          ? "border-primary/45 bg-primary/10 text-primary hover:bg-primary/15"
          : "border-border bg-accent/20 text-foreground hover:bg-accent/40",
        className,
      )}
    >
      <Sparkles
        className={cn("size-4", pressed ? "text-primary" : "text-muted-foreground")}
      />
      <span>{t("task.create.autoLiaoran.badge")}</span>
    </button>
  );
}
