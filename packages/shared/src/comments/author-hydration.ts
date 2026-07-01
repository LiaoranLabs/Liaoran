import type { CommentAuthor } from "../schemas/index.ts";

export interface CommentAuthorHydrationSource {
  id: string;
  name?: string | null;
  avatarUrl?: string | null;
  isBot?: boolean | null;
  botConfig?: unknown | null;
}

export function hydrateCommentAuthors<
  T extends { userId: string; author?: CommentAuthor | null },
>(
  comments: readonly T[],
  sources: readonly CommentAuthorHydrationSource[],
): Array<T & { author: CommentAuthor | null }> {
  const byId = new Map<string, CommentAuthor>();
  for (const source of sources) {
    const name = source.name?.trim();
    if (!source.id || !name) continue;
    byId.set(source.id, {
      id: source.id,
      name,
      avatarUrl: source.avatarUrl ?? null,
      isBot: source.isBot ?? (source.botConfig != null),
    });
  }

  return comments.map((comment) => ({
    ...comment,
    author: byId.get(comment.userId) ?? comment.author ?? null,
  }));
}
