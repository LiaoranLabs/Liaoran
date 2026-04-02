import type { Board } from "@liaoran/shared";

export function BoardHeader({ board }: { board: Board }) {
  return (
    <div className="flex items-center gap-3 border-b border-border px-6 py-3">
      <h2 className="text-lg font-semibold">{board.name}</h2>
    </div>
  );
}
