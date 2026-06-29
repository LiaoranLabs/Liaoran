import LogoSvg from "../../../../logo.svg?react";
import { cn } from "@/lib/utils";

interface LogoMarkProps {
  className?: string;
  label: string;
}

export function LogoMark({ className, label }: LogoMarkProps) {
  return (
    <span
      aria-label={label}
      className={cn("inline-flex shrink-0 [&_svg]:block [&_svg]:size-full", className)}
      role="img"
    >
      <LogoSvg />
    </span>
  );
}
