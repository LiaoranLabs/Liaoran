import type { ToolCategory, ToolInfo } from "@/hooks/use-agents";

export type ToolOption = ToolInfo;

export interface ToolGroup {
  key: ToolCategory;
  label: string;
  tools: ToolOption[];
}

const CATEGORY_LABELS: Record<ToolCategory, string> = {
  gtd: "GTD Tools",
  files: "File Operations",
  skills: "Skills",
  memory: "Memory",
  search: "Search",
  codemode: "Code Execution",
  execute: "Sandbox",
  mcp: "MCP",
};

// GTD first — the team-of-one essentials. Files after for
// code-touching agents. Skills, memory, and search are retrieval surfaces.
const CATEGORY_ORDER: ToolCategory[] = [
  "gtd",
  "files",
  "skills",
  "memory",
  "search",
  "codemode",
  "execute",
  "mcp",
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
      // Bucket missing entries under gtd so they still surface in the
      // grouped picker — the category is just a display hint, not an
      // assertion about the tool.
      category: "gtd",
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
