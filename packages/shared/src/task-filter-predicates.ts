export const FILTER_NONE_ID = "none";

export interface ProjectScopedSection {
  id: string;
  projectId: string;
}

export function getSectionFilterProjectId(projectIds: string[]): string | null {
  const concreteProjectIds = projectIds.filter((id) => id !== FILTER_NONE_ID);
  return concreteProjectIds.length === 1 ? concreteProjectIds[0] : null;
}

export function shouldShowSectionFilter(projectIds: string[]): boolean {
  return getSectionFilterProjectId(projectIds) !== null;
}

export function matchesSectionFilter(
  task: { sectionId?: string | null },
  sectionIds: string[],
  projectIds: string[],
): boolean {
  if (sectionIds.length === 0 || !shouldShowSectionFilter(projectIds)) {
    return true;
  }
  if (!task.sectionId) return sectionIds.includes(FILTER_NONE_ID);
  return sectionIds.includes(task.sectionId);
}

export function filterSectionsForProjectFilter<T extends ProjectScopedSection>(
  sections: T[],
  projectIds: string[],
): T[] {
  const projectId = getSectionFilterProjectId(projectIds);
  if (!projectId) return [];
  return sections.filter((section) => section.projectId === projectId);
}

export function reconcileSectionIdsForProjectFilter<
  T extends ProjectScopedSection,
>(sectionIds: string[], sections: T[], projectIds: string[]): string[] {
  if (!shouldShowSectionFilter(projectIds)) return [];
  const visibleSectionIds = new Set(
    filterSectionsForProjectFilter(sections, projectIds).map(
      (section) => section.id,
    ),
  );
  return sectionIds.filter(
    (id) => id === FILTER_NONE_ID || visibleSectionIds.has(id),
  );
}
