import {
  createLocalSection,
  deleteLocalSection,
  updateLocalSection,
  type Section,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";

export {
  useSections,
  type UseSectionsOptions,
} from "@liaoran/shared/hooks/use-sections";

interface CreateSectionData {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

// Real `isPending` state — the local SQL op is queued before the dialog
// reports success. Submit buttons gate on it.
export const useCreateSection = () =>
  useLocalMutation<CreateSectionData, Section>({
    run: async (data) => {
      return createLocalSection(localFirstClient, data);
    },
    errorToast: "Couldn't create section.",
  });

interface UpdateSectionVars {
  sectionId: string;
  projectId: string;
  title?: string;
  description?: string | null;
  orderNum?: number | null;
  isCollapsed?: boolean | null;
}

export const useUpdateSection = () =>
  useLocalMutation<UpdateSectionVars, Section>({
    run: async ({ sectionId, projectId: _projectId, ...patch }) => {
      return updateLocalSection(localFirstClient, sectionId, patch);
    },
    errorToast: "Couldn't update section.",
  });

interface ArchiveSectionVars {
  sectionId: string;
  projectId: string;
}

// Local-first archive is currently a delete op for the section row.
export const useArchiveSection = () =>
  useLocalMutation<ArchiveSectionVars>({
    run: async (vars) => {
      await deleteLocalSection(localFirstClient, vars.sectionId);
    },
    errorToast: "Couldn't archive section.",
  });

interface UnarchiveSectionVars {
  sectionId: string;
  projectId: string;
}

// Un-archive only flips archivedAt back to null on the section row.
// Tasks inside stay archived — the server can't reliably restore
// their pre-archive status. The user un-archives individual tasks
// from the archived task view if needed.
export const useUnarchiveSection = () =>
  useLocalMutation<UnarchiveSectionVars, Section>({
    run: async ({ sectionId }) => {
      return updateLocalSection(localFirstClient, sectionId, {
        archivedAt: null,
        updatedAt: new Date(),
      });
    },
    errorToast: "Couldn't un-archive section.",
  });
