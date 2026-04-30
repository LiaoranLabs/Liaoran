import type { ToolCategory, ToolInfo } from "@/hooks/use-agents";

export type ToolOption = ToolInfo;

export interface ToolGroup {
  key: ToolCategory;
  label: string;
  tools: ToolOption[];
}

const CATEGORY_LABELS: Record<ToolCategory, string> = {
  gtd: "GTD Tools",
  memory: "Agent Memory",
  files: "File Operations",
  search: "Search & Browse",
  shell: "Shell & Git",
  code: "Code Intelligence",
  web: "Web",
  agent: "Agent & Skills",
  browser: "Browser Automation",
};

// GTD + memory first — they're the team-of-one essentials. Then file/search/shell
// for code-touching agents. Web/agent/browser at the end as supporting capabilities.
const CATEGORY_ORDER: ToolCategory[] = [
  "gtd",
  "memory",
  "files",
  "search",
  "shell",
  "code",
  "web",
  "agent",
  "browser",
];

export function matchesToolQuery(tool: ToolOption, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;
  return [tool.name, tool.description, tool.category].some((value) =>
    value.toLowerCase().includes(normalizedQuery),
  );
}

export function getToolGroups(tools: ToolOption[], query: string): ToolGroup[] {
  const filteredTools = tools.filter((tool) => matchesToolQuery(tool, query));
  const byCategory = new Map<ToolCategory, ToolOption[]>();
  for (const tool of filteredTools) {
    const cat = tool.category;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(tool);
  }
  return CATEGORY_ORDER.filter((cat) => byCategory.has(cat)).map((cat) => ({
    key: cat,
    label: CATEGORY_LABELS[cat],
    tools: byCategory.get(cat)!,
  }));
}

export function getVisibleToolNames(groups: ToolGroup[]) {
  return groups.flatMap((group) => group.tools.map((tool) => tool.name));
}

export function getGroupToolNames(group: ToolGroup) {
  return group.tools.map((tool) => tool.name);
}

export function mergeSelectedToolsWithCatalog(
  selectedTools: string[],
  availableTools: ToolOption[],
) {
  if (selectedTools.length === 0) return availableTools;
  const catalogNames = new Set(availableTools.map((tool) => tool.name));
  const missingSelectedTools = selectedTools
    .filter((toolName) => !catalogNames.has(toolName))
    .map<ToolOption>((toolName) => ({
      name: toolName,
      description: "Selected tool not present in the current catalog.",
      isReadOnly: false,
      category: "agent",
    }));
  return [...availableTools, ...missingSelectedTools];
}

export function getTriggerBadgeNames(
  selectedTools: string[],
  availableTools: ToolOption[],
  maxVisible: number,
) {
  const selectedSet = new Set(selectedTools);
  const catalogMatches = availableTools
    .filter((tool) => selectedSet.has(tool.name))
    .map((tool) => tool.name);
  const missingMatches = selectedTools.filter(
    (toolName) => !catalogMatches.includes(toolName),
  );
  return [...catalogMatches, ...missingMatches].slice(0, maxVisible);
}

export function toggleToolSelection(selectedTools: string[], toolName: string) {
  return selectedTools.includes(toolName)
    ? selectedTools.filter((name) => name !== toolName)
    : [...selectedTools, toolName];
}

export function toggleGroupSelection(
  selectedTools: string[],
  groupToolNames: string[],
) {
  const allSelected = groupToolNames.every((name) => selectedTools.includes(name));
  if (allSelected) {
    const removeSet = new Set(groupToolNames);
    return selectedTools.filter((name) => !removeSet.has(name));
  }
  return Array.from(new Set([...selectedTools, ...groupToolNames]));
}
