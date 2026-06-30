import type { MouseEventHandler } from "react";
import { LogoMark } from "@/components/logo-mark";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type AutoLiaoranSubmitButtonSize = "sm" | "lg";

const SIZE_CLASSES: Record<
  AutoLiaoranSubmitButtonSize,
  { root: string; toggle: string; submit: string }
> = {
  sm: {
    root: "h-8 rounded-md",
    toggle: "w-8",
    submit: "px-3 text-sm",
  },
  lg: {
    root: "h-11 rounded-lg",
    toggle: "w-11",
    submit: "px-4 text-sm",
  },
};

interface AutoLiaoranSubmitButtonProps {
  label: string;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  disabled?: boolean;
  type?: "button" | "submit";
  onClick?: MouseEventHandler<HTMLButtonElement>;
  size?: AutoLiaoranSubmitButtonSize;
  className?: string;
}

export function AutoLiaoranSubmitButton({
  label,
  pressed,
  onPressedChange,
  disabled,
  type = "button",
  onClick,
  size = "sm",
  className,
}: AutoLiaoranSubmitButtonProps) {
  const { t } = useI18n();
  const classes = SIZE_CLASSES[size];

  return (
    <div
      className={cn(
        "inline-flex shrink-0 overflow-hidden border transition-all focus-within:ring-3 focus-within:ring-ring/50",
        classes.root,
        disabled
          ? "border-border bg-muted/40 text-muted-foreground opacity-70"
          : "border-primary/45 bg-background shadow-sm",
        className,
      )}
    >
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={t("task.create.autoLiaoran.a11y")}
        title={t("task.create.autoLiaoran.tooltip")}
        disabled={disabled}
        onClick={() => onPressedChange(!pressed)}
        className={cn(
          "inline-flex h-full items-center justify-center border-r outline-none transition disabled:cursor-not-allowed",
          classes.toggle,
          disabled
            ? "border-border bg-muted/40"
            : "border-liaoran-border bg-background text-muted-foreground hover:bg-liaoran hover:text-liaoran-foreground focus-visible:bg-liaoran",
          pressed &&
            !disabled &&
            "bg-liaoran text-liaoran-foreground hover:bg-liaoran-hover focus-visible:bg-liaoran-hover",
        )}
      >
        <LogoMark tone={pressed && !disabled ? "full" : "muted"} className="size-4" />
      </button>
      <button
        type={type}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "inline-flex h-full items-center justify-center font-medium outline-none transition active:translate-y-px disabled:cursor-not-allowed",
          disabled
            ? "bg-transparent text-muted-foreground"
            : "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:bg-primary/90",
          classes.submit,
        )}
      >
        {label}
      </button>
    </div>
  );
}
