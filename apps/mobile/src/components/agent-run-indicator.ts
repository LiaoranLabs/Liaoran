/**
 * Mobile rendering of the shared agent-run indicator contract
 * (@liaoran/shared/agent/run-indicator): tone → TONE_CLASSES and icon
 * token → lucide glyph. `spin` maps to an ActivityIndicator on native
 * (lucide icons don't animate in RN) — surfaces render a spinner
 * instead of the icon when indicator.spin is true.
 */
import type { AgentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import {
  Hourglass,
  Loader2,
  MessageSquare,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react-native";
// Tones need no mapping layer: the shared indicator's tone names are a
// subset of TONE_CLASSES keys — index it directly.
export const RUN_INDICATOR_ICONS: Record<
  AgentRunIndicator["icon"],
  LucideIcon
> = {
  queued: Hourglass,
  spinner: Loader2,
  reply: MessageSquare,
  approval: ShieldAlert,
};
