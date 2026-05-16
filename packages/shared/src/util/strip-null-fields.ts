/**
 * Returns a shallow copy of `obj` with any of the named `fields`
 * removed when their value is `null`. Used to prepare create/update
 * payloads where the wire shape rejects nulls but the row shape
 * allows them (e.g. Task.contexts: string[] | null where the
 * CreateTaskInput schema demands an array).
 */
export function stripNullFields<T extends object>(
  obj: T,
  keys: readonly (keyof T)[],
): T {
  const body = { ...obj } as Record<string, unknown>;
  for (const key of keys) {
    if (body[key as string] === null) {
      delete body[key as string];
    }
  }
  return body as T;
}
