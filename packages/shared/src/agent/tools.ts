/**
 * Agent tool catalog contract — the categories tools are grouped under and
 * the per-tool metadata the cloud serves at GET /ai/tools.
 *
 * Declared once here so the cloud catalog (apps/cloud/src/lib/ai-tools.ts),
 * the web picker, and the mobile picker share one definition instead of
 * hand-mirroring it (they previously each re-declared these and drifted).
 */
export type ToolCategory =
  | "files"
  | "gtd"
  | "skills"
  | "memory"
  | "search"
  | "codemode"
  | "execute"
  | "mcp";

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
  category: ToolCategory;
}
