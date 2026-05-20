// Shared chip-preview row for the parsed-input surfaces (QuickAddBar +
// TaskCreateDialog). Renders one chip per ParsedToken with kind-tinted
// styling. +project names with no matching project render muted-red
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
  date: { icon: Calendar, className: "text-amber-700 dark:text-amber-300 bg-amber-500/10" },
  label: { icon: Tag, className: "text-indigo-700 dark:text-indigo-300 bg-indigo-500/10" },
  context: { icon: AtSign, className: "text-blue-700 dark:text-blue-300 bg-blue-500/10" },
  project: { icon: Folder, className: "text-orange-700 dark:text-orange-300 bg-orange-500/10" },
  recurrence: { icon: RotateCw, className: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10" },
};

const PRIORITY_DISPLAY: Record<string, Omit<ChipDisplay, "label">> = {
  Urgent: { icon: ChevronsUp, className: "text-red-700 dark:text-red-300 bg-red-500/10" },
  High: { icon: ChevronUp, className: "text-amber-700 dark:text-amber-300 bg-amber-500/10" },
  Medium: { icon: Minus, className: "text-zinc-700 dark:text-zinc-300 bg-zinc-500/10" },
  Low: { icon: ChevronDown, className: "text-slate-700 dark:text-slate-300 bg-slate-500/10" },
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
  /** Lowercased name → project id; missing entries render muted-red. */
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
              className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-300"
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
