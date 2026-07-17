/**
 * TypeBox → AI SDK schema with REAL runtime validation.
 *
 * `jsonSchema(schema)` alone performs no validation at all — the JSON
 * schema is only advertised to the model, and `safeValidateTypes`
 * passes any input straight through when `validate` is absent. Every
 * tool that used it executed with whatever the model sent, including
 * `{}` (e.g. `sandbox` with no `command` provisioned a container just
 * to fail with "$ undefined").
 *
 * Both enforcement layers route through this `validate`: the AI SDK's
 * tool-call parse step (direct model calls; failure becomes a
 * tool-error the model can repair), and codemode's ToolSetConnector
 * (sandbox JS calls; failure throws a catchable error into the JS).
 */
import { type Static, type TSchema } from "@sinclair/typebox";
import { Errors } from "@sinclair/typebox/errors";
import { Check } from "@sinclair/typebox/value";
import { jsonSchema, type JSONSchema7, type Schema } from "ai";

/** Models routinely double-encode nested values (`"[\"@x\"]"` for an
 * array field). Attempted only AFTER the strict Check failed, and the
 * repaired object must pass Check itself — so a legitimate string that
 * merely looks like JSON can never be rewritten (it would have passed
 * the strict check as-is). */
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
      // leave the original string; the re-check decides
    }
  }
  return Check(schema, candidate) ? candidate : undefined;
}

export function typeboxSchema<T extends TSchema>(
  schema: T,
): Schema<Static<T>> {
  return jsonSchema<Static<T>>(schema as unknown as JSONSchema7, {
    validate: (raw) => {
      // Codemode sandbox JS may call `tools.foo()` with no argument;
      // tolerate it as {} here, the shared choke point, so tools whose
      // fields are all optional keep working on that path.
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
