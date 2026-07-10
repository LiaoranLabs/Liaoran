/**
 * Sandbox opt-in rule, shared so the cloud-side tool gate and the
 * web-side panel visibility can't drift.
 *
 * Default-ENABLED (user decision 2026-07-05): an empty/missing
 * botConfig.tools means "all tools" — sandbox included, same as every
 * other tool. A narrowed allowlist opts out by omitting "sandbox". The
 * real paywall is the server's call-time plan gate.
 */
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
