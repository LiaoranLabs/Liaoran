import type { UIEvent } from "react";
import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, Wrench } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import {
  getToolGroups,
  getTriggerBadgeNames,
  getVisibleToolNames,
  toggleToolSelection,
  type ToolOption,
} from "./tool-multi-select.helpers";

interface ToolMultiSelectProps {
  selectedTools: string[];
  onChange: (tools: string[]) => void;
  availableTools: ToolOption[];
  label?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

export function ToolMultiSelect({
  selectedTools,
  onChange,
  availableTools,
  label = "Tools",
  placeholder = "Search tools…",
  className,
  disabled,
}: ToolMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  function stopScrollPropagation(event: UIEvent<HTMLDivElement>) {
    event.stopPropagation();
  }

  const groups = useMemo(
    () => getToolGroups(availableTools, query),
    [availableTools, query]
  );
  const visibleToolNames = useMemo(() => getVisibleToolNames(groups), [groups]);
  const triggerBadges = useMemo(
    () => getTriggerBadgeNames(selectedTools, availableTools, 3),
    [availableTools, selectedTools]
  );

  const visibleSelectedCount = visibleToolNames.filter((name) =>
    selectedTools.includes(name)
  ).length;
  const allVisibleSelected =
    visibleToolNames.length > 0 && visibleSelectedCount === visibleToolNames.length;

  function handleToggle(toolName: string) {
    onChange(toggleToolSelection(selectedTools, toolName));
  }

  function handleSelectAll() {
    const next = Array.from(new Set([...selectedTools, ...visibleToolNames]));
    onChange(next);
  }

  function handleClear() {
    if (!query.trim()) {
      onChange([]);
      return;
    }

    const visibleSet = new Set(visibleToolNames);
    onChange(selectedTools.filter((name) => !visibleSet.has(name)));
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            className="h-auto min-h-10 w-full justify-between px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left">
              <Wrench className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium">
                    {selectedTools.length} tool{selectedTools.length !== 1 ? "s" : ""} selected
                  </span>
                  {triggerBadges.map((toolName) => (
                    <Badge key={toolName} variant="secondary" className="max-w-full truncate">
                      {toolName}
                    </Badge>
                  ))}
                  {selectedTools.length > triggerBadges.length && (
                    <Badge variant="outline">+{selectedTools.length - triggerBadges.length}</Badge>
                  )}
                </div>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          portalled={false}
          onWheelCapture={stopScrollPropagation}
          onTouchMoveCapture={stopScrollPropagation}
          className="grid w-[min(32rem,calc(100vw-2rem))] max-h-[min(32rem,var(--radix-popover-content-available-height))] grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-0"
        >
          <div className="flex flex-col gap-3 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={placeholder}
                className="pl-9"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {visibleSelectedCount}/{visibleToolNames.length || availableTools.length} visible selected
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleSelectAll}
                  disabled={visibleToolNames.length === 0 || allVisibleSelected}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleClear}
                  disabled={selectedTools.length === 0}
                >
                  Clear
                </Button>
              </div>
            </div>
          </div>

          <div className="min-h-0 overflow-y-auto overscroll-contain border-t px-3 py-3">
            <div className="space-y-3">
                {groups.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                    No tools match “{query.trim()}”.
                  </div>
                ) : (
                  groups.map((group) => (
                    <div key={group.key} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                          {group.label}
                        </p>
                        <Badge variant="outline">{group.tools.length}</Badge>
                      </div>
                      <div className="space-y-1">
                        {group.tools.map((tool) => {
                          const checked = selectedTools.includes(tool.name);

                          return (
                            <div
                              key={tool.name}
                              role="button"
                              tabIndex={0}
                              onClick={() => handleToggle(tool.name)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  handleToggle(tool.name);
                                }
                              }}
                              className={cn(
                                "flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors outline-none",
                                checked
                                  ? "border-primary/40 bg-primary/5"
                                  : "border-border hover:bg-accent/50"
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                readOnly
                                tabIndex={-1}
                                className="mt-0.5 h-4 w-4 rounded border-input pointer-events-none"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium">{tool.name}</span>
                                  {tool.isReadOnly && <Badge variant="outline">Read-only</Badge>}
                                </div>
                                <p className="text-xs leading-5 text-muted-foreground">
                                  {tool.description}
                                </p>
                              </div>
                              {checked && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <p className="text-xs text-muted-foreground">
        Search by tool name or description, then click a row to toggle selection.
      </p>
    </div>
  );
}
