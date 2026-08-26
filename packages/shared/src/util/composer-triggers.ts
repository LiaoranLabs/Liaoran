
export type ComposerTriggerKind = "mention" | "skill";

export interface ComposerTrigger {
  kind: ComposerTriggerKind;

  start: number;

  query: string;
}

const TRIGGER_KINDS: Record<string, ComposerTriggerKind> = {
  "@": "mention",
  "/": "skill",
};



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


    const before = i === 0 ? undefined : text[i - 1];
    if (before !== undefined && !/\s/.test(before)) return null;
    return { kind, start: i, query: text.slice(i + 1, cursor) };
  }
  return null;
}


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
