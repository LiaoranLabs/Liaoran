export function toggleSelected<T extends string>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

export function summarizeSelection(
  emptyLabel: string,
  labels: string[],
): string {
  if (labels.length === 0) return emptyLabel;
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

export function hasSameItems<T extends string>(left: T[], right: T[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item) => right.includes(item));
}
