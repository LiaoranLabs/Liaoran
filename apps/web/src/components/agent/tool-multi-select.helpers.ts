import type { ToolInfo } from "@/hooks/use-agents";

export type ToolOption = ToolInfo;

export interface ToolGroup {
  key: "editable" | "read-only";
  label: string;
  tools: ToolOption[];
}

export function matchesToolQuery(tool: ToolOption, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;

  return [tool.name, tool.description].some((value) =>
    value.toLowerCase().includes(normalizedQuery)
  );
}

export function getToolGroups(tools: ToolOption[], query: string): ToolGroup[] {
  const filteredTools = tools.filter((tool) => matchesToolQuery(tool, query));

  const editable = filteredTools.filter((tool) => !tool.isReadOnly);
  const readOnly = filteredTools.filter((tool) => tool.isReadOnly);

  return [
    { key: "editable", label: "Can modify state", tools: editable },
    { key: "read-only", label: "Read-only", tools: readOnly },
  ].filter((group) => group.tools.length > 0);
}

export function getVisibleToolNames(groups: ToolGroup[]) {
  return groups.flatMap((group) => group.tools.map((tool) => tool.name));
}

export function getTriggerBadgeNames(
  selectedTools: string[],
  availableTools: ToolOption[],
  maxVisible: number
) {
  const selectedSet = new Set(selectedTools);

  return availableTools
    .filter((tool) => selectedSet.has(tool.name))
    .map((tool) => tool.name)
    .slice(0, maxVisible);
}

export function toggleToolSelection(selectedTools: string[], toolName: string) {
  return selectedTools.includes(toolName)
    ? selectedTools.filter((name) => name !== toolName)
    : [...selectedTools, toolName];
}
