import { sortProjectsByOrder, type Project } from "@liaoran/shared";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import {
  Check,
  ChevronLeft,
  Folder,
  FolderX,
  Layers,
  Plus,
  Search,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { useCreateProject, useProjects } from "../hooks/use-projects";
import { formatCopy } from "../lib/i18n-format";
import { useI18n } from "../lib/i18n";
import { searchInputStyles } from "../styles/search-input";

interface ProjectPickerSheetProps {
  open: boolean;
  selectedProjectId: string | null;
  selectedSectionId?: string | null;
  /** Picking a project with sections drills into a section step, so one
   * sheet commits both. sectionId is null for "no section" / no project. */
  onSelect: (projectId: string | null, sectionId: string | null) => void;
  onClose: () => void;
}

interface ProjectPickerRowProps {
  project: Project | null;
  selected: boolean;
  noProjectLabel: string;
  onPressProject: (projectId: string | null) => void;
}

function ProjectPickerRow({
  project,
  selected,
  noProjectLabel,
  onPressProject,
}: ProjectPickerRowProps) {
  return (
    <Pressable
      onPress={() => onPressProject(project?.id ?? null)}
      className="flex-row items-center px-4 py-3 active:bg-muted/20"
    >
      {project == null ? (
        <UiIcon as={FolderX} className="text-muted-foreground" size={18} />
      ) : (
        <UiIcon as={Folder} className="text-muted-foreground" size={18} />
      )}
      <Text className="text-foreground text-base ml-3 flex-1">
        {project?.name ?? noProjectLabel}
      </Text>
      {selected && <UiIcon as={Check} className="text-primary" size={18} />}
    </Pressable>
  );
}

function ProjectPickerSeparator() {
  return <View className="h-px bg-border mx-4" />;
}

function projectNameKey(name: string): string {
  return name.trim().toLowerCase();
}

function projectMatchesQuery(project: Project, query: string): boolean {
  const normalized = projectNameKey(query);
  if (!normalized) return true;
  return project.name.toLowerCase().includes(normalized);
}

export function ProjectPickerSheet({
  open,
  selectedProjectId,
  selectedSectionId = null,
  onSelect,
  onClose,
}: ProjectPickerSheetProps) {
  const { t } = useI18n();
  // Step 2: the project picked in step 1, while its sections are offered.
  const [stagedProject, setStagedProject] = useState<Project | null>(null);
  const { data: stagedSections } = useSections(stagedProject?.id ?? null);
  const createProject = useCreateProject();
  const [query, setQuery] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  // Picker excludes archived projects — assigning a task to one is
  // unusual enough that the default exclude is fine.
  const { data: projects } = useProjects();
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects ?? []),
    [projects],
  );
  const filteredProjects = useMemo(
    () =>
      sortedProjects.filter((project) => projectMatchesQuery(project, query)),
    [query, sortedProjects],
  );
  const normalizedQuery = query.trim();
  const exactQueryMatch = useMemo(
    () =>
      normalizedQuery
        ? sortedProjects.find(
            (project) =>
              projectNameKey(project.name) === projectNameKey(normalizedQuery),
          )
        : undefined,
    [normalizedQuery, sortedProjects],
  );
  const canCreateProject = normalizedQuery.length > 0 && !exactQueryMatch;
  const projectOptions = useMemo(
    () =>
      [null, ...filteredProjects] as (Project | null)[],
    [filteredProjects],
  );
  const noProjectLabel = t("mobile.project.noProject");

  const resetTransientState = useCallback(() => {
    setQuery("");
    setCreateError(null);
    setStagedProject(null);
  }, []);

  const handleClose = useCallback(() => {
    resetTransientState();
    onClose();
  }, [onClose, resetTransientState]);

  const commit = useCallback(
    (projectId: string | null, sectionId: string | null) => {
      onSelect(projectId, sectionId);
      handleClose();
    },
    [handleClose, onSelect],
  );
  const handleSelectProject = useCallback(
    (projectId: string | null) => {
      if (projectId == null) {
        commit(null, null);
        return;
      }
      const project = sortedProjects.find((p) => p.id === projectId) ?? null;
      if (!project) {
        commit(projectId, null);
        return;
      }
      setStagedProject(project);
    },
    [commit, sortedProjects],
  );
  // Sectionless projects skip the section step the moment the local
  // replica answers (synchronously in practice).
  useEffect(() => {
    if (!stagedProject || stagedSections === undefined) return;
    if (stagedSections.length === 0) {
      commit(stagedProject.id, null);
    }
  }, [stagedProject, stagedSections, commit]);
  const handleCreateProject = useCallback(async () => {
    const name = normalizedQuery;
    if (!name || createProject.isPending) return;
    if (exactQueryMatch) {
      handleSelectProject(exactQueryMatch.id);
      return;
    }
    setCreateError(null);
    try {
      const created = await createProject.mutateAsync({ name });
      onSelect(created.id, null);
      handleClose();
    } catch {
      setCreateError(t("task.detail.createProjectFailed"));
    }
  }, [
    createProject,
    exactQueryMatch,
    handleClose,
    handleSelectProject,
    normalizedQuery,
    onSelect,
    t,
  ]);
  const renderProjectItem = useCallback(
    ({ item }: { item: Project | null }) => {
      const selected =
        item == null ? selectedProjectId == null : item.id === selectedProjectId;
      return (
        <ProjectPickerRow
          project={item}
          selected={selected}
          noProjectLabel={noProjectLabel}
          onPressProject={handleSelectProject}
        />
      );
    },
    [handleSelectProject, noProjectLabel, selectedProjectId],
  );

  if (stagedProject && (stagedSections?.length ?? 0) > 0) {
    const sections = stagedSections ?? [];
    return (
      <BottomSheet open={open} onClose={handleClose} maxHeightRatio={0.7}>
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={() => setStagedProject(null)} hitSlop={8}>
            <UiIcon
              as={ChevronLeft}
              className="text-muted-foreground"
              size={22}
            />
          </Pressable>
          <Text
            className="text-foreground text-base font-semibold"
            numberOfLines={1}
          >
            {stagedProject.name}
          </Text>
          <View className="w-6" />
        </View>
        <FlatList
          style={{ flexShrink: 1 }}
          data={[null, ...sections]}
          keyExtractor={(item) => item?.id ?? "__no_section__"}
          ItemSeparatorComponent={ProjectPickerSeparator}
          renderItem={({ item }) => {
            const selected =
              stagedProject.id === selectedProjectId &&
              (item == null
                ? selectedSectionId == null
                : item.id === selectedSectionId);
            return (
              <Pressable
                onPress={() => commit(stagedProject.id, item?.id ?? null)}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                <UiIcon
                  as={Layers}
                  className="text-muted-foreground"
                  size={18}
                />
                <Text className="text-foreground text-base ml-3 flex-1">
                  {item?.title ?? t("mobile.meta.noSection")}
                </Text>
                {selected && (
                  <UiIcon as={Check} className="text-primary" size={18} />
                )}
              </Pressable>
            );
          }}
        />
      </BottomSheet>
    );
  }

  return (
    <BottomSheet open={open} onClose={handleClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={handleClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.sheet.project")}
        </Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={projectOptions}
        keyExtractor={(p) => p?.id ?? "__no_project__"}
        renderItem={renderProjectItem}
        ListHeaderComponent={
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
                  onSubmitEditing={() => void handleCreateProject()}
                  placeholder={t("task.detail.projectPickerPlaceholder")}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!createProject.isPending}
                  returnKeyType="done"
                  multiline={false}
                  numberOfLines={1}
                  scrollEnabled={false}
                  className="ml-2 min-w-0 flex-1 text-foreground"
                  style={searchInputStyles.standard}
                />
              </View>
            </View>
            {canCreateProject && (
              <Pressable
                onPress={() => void handleCreateProject()}
                disabled={createProject.isPending}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                <View className="w-5 h-5 rounded items-center justify-center bg-primary/15">
                  <UiIcon as={Plus} className="text-primary" size={14} />
                </View>
                <Text className="text-foreground text-base ml-3 flex-1">
                  {formatCopy(t("task.detail.createProjectFromQuery"), {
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
        }
        ItemSeparatorComponent={ProjectPickerSeparator}
      />
    </BottomSheet>
  );
}
