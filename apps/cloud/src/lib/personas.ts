import { WORKING_METHOD } from "../agent/prompt/core";
import { getAllToolNames } from "./ai-tools";

export interface Persona {
  persona: string;
  systemPrompt: string;
  tools: string[];
}

export const DEFAULT_PERSONAS = {
  liaoran: {
    persona: "Liaoran",
    systemPrompt: WORKING_METHOD,
    tools: getAllToolNames(),
  },
} satisfies Record<string, Persona>;
