const CHAT_TITLE_SNIPPET_LENGTH = 60;

export function buildPendingChatCardTitle(agentName: string, firstMessage: string) {
  const normalizedAgentName = agentName.trim();
  const normalizedMessage = firstMessage.trim().replace(/\s+/g, " ");

  if (!normalizedMessage) {
    return `Chat with ${normalizedAgentName}`;
  }

  const snippet = normalizedMessage.length > CHAT_TITLE_SNIPPET_LENGTH
    ? `${normalizedMessage.slice(0, CHAT_TITLE_SNIPPET_LENGTH).trimEnd()}…`
    : normalizedMessage;

  return `Chat with ${normalizedAgentName}: ${snippet}`;
}
