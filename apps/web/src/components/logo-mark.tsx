import LogoSvg from "../../../../logo.svg?react";
import type { LucideProps } from "lucide-react";
import { forwardRef } from "react";
import { cn } from "@/lib/utils";

export const LiaoranIcon = forwardRef<SVGSVGElement, LucideProps>(
  function LiaoranIcon({ size = 24, "aria-label": label, ...props }, ref) {
    return (
      <LogoSvg
        ref={ref}
        width={size}
        height={size}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        {...props}
      />
    );
  },
);

type LogoMarkTone = "full" | "mono" | "muted";

interface LogoMarkProps {
  className?: string;
  label?: string;
  tone?: LogoMarkTone;
}

export function LogoMark({ className, label, tone = "full" }: LogoMarkProps) {
  return (
    <LiaoranIcon
      aria-label={label}
      role={label ? "img" : undefined}
      className={cn(
        "block shrink-0",
        tone !== "full" && "[&_path]:!fill-current",
        tone === "muted" && "text-muted-foreground",
        className,
      )}
    />
  );
}
