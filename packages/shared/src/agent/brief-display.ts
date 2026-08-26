
const USER_COMMENT_BLOCK = /<user_comment>\n?([\s\S]*?)\n?<\/user_comment>/;

export function userBubbleDisplayText(text: string): string {
  const match = USER_COMMENT_BLOCK.exec(text);
  const inner = match?.[1]?.trim();
  return inner ? inner : text;
}
