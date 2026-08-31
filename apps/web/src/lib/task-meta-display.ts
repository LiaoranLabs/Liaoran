import type { Task } from "@liaoran/shared";
import {
  Battery,
  BatteryMedium,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Minus,
  Zap,
} from "lucide-react";
import type { TranslationKey } from "@/locales/schema";

type IconComponent = typeof Minus;

interface ChipMeta {
  Icon: IconComponent;
  color: string;
  tone: string;
  labelKey: TranslationKey;
}

export const PRIORITY_DISPLAY: Record<
  NonNullable<Task["priority"]>,
  ChipMeta
> = {
  urgent: {
    Icon: ChevronsUp,
    color: "var(--priority-urgent)",
    tone: "text-priority-urgent",
    labelKey: "task.priority.urgent",
  },
  high: {
    Icon: ChevronUp,
    color: "var(--priority-high)",
    tone: "text-priority-high",
    labelKey: "task.priority.high",
  },
  medium: {
    Icon: Minus,
    color: "var(--priority-medium)",
    tone: "text-priority-medium",
    labelKey: "task.priority.medium",
  },
  low: {
    Icon: ChevronDown,
    color: "var(--priority-low)",
    tone: "text-priority-low",
    labelKey: "task.priority.low",
  },
};

export const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  ChipMeta
> = {
  high: {
    Icon: Zap,
    color: "var(--energy-high)",
    tone: "text-energy-high",
    labelKey: "task.energy.high",
  },
  medium: {
    Icon: BatteryMedium,
    color: "var(--energy-medium)",
    tone: "text-energy-medium",
    labelKey: "task.energy.medium",
  },
  low: {
    Icon: Battery,
    color: "var(--energy-low)",
    tone: "text-energy-low",
    labelKey: "task.energy.low",
  },
};
