import { Box, Check, Eye, FileText, PlugZap, Search, Sparkles, Square, TerminalSquare, X, Zap } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, Text, View, type ListRenderItem } from "react-native";
import {
  useAvailableTools,
  type ToolCategory,
  type ToolInfo,
} from "./../lib/use-agents";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

interface ToolsPickerSheetProps {
  open: boolean;
  selectedTools: string[];
  onCommit: (next: string[]) => void;
  onClose: () => void;
  readOnly?: boolean;
}

const CATEGORY_LABEL: Record<ToolCategory, string> = {
  files: "Files",
  gtd: "GTD",
  skills: "Skills",
  memory: "Memory",
  search: "Search",
  codemode: "Code Execution",
  execute: "Sandbox",
  mcp: "MCP",
};

const CATEGORY_ICON: Record<ToolCategory, typeof FileText> = {
  files: FileText,
  gtd: Zap,
  skills: Sparkles,
  memory: Square,
  search: Search,
  codemode: TerminalSquare,
  execute: Box,
  mcp: PlugZap,
};

interface GroupedTool {
  type: "header" | "tool";
  category?: ToolCategory;
  tool?: ToolInfo;
  id: string;
}

export function ToolsPickerSheet({
  open,
  selectedTools,
  onCommit,
  onClose,
  readOnly = false,
}: ToolsPickerSheetProps) {
  const { data: tools = [] } = useAvailableTools();

  return (
    <ToolsPickerSheetContent
      key={`${open ? "open" : "closed"}:${selectedTools.join("\0")}`}
      open={open}
      selectedTools={selectedTools}
      onCommit={onCommit}
      onClose={onClose}
      tools={tools}
      readOnly={readOnly}
    />
  );
}

function ToolsPickerSheetContent({
  open,
  selectedTools,
  onCommit,
  onClose,
  tools,
  readOnly = false,
}: ToolsPickerSheetProps & { tools: ToolInfo[] }) {
  const [draft, setDraft] = useState<Set<string>>(
    () => new Set(selectedTools),
  );

  const items = useMemo<GroupedTool[]>(() => {
    const byCategory = new Map<ToolCategory, ToolInfo[]>();
    for (const t of tools) {
      const arr = byCategory.get(t.category) ?? [];
      arr.push(t);
      byCategory.set(t.category, arr);
    }
    const out: GroupedTool[] = [];
    for (const [category, arr] of byCategory.entries()) {
      out.push({ type: "header", category, id: `__h_${category}` });
      for (const t of arr) {
        out.push({ type: "tool", tool: t, id: t.name });
      }
    }
    return out;
  }, [tools]);

  const toggle = useCallback((name: string) => {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const renderItem = useCallback<ListRenderItem<GroupedTool>>(
    ({ item }) => (
      <GroupedToolRow
        item={item}
        isSelected={item.tool ? draft.has(item.tool.name) : false}
        onToggle={toggle}
        readOnly={readOnly}
      />
    ),
    [draft, readOnly, toggle],
  );

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.85}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Tools</Text>
        <Pressable
          onPress={() => {
            if (!readOnly) onCommit(Array.from(draft));
            onClose();
          }}
          hitSlop={8}
        >
          <Text className="text-primary text-base font-medium">Done</Text>
        </Pressable>
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListEmptyComponent={
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              No tools available.
            </Text>
          </View>
        }
      />
    </BottomSheet>
  );
}

const GroupedToolRow = memo(function GroupedToolRow({
  item,
  isSelected,
  onToggle,
  readOnly,
}: {
  item: GroupedTool;
  isSelected: boolean;
  onToggle: (name: string) => void;
  readOnly: boolean;
}) {
  const handlePress = useCallback(() => {
    if (readOnly) return;
    if (item.tool) onToggle(item.tool.name);
  }, [item.tool, onToggle, readOnly]);

  if (item.type === "header" && item.category) {
    const Icon = CATEGORY_ICON[item.category];
    return (
      <View className="flex-row items-center px-4 py-2 bg-muted/10">
        <UiIcon as={Icon} className="text-muted-foreground" size={14}  />
        <Text className="text-muted-foreground text-xs uppercase tracking-wide ml-2">
          {CATEGORY_LABEL[item.category]}
        </Text>
      </View>
    );
  }

  if (item.type !== "tool" || !item.tool) return null;

  return (
    <Pressable
      onPress={handlePress}
      className="flex-row items-center px-4 py-3 active:bg-muted/20"
      disabled={readOnly}
      style={{ opacity: readOnly ? 0.85 : 1 }}
    >
      {isSelected ? (
        <View className="size-5 rounded items-center justify-center bg-primary">
          <UiIcon as={Check} className="text-primary-foreground" size={14} strokeWidth={3}  />
        </View>
      ) : (
        <UiIcon as={Square} className="text-muted-foreground" size={20}  />
      )}
      <View className="flex-1 ml-3 min-w-0">
        <View className="flex-row items-center gap-2">
          <Text
            className="text-foreground text-sm font-medium"
            numberOfLines={1}
          >
            {item.tool.name}
          </Text>
          {item.tool.isReadOnly && (
            <View className="flex-row items-center gap-0.5 rounded bg-muted/30 px-1.5 py-0.5">
              <UiIcon as={Eye} className="text-muted-foreground" size={10}  />
              <Text className="text-[10px] text-muted-foreground">
                read-only
              </Text>
            </View>
          )}
        </View>
        <Text
          className="text-muted-foreground text-xs"
          numberOfLines={2}
        >
          {item.tool.description}
        </Text>
      </View>
    </Pressable>
  );
});
