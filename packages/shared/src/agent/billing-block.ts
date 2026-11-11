export const AI_CREDITS_EXHAUSTED_MESSAGE =
  "This period's AI budget is exhausted. Add credits to keep going.";

export const AI_CREDIT_QUOTA_EXHAUSTED_MESSAGE = "AI credit quota exhausted";
export const PURCHASED_CREDIT_DEBT_MESSAGE =
  "Purchased credit debt must be repaid";

const CREDIT_ERRORS = new Set([
  AI_CREDITS_EXHAUSTED_MESSAGE,
  AI_CREDIT_QUOTA_EXHAUSTED_MESSAGE,
  PURCHASED_CREDIT_DEBT_MESSAGE,
]);

export function isAiCreditBlock(reason: string | null | undefined): boolean {
  if (!reason) return false;
  const message = reason.trim();
  return (
    CREDIT_ERRORS.has(message) ||
    /(?:^|[（(])ai_credits_exhausted(?:$|[）)])/.test(message)
  );
}

export function isAiCreditBlockedRun({
  error,
  status,
  isStreaming = false,
}: {
  error?: string | null;
  status?: string;
  isStreaming?: boolean;
}): boolean {
  return (
    (status === "failed" || status === "discussion") &&
    !isStreaming &&
    isAiCreditBlock(error)
  );
}
