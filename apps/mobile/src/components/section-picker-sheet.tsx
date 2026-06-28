import type { Section } from "@liaoran/shared";
import { Check, Layers, Plus, Search, X } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { useCreateSection, useSections } from "../hooks/use-sections";
import { formatCopy } from "../lib/i18n-format";
import { useI18n } from "../lib/i18n";

interface SectionPickerSheetProps {
  open: boolean;
  projectId: string | null;
  selectedSectionId: string | null;
  onSelect: (sectionId: string | null) => void;
  onClose: () => void;
}

const EMPTY_SECTIONS: Section[] = [];

function SectionPickerSeparator() {
  return <View className="h-px bg-border mx-4" />;
}

function sectionTitleKey(title: string): string {
  return title.trim().toLowerCase();
}

function sectionMatchesQuery(section: Section, query: string): boolean {
  const normalized = sectionTitleKey(query);
  if (!normalized) return true;
  return section.title.toLowerCase().includes(normalized);
}

export function SectionPickerSheet({
  open,
  projectId,
  selectedSectionId,
  onSelect,
  onClose,
}: SectionPickerSheetProps) {
  const { t } = useI18n();
  const createSection = useCreateSection();
  const [query, setQuery] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  // useSections handles both filters (projectId match + archivedAt
  // is null) through local-db selectors, so no post-filter is needed.
  const { data: sectionsData } = useSections(projectId);
  const sections = sectionsData ?? EMPTY_SECTIONS;
  const filteredSections = useMemo(
    () => sections.filter((section) => sectionMatchesQuery(section, query)),
    [query, sections],
  );
  const normalizedQuery = query.trim();
  const exactQueryMatch = useMemo(
    () =>
      normalizedQuery
        ? sections.find(
            (section) =>
              sectionTitleKey(section.title) === sectionTitleKey(normalizedQuery),
          )
        : undefined,
    [normalizedQuery, sections],
  );
  const canCreateSection =
    !!projectId && normalizedQuery.length > 0 && !exactQueryMatch;
  const sectionOptions = useMemo(
    () =>
      projectId ? ([null, ...filteredSections] as (Section | null)[]) : [],
    [filteredSections, projectId],
  );

  const resetTransientState = useCallback(() => {
    setQuery("");
    setCreateError(null);
  }, []);

  const handleClose = useCallback(() => {
    resetTransientState();
    onClose();
  }, [onClose, resetTransientState]);

  const handleSelectSection = useCallback(
    (sectionId: string | null) => {
      onSelect(sectionId);
      handleClose();
    },
    [handleClose, onSelect],
  );

  const handleCreateSection = useCallback(async () => {
    const title = normalizedQuery;
    if (!title || !projectId || createSection.isPending) return;
    if (exactQueryMatch) {
      handleSelectSection(exactQueryMatch.id);
      return;
    }
    const orderNum =
      sections.reduce((max, section) => Math.max(max, section.orderNum ?? 0), 0) +
      65536;
    setCreateError(null);
    try {
      const created = await createSection.mutateAsync({
        projectId,
        title,
        orderNum,
      });
      onSelect(created.id);
      handleClose();
    } catch {
      setCreateError(t("task.detail.createSectionFailed"));
    }
  }, [
    createSection,
    exactQueryMatch,
    handleClose,
    handleSelectSection,
    normalizedQuery,
    onSelect,
    projectId,
    sections,
    t,
  ]);

  const renderSectionItem = useCallback(
    ({ item }: { item: Section | null }) => {
      const isSelected =
        item == null ? selectedSectionId == null : item.id === selectedSectionId;
      return (
        <Pressable
          onPress={() => handleSelectSection(item?.id ?? null)}
          className="flex-row items-center px-4 py-3 active:bg-muted/20"
        >
          <UiIcon as={Layers} className="text-muted-foreground" size={18} />
          <Text className="text-foreground text-base ml-3 flex-1">
            {item?.title ?? t("mobile.meta.noSection")}
          </Text>
          {isSelected && (
            <UiIcon as={Check} className="text-primary" size={18} />
          )}
        </Pressable>
      );
    },
    [handleSelectSection, selectedSectionId, t],
  );

  return (
    <BottomSheet open={open} onClose={handleClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={handleClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.sheet.section")}
        </Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={sectionOptions}
        keyExtractor={(s) => s?.id ?? "__none__"}
        renderItem={renderSectionItem}
        ListHeaderComponent={
          projectId ? (
            <View className="border-b border-border">
              <View className="px-4 py-3">
                <View className="flex-row items-center rounded-md bg-muted/20 px-3">
                  <UiIcon
                    as={Search}
                    className="text-muted-foreground"
                    size={16}
                  />
                  <TextInput
                    value={query}
                    onChangeText={(next) => {
                      setQuery(next);
                      if (createError) setCreateError(null);
                    }}
                    onSubmitEditing={() => void handleCreateSection()}
                    placeholder={t("task.detail.sectionPickerPlaceholder")}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!createSection.isPending}
                    returnKeyType="done"
                    className="ml-2 flex-1 text-foreground"
                    style={{
                      fontSize: 16,
                      lineHeight: 20,
                      paddingVertical: 10,
                      textAlignVertical: "center",
                      includeFontPadding: false,
                    }}
                  />
                </View>
              </View>
              {canCreateSection && (
                <Pressable
                  onPress={() => void handleCreateSection()}
                  disabled={createSection.isPending}
                  className="flex-row items-center px-4 py-3 active:bg-muted/20"
                >
                  <View className="w-5 h-5 rounded items-center justify-center bg-primary/15">
                    <UiIcon as={Plus} className="text-primary" size={14} />
                  </View>
                  <Text className="text-foreground text-base ml-3 flex-1">
                    {formatCopy(t("task.detail.createSectionFromQuery"), {
                      name: normalizedQuery,
                    })}
                  </Text>
                </Pressable>
              )}
              {createError && (
                <Text className="px-4 pb-3 text-sm text-destructive">
                  {createError}
                </Text>
              )}
            </View>
          ) : null
        }
        ListEmptyComponent={
          <View className="px-4 py-6">
            <Text className="text-muted-foreground text-sm text-center">
              {projectId
                ? t("mobile.sheet.noSections")
                : t("mobile.sheet.pickProjectFirst")}
            </Text>
          </View>
        }
        ItemSeparatorComponent={SectionPickerSeparator}
      />
    </BottomSheet>
  );
}
