/**
 * Store for the "memory" context block: one curated markdown digest per
 * project at /.liaoran/memory/projects/<name>/CONTEXT.md, living beside
 * the topic memory files on the UserWorkspace DO so it survives per-run
 * agent DOs and is shared across runs and agents.
 *
 * CONTEXT.md carries no frontmatter, so the topic-file machinery
 * (recall / index / retention in memory-reference) never picks it up.
 *
 * Bootstrap-on-read: until the model first writes the block, get()
 * falls back to a digest of the existing topic files, so pre-existing
 * memories stay visible with no data migration.
 */
import {
  buildMemoryContext,
  memoryProjectDir,
  type MemoryWorkspace,
} from "../services/memory-reference";

const MARKDOWN_MIME = "text/markdown; charset=utf-8";
const BOOTSTRAP_LIMIT = 6;
const BOOTSTRAP_BUDGET_CHARS = 3000;

export function memoryContextPath(projectName: string): string {
  return `${memoryProjectDir(projectName)}/CONTEXT.md`;
}

export async function loadProjectMemory(
  workspace: MemoryWorkspace,
  params: { projectId: string; projectName: string },
): Promise<string | null> {
  const curated = await workspace
    .readFile(memoryContextPath(params.projectName))
    .catch(() => null);
  if (curated?.trim()) return curated.trim();

  const digest = await buildMemoryContext(workspace, {
    projectId: params.projectId,
    projectName: params.projectName,
    limit: BOOTSTRAP_LIMIT,
    budgetChars: BOOTSTRAP_BUDGET_CHARS,
  }).catch(() => "");
  return digest || null;
}

export async function writeProjectMemory(
  workspace: MemoryWorkspace,
  params: { projectName: string },
  content: string,
): Promise<void> {
  await workspace.mkdir(memoryProjectDir(params.projectName), {
    recursive: true,
  });
  await workspace.writeFile(
    memoryContextPath(params.projectName),
    content,
    MARKDOWN_MIME,
  );
}
