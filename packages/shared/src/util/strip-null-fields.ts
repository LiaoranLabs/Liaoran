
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
