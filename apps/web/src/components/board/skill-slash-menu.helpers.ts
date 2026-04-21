export interface SkillMenuEntry {
  name: string;
  description?: string;
  whenToUse?: string;
}

export interface SlashState {
  open: boolean;
  filter: string;
}

// Only recognize "/prefix" at the very start of the textarea, with no
// whitespace yet. Matches the server-side parser in ai/skills/slash-command.ts.
const PATTERN = /^\/([a-z0-9-]*)$/i;

export function detectSlashPrefix(value: string): SlashState {
  const match = PATTERN.exec(value);
  if (!match) return { open: false, filter: "" };
  return { open: true, filter: (match[1] ?? "").toLowerCase() };
}

export function filterSkills(
  skills: readonly SkillMenuEntry[],
  filter: string,
): SkillMenuEntry[] {
  if (!filter) return [...skills];
  const f = filter.toLowerCase();
  const starts = skills.filter((s) => s.name.toLowerCase().startsWith(f));
  if (starts.length > 0) return starts;
  return skills.filter((s) => s.name.toLowerCase().includes(f));
}

export function replaceWithSkillName(
  selectedName: string,
): { value: string; cursor: number } {
  // The detector only fires when the input is exactly "/<prefix>", so the
  // replacement is always the full input. Append a trailing space so the
  // user can type args right away.
  const next = `/${selectedName} `;
  return { value: next, cursor: next.length };
}
