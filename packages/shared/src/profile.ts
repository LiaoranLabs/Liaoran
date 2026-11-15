import { z } from "zod";
import type { TranslationKey } from "./locales/schema";

export const USER_DISPLAY_NAME_MAX_LENGTH = 100;

export const UserDisplayNameSchema = z
  .string()
  .regex(/^[^\u0000-\u001f\u007f]*$/, "profile.nameInvalid")
  .trim()
  .min(1, "profile.nameRequired")
  .max(USER_DISPLAY_NAME_MAX_LENGTH, "profile.nameTooLong");

export const UpdateUserProfileInputSchema = z
  .object({ name: UserDisplayNameSchema })
  .strict();

export type UpdateUserProfileInput = z.infer<typeof UpdateUserProfileInputSchema>;

export function validateUserDisplayName(
  value: unknown,
): { name: string; error: null } | { name: null; error: TranslationKey } {
  const parsed = UserDisplayNameSchema.safeParse(value);
  if (parsed.success) return { name: parsed.data, error: null };
  const keys = ["profile.nameRequired", "profile.nameTooLong", "profile.nameInvalid"] as const;
  const error = keys.find((key) => key === parsed.error.issues[0]?.message) ?? "profile.nameInvalid";
  return { name: null, error };
}
