/**
 * botConfig.tools normalization. Leaf module (no tool-builder imports)
 * so services/agent.ts can use it without a dependency cycle through
 * the builder registry.
 */

// Retired tool names still stored in older agents' botConfig.tools,
// mapped to their current equivalents. Normalization happens at the
// botConfig load/save chokepoint in services/agent.ts so nothing
// downstream — turn wiring, the memory gate, the web picker — ever
// sees a dead name.
const LEGACY_TOOL_ALIASES: Record<string, string> = {
  // Replaced by Think's built-in fetch tools (the fetchTools field).
  web_fetch: "fetch_url",
  // Replaced by Think's skill registry off getSkills().
  invoke_skills: "activate_skill",
};

/** Map legacy tool names in a stored allowlist to their current
 * equivalents (deduped, order preserved). */
export function normalizeConfiguredTools(tools: string[]): string[] {
  return Array.from(
    new Set(tools.map((name) => LEGACY_TOOL_ALIASES[name] ?? name)),
  );
}
