const USER_COMMENT_BLOCK = /<user_comment>\n?([\s\S]*?)\n?<\/user_comment>/;

export const BRIEF_MESSAGE_METADATA = { brief: true } as const;

export function isBriefMessage(metadata: unknown): boolean {
  return (
    !!metadata &&
    typeof metadata === "object" &&
    (metadata as { brief?: unknown }).brief === true
  );
}

export function userBubbleDisplayText(
  text: string,
  brief = false,
): string | null {
  const match = USER_COMMENT_BLOCK.exec(text);
  const inner = match?.[1]?.trim();
  if (inner) return inner;
  return brief ? null : text;
}
