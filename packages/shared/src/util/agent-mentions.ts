export interface MentionableAgent {
  id: string;
  name: string;
}

function mentionIndex(haystack: string, token: string): number {
  const needle = `@${token.toLowerCase()}`;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return -1;
    const after = haystack[at + needle.length];

    if (after === undefined || !/[a-z0-9_]/.test(after)) return at;
    from = at + 1;
  }
  return -1;
}

export function findMentionedAgent<T extends MentionableAgent>(
  text: string,
  agents: readonly T[],
): T | null {
  let best: { agent: T; at: number; length: number } | null = null;
  const haystack = text.toLowerCase();
  for (const agent of agents) {
    for (const token of [agent.name, agent.id]) {
      if (!token) continue;
      const at = mentionIndex(haystack, token);
      if (at === -1) continue;
      if (
        !best ||
        at < best.at ||
        (at === best.at && token.length > best.length)
      ) {
        best = { agent, at, length: token.length };
      }
    }
  }
  return best?.agent ?? null;
}

export function withReplyMention(text: string, agentName: string): string {
  const mention = `@${agentName} `;
  return text.startsWith(mention) ? text : `${mention}${text}`;
}
