import type { Board } from "@liaoran/shared";
import { POSITION_GAP } from "@liaoran/shared";

export function getSidebarProjectSettingsHref(projectId: string) {
  return `/projects/${projectId}/settings`;
}

export function buildSidebarCreateBoardInput(projectId: string, boards: Board[]) {
  const lastPosition = boards.reduce(
    (maxPosition, board) => Math.max(maxPosition, board.position),
    0,
  );

  return {
    projectId,
    position: lastPosition > 0 ? lastPosition + POSITION_GAP : POSITION_GAP,
  };
}
