/**
 * Comment-triggered run briefs wrap the user's comment in a
 * <user_comment> block: the model reads the whole envelope (lead-in +
 * respond-via-task_comment instructions), but every terminal surface
 * shows ONLY the comment — the user sees their own words proxied into
 * the transcript, not prompt plumbing.
 */
const USER_COMMENT_BLOCK = /<user_comment>\n?([\s\S]*?)\n?<\/user_comment>/;

export function userBubbleDisplayText(text: string): string {
  const match = USER_COMMENT_BLOCK.exec(text);
  const inner = match?.[1]?.trim();
  return inner ? inner : text;
}
