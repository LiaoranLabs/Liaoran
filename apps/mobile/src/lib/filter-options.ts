import { normalizeTaskSearchQuery } from "@liaoran/shared";

interface LabelledOption {
  label: string;
}

export function filterOptionsByLabel<T>(
  options: T[],
  query: string,
  getLabel: (option: T) => string,
): T[] {
  const normalized = normalizeTaskSearchQuery(query);
  if (!normalized) return options;
  return options.filter((option) =>
    getLabel(option).toLowerCase().includes(normalized),
  );
}

export function filterLabelledOptions<T extends LabelledOption>(
  options: T[],
  query: string,
): T[] {
  return filterOptionsByLabel(options, query, (option) => option.label);
}
