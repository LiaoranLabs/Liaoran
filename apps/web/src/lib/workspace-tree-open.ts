export interface WorkspaceTreeOpenApi {
  isOpen(id: string): boolean;
  open(id: string): void;
}

export function openWorkspaceTreeDirectories(
  tree: WorkspaceTreeOpenApi,
  desiredOpenState: Readonly<Record<string, boolean>>,
): void {
  for (const [id, shouldOpen] of Object.entries(desiredOpenState)) {
    if (shouldOpen && !tree.isOpen(id)) tree.open(id);
  }
}
