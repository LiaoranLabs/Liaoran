import LogoSvg from "../../../../logo.svg?react";
import { cn } from "@/lib/utils";

type LogoMarkTone = "full" | "mono" | "muted";

interface LogoMarkProps {
  className?: string;
  label?: string;
  tone?: LogoMarkTone;
}

export function LogoMark({ className, label, tone = "full" }: LogoMarkProps) {
  const accessibilityProps = label
    ? { "aria-label": label, role: "img" as const }
    : { "aria-hidden": true as const };

  if (tone !== "full") {
    return (
      <span
        {...accessibilityProps}
        className={cn(
          "inline-flex shrink-0 [&_path]:!fill-current [&_svg]:block [&_svg]:size-full",
          tone === "muted" ? "text-muted-foreground" : "text-current",
          className,
        )}
      >
        <LogoSvg aria-hidden="true" />
      </span>
    );
  }

  return (
    <span
      {...accessibilityProps}
      className={cn(
        "inline-flex shrink-0 [&_svg]:block [&_svg]:size-full",
        className,
      )}
    >
      <LogoSvg aria-hidden="true" />
    </span>
  );
}
