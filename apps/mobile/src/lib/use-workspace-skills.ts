import { useQuery } from "@tanstack/react-query";
import {
  WORKSPACE_SKILLS_DIR,
  parseSkillMarkdownSummary,
  skillFallbackNameFromPath,
} from "@liaoran/shared/files/workspace-skills";
import type { HttpClient } from "@liaoran/shared/http";
import { useSpaceApi } from "./space-api";
import type { WorkspaceFileEntry } from "./use-workspace-files";

interface ListResponse {
  dir: string;
  entries: WorkspaceFileEntry[];
}

interface FileResponse {
  path: string;
  content: string | null;
  stat: WorkspaceFileEntry;
}

export interface WorkspaceSkill {
  id: string;
  name: string;
  description: string;
  path: string;
  updatedAt?: number;
}

export function useWorkspaceSkills() {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["workspace-skills"],
    queryFn: () => listWorkspaceSkills(api),
  });
}

async function listWorkspaceSkills(api: HttpClient): Promise<WorkspaceSkill[]> {
  const root = await api
    .get<ListResponse>(
      `/workspace/files?dir=${encodeURIComponent(WORKSPACE_SKILLS_DIR)}`,
    )
    .catch(() => ({ dir: WORKSPACE_SKILLS_DIR, entries: [] }));

  const candidates = root.entries
    .map(skillCandidate)
    .filter((item): item is { path: string; fallbackName: string } => !!item);

  const skills = await Promise.all(
    candidates.map(async (candidate): Promise<WorkspaceSkill | null> => {
      const file = await api
        .get<FileResponse>(
          `/workspace/file?path=${encodeURIComponent(candidate.path)}`,
        )
        .catch(() => null);
      if (!file?.content) return null;

      const summary = parseSkillMarkdownSummary(
        file.content,
        candidate.fallbackName,
      );
      return {
        id: candidate.path,
        name: summary.name,
        description: summary.description,
        path: candidate.path,
        updatedAt: file.stat.updatedAt,
      };
    }),
  );

  return skills
    .filter((skill): skill is WorkspaceSkill => !!skill)
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
}

function skillCandidate(
  entry: WorkspaceFileEntry,
): { path: string; fallbackName: string } | null {
  if (entry.type === "directory") {
    return {
      path: `${entry.path.replace(/\/+$/, "")}/SKILL.md`,
      fallbackName: entry.name,
    };
  }

  if (entry.type === "file" && entry.path.toLowerCase().endsWith(".md")) {
    return {
      path: entry.path,
      fallbackName: skillFallbackNameFromPath(entry.path),
    };
  }

  return null;
}
