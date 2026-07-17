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
