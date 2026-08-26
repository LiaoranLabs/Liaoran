
import { type Static, type TSchema } from "@sinclair/typebox";
import { Errors } from "@sinclair/typebox/errors";
import { Check } from "@sinclair/typebox/value";
import { jsonSchema, type JSONSchema7, type Schema } from "ai";


function repairModelInput(schema: TSchema, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const candidate: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    candidate[key] = entry;
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) continue;
    try {
      candidate[key] = JSON.parse(trimmed);
    } catch {

    }
  }
  return Check(schema, candidate) ? candidate : undefined;
}

export function typeboxSchema<T extends TSchema>(
  schema: T,
): Schema<Static<T>> {
  return jsonSchema<Static<T>>(schema as unknown as JSONSchema7, {
    validate: (raw) => {



      const value = raw ?? {};
      if (Check(schema, value)) {
        return { success: true, value: value as Static<T> };
      }
      const repaired = repairModelInput(schema, value);
      if (repaired !== undefined) {
        return { success: true, value: repaired as Static<T> };
      }
      const first = Errors(schema, value).First();
      return {
        success: false,
        error: new Error(
          first
            ? `invalid tool input at ${first.path || "/"}: ${first.message}`
            : "invalid tool input",
        ),
      };
    },
  });
}
