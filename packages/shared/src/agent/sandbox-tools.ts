
export const SANDBOX_OPT_IN_TOOL = "sandbox";

export function agentSandboxEnabled(
  tools: string[] | null | undefined,
): boolean {
  return (
    !tools ||
    tools.length === 0 ||
    tools.includes(SANDBOX_OPT_IN_TOOL)
  );
}
