import type { TemplateOverride } from "./agent-template-picker";

export function getTemplateSelectedTools(
  templateTools: string[],
  override?: TemplateOverride
) {
  return override?.tools ?? templateTools;
}

export function updateTemplateToolsOverride(
  override: TemplateOverride | undefined,
  tools: string[]
): TemplateOverride {
  return {
    ...override,
    tools,
  };
}
