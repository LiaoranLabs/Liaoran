import type { Label, LabelKind } from "../schemas/index";

/**
 * Resolve a label row's effective kind. Old rows in the DB may have a
 * null `kind` column; we treat unset as `"label"` since contexts have
 * always been explicitly tagged.
 */
export function labelKindOf(label: { kind?: LabelKind | null }): LabelKind {
  return label.kind ?? "label";
}

/** Filter a label list down to one kind, honoring the default-kind rule. */
export function filterLabelsByKind(
  labels: readonly Label[] | null | undefined,
  kind: LabelKind,
): Label[] {
  if (!labels) return [];
  return labels.filter((l) => labelKindOf(l) === kind);
}
