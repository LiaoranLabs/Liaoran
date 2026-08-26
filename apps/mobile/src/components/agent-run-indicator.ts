
import type { AgentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import {
  Hourglass,
  Loader2,
  MessageSquare,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react-native";


export const RUN_INDICATOR_ICONS: Record<
  AgentRunIndicator["icon"],
  LucideIcon
> = {
  queued: Hourglass,
  spinner: Loader2,
  reply: MessageSquare,
  approval: ShieldAlert,
};
