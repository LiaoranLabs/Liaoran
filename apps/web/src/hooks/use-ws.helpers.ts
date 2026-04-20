export const EVENT_QUERY_MAP: Record<string, string[]> = {
  "card.": ["cards"],
  "list.": ["lists"],
  "board.": ["boards"],
  "project.": ["projects", "project-agents"],
  "comment.": ["comments"],
  "agent.": ["agent-tasks", "cards", "lists", "boards", "projects"],
};

export function getInvalidationKeysForWsType(type: string): string[] {
  for (const [prefix, keys] of Object.entries(EVENT_QUERY_MAP)) {
    if (type.startsWith(prefix)) {
      return keys;
    }
  }
  return [];
}
