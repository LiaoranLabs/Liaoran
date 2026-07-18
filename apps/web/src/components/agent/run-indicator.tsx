/**
 * Web rendering of the shared agent-run indicator contract
 * (@liaoran/shared/agent/run-indicator): tone → chip classes and
 * icon token → lucide glyph. Every run pill/button on web reads these
 * so spinner/tone/label semantics can't drift per surface.
 */
import type { AgentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import {
  Hourglass,
  Loader2,
  MessageSquare,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";

export const RUN_INDICATOR_TONE_CLASSES: Record<
  AgentRunIndicator["tone"],
  string
> = {
  neutral: "border-border bg-muted text-muted-foreground hover:bg-accent",
  warning:
    "border-warning-border bg-warning text-warning-foreground hover:border-warning-border-strong hover:bg-warning-hover",
  info: "border-info-border bg-info text-info-foreground hover:bg-info-hover",
};

const RUN_INDICATOR_ICONS: Record<AgentRunIndicator["icon"], LucideIcon> = {
  queued: Hourglass,
  spinner: Loader2,
  reply: MessageSquare,
  approval: ShieldAlert,
};

export function RunIndicatorIcon({
  indicator,
  className,
}: {
  indicator: AgentRunIndicator;
  className?: string;
}) {
  const Icon = RUN_INDICATOR_ICONS[indicator.icon];
  return (
    <Icon
      className={`${className ?? "size-3"}${indicator.spin ? " animate-spin" : ""}`}
    />
  );
}
