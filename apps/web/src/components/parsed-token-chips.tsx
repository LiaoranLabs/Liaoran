// Shared chip-preview row for the parsed-input surfaces (QuickAddBar +
// TaskCreateDialog). Renders one chip per ParsedToken with kind-tinted
// styling. +project names with no matching project render an error
// (projects aren't auto-created; labels/contexts are).
import type { ParsedToken } from "@liaoran/shared/task-input/parse-task-input";
import {
  AtSign,
  Calendar,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Folder,
  Minus,
  RotateCw,
  Tag,
  type LucideIcon,
} from "lucide-react";

interface ChipDisplay {
  icon: LucideIcon;
  className: string;
  label: string;
}

const KIND_DISPLAY: Record<
  Exclude<ParsedToken["kind"], "priority">,
  Omit<ChipDisplay, "label">
> = {
  date: { icon: Calendar, className: "text-warning-foreground bg-warning" },
  label: { icon: Tag, className: "text-token-label-foreground bg-token-label" },
  context: { icon: AtSign, className: "text-info-foreground bg-info" },
  project: { icon: Folder, className: "text-token-project-foreground bg-token-project" },
  recurrence: { icon: RotateCw, className: "text-success-foreground bg-success" },
};

const PRIORITY_DISPLAY: Record<string, Omit<ChipDisplay, "label">> = {
  Urgent: { icon: ChevronsUp, className: "text-danger-foreground bg-danger" },
  High: { icon: ChevronUp, className: "text-warning-foreground bg-warning" },
  Medium: { icon: Minus, className: "text-priority-medium bg-priority-medium-bg" },
  Low: { icon: ChevronDown, className: "text-priority-low bg-priority-low-bg" },
};

function chipFor(token: ParsedToken): ChipDisplay {
  if (token.kind === "priority") {
    const tone = PRIORITY_DISPLAY[token.display] ?? PRIORITY_DISPLAY.Medium;
    return { ...tone, label: token.display };
  }
  return { ...KIND_DISPLAY[token.kind], label: token.display };
}

export interface ParsedTokenChipsProps {
  tokens: readonly ParsedToken[];
  /** Lowercased name → project id; missing entries render an error chip. */
  knownProjectsLower: ReadonlySet<string>;
  className?: string;
}

export function ParsedTokenChips({
  tokens,
  knownProjectsLower,
  className,
}: ParsedTokenChipsProps) {
  if (tokens.length === 0) return null;
  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${className ?? ""}`.trim()}
    >
      {tokens.map((token) => {
        const lower = token.display.toLowerCase();
        const isUnresolved =
          token.kind === "project" && !knownProjectsLower.has(lower);
        const d = chipFor(token);
        const Icon = d.icon;
        if (isUnresolved) {
          return (
            <span
              key={`${token.kind}:${token.start}`}
              className="inline-flex items-center gap-1 rounded-full bg-danger px-2 py-0.5 text-xs text-danger-foreground"
            >
              <Icon className="h-3 w-3" />
              {d.label}
            </span>
          );
        }
        return (
          <span
            key={`${token.kind}:${token.start}`}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${d.className}`}
          >
            <Icon className="h-3 w-3" />
            {d.label}
          </span>
        );
      })}
    </div>
  );
}
