import type { Card } from "@liaoran/shared";

export function isCardDragDisabled(card: Pick<Card, "kind" | "status">) {
  return card.kind === "chat" || card.status === "in_progress";
}
