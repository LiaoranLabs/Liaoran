/**
 * Comment-composer suggestion triggers: `@` opens agent-mention
 * candidates, `/` opens skill candidates. Pure text/cursor logic
 * shared by the web textarea and the mobile TextInput — the UI layers
 * only render the candidate list and call applyComposerTrigger on
 * selection.
 */
export type ComposerTriggerKind = "mention" | "skill";

export interface ComposerTrigger {
  kind: ComposerTriggerKind;
  /** Index of the trigger character (`@` or `/`) in the text. */
  start: number;
  /** What was typed after the trigger, up to the cursor. */
  query: string;
}

const TRIGGER_KINDS: Record<string, ComposerTriggerKind> = {
  "@": "mention",
  "/": "skill",
};

// A whitespace in the query means the user moved on — stop suggesting.
// The cap keeps the backward scan bounded on long texts.
const MAX_QUERY_LENGTH = 30;

export function detectComposerTrigger(
  text: string,
  cursor: number,
): ComposerTrigger | null {
  for (let i = cursor - 1; i >= 0 && cursor - i <= MAX_QUERY_LENGTH + 1; i--) {
    const char = text[i];
    if (char === undefined || /\s/.test(char)) return null;
    const kind = TRIGGER_KINDS[char];
    if (!kind) continue;
    // Only a trigger at the start of a word counts: `user@host` and the
    // slashes inside `https://` stay plain text.
    const before = i === 0 ? undefined : text[i - 1];
    if (before !== undefined && !/\s/.test(before)) return null;
    return { kind, start: i, query: text.slice(i + 1, cursor) };
  }
  return null;
}

/** Replace the trigger+query with the picked candidate's name (the
 * trigger character is re-read from the text, so callers never encode
 * the kind→char mapping) plus a trailing space, and report where the
 * cursor lands. */
export function applyComposerTrigger(
  text: string,
  cursor: number,
  trigger: ComposerTrigger,
  name: string,
): { text: string; cursor: number } {
  const inserted = `${text[trigger.start]}${name} `;
  return {
    text: text.slice(0, trigger.start) + inserted + text.slice(cursor),
    cursor: trigger.start + inserted.length,
  };
}

/** Case-insensitive prefix-then-substring filter, best matches first. */
export function filterComposerCandidates<T>(
  candidates: readonly T[],
  query: string,
  nameOf: (candidate: T) => string,
  limit = 6,
): T[] {
  const needle = query.toLowerCase();
  const starts: T[] = [];
  const contains: T[] = [];
  for (const candidate of candidates) {
    const name = nameOf(candidate).toLowerCase();
    if (!needle) {
      starts.push(candidate);
    } else if (name.startsWith(needle)) {
      starts.push(candidate);
    } else if (name.includes(needle)) {
      contains.push(candidate);
    }
  }
  return [...starts, ...contains].slice(0, limit);
}
