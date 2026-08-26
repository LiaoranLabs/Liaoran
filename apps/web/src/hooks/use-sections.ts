import {
  archiveLocalSection,
  createLocalSection,
  unarchiveLocalSection,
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

export const useArchiveSection = () =>
  useLocalMutation<ArchiveSectionVars>({
    run: async (vars) => {
      await archiveLocalSection(localFirstClient, vars.sectionId);
    },
    errorToast: "Couldn't archive section.",
  });

interface UnarchiveSectionVars {
  sectionId: string;
  projectId: string;
}





export const useUnarchiveSection = () =>
  useLocalMutation<UnarchiveSectionVars>({
    run: async ({ sectionId }) => {
      await unarchiveLocalSection(localFirstClient, sectionId);
    },
    errorToast: "Couldn't un-archive section.",
  });
