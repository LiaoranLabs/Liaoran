export { type AgentStepLog } from "@liaoran/shared/agent/timeline";

export function isNearBottom(
  element: HTMLDivElement,
  threshold = 50,
): boolean {
  return (
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    threshold
  );
}
