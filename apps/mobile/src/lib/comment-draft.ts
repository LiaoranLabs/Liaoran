export function createCommentDraft() {
  let draft = "";
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => draft,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(value: string) {
      if (draft === value) return;
      draft = value;
      for (const listener of listeners) listener();
    },
  };
}

export type CommentDraft = ReturnType<typeof createCommentDraft>;
