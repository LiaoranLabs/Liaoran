import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Search, Wrench } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  getToolGroups,
  getGroupToolNames,
  getTriggerBadgeNames,
  getVisibleToolNames,
  mergeSelectedToolsWithCatalog,
  toggleToolSelection,
  toggleGroupSelection,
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
  label,
  placeholder,
  className,
  disabled,
}: ToolMultiSelectProps) {
  const { locale, t } = useI18n();
  const resolvedLabel = label ?? t("toolSelect.tools");
  const resolvedPlaceholder = placeholder ?? t("toolSelect.searchPlaceholder");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const catalogTools = useMemo(
    () => mergeSelectedToolsWithCatalog(selectedTools, availableTools),
    [availableTools, selectedTools]
  );
  const groups = useMemo(
    () => getToolGroups(catalogTools, query),
    [catalogTools, query]
  );
  const visibleToolNames = useMemo(() => getVisibleToolNames(groups), [groups]);
  const triggerBadges = useMemo(
    () => getTriggerBadgeNames(selectedTools, catalogTools, 3),
    [catalogTools, selectedTools]
  );

  const visibleSelectedCount = visibleToolNames.filter((name) =>
    selectedTools.includes(name)
  ).length;
  const allVisibleSelected =
    visibleToolNames.length > 0 && visibleSelectedCount === visibleToolNames.length;

  function handleToggle(toolName: string) {
    onChange(toggleToolSelection(selectedTools, toolName));
  }

  function handleToggleGroup(group: typeof groups[number]) {
    onChange(toggleGroupSelection(selectedTools, getGroupToolNames(group)));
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

  const selectedSummary =
    locale === "zh-CN"
      ? `已选择 ${selectedTools.length} 个工具`
      : `${selectedTools.length} tool${selectedTools.length !== 1 ? "s" : ""} selected`;
  const visibleSelectedSummary =
    locale === "zh-CN"
      ? `${visibleSelectedCount}/${visibleToolNames.length || availableTools.length}${t("toolSelect.visibleSelected")}`
      : `${visibleSelectedCount}/${visibleToolNames.length || availableTools.length} ${t("toolSelect.visibleSelected")}`;

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label>{resolvedLabel}</Label>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        className="h-auto min-h-10 w-full justify-between px-3 py-2"
        onClick={() => setOpen(!open)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left">
          <Wrench className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium">{selectedSummary}</span>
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
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
      </Button>

      {open && (
        <div className="rounded-md border border-border bg-background">
          <div className="flex flex-col gap-3 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={resolvedPlaceholder}
                className="pl-9"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{visibleSelectedSummary}</span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleSelectAll}
                  disabled={visibleToolNames.length === 0 || allVisibleSelected}
                >
                  {t("toolSelect.selectAll")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleClear}
                  disabled={selectedTools.length === 0}
                >
                  {t("toolSelect.clear")}
                </Button>
              </div>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto overscroll-contain border-t px-3 py-3">
            <div className="space-y-4">
              {groups.length === 0 ? (
                <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                  {t("toolSelect.noToolsMatchPrefix")}{query.trim()}{t("toolSelect.noToolsMatchSuffix")}
                </div>
              ) : (
                groups.map((group) => {
                  const groupNames = getGroupToolNames(group);
                  const groupSelectedCount = groupNames.filter((n) => selectedTools.includes(n)).length;
                  const allGroupSelected = groupSelectedCount === groupNames.length;

                  return (
                    <div key={group.key} className="space-y-2">
                      <div
                        className="flex cursor-pointer items-center justify-between"
                        role="button"
                        tabIndex={0}
                        onClick={() => handleToggleGroup(group)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleToggleGroup(group);
                          }
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={allGroupSelected}
                            readOnly
                            tabIndex={-1}
                            className="h-4 w-4 rounded border-input pointer-events-none"
                          />
                          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                            {group.label}
                          </p>
                        </div>
                        <Badge variant="outline">
                          {groupSelectedCount}/{group.tools.length}
                        </Badge>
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
                                  {tool.isReadOnly && <Badge variant="outline">{t("toolSelect.readOnly")}</Badge>}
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
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground">{t("toolSelect.instructions")}</p>
    </div>
  );
}
