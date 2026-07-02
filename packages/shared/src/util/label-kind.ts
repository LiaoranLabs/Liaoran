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

export function normalizeContextName(raw: string): string | null {
  const name = raw.trim().replace(/^@+/, "");
  return name ? `@${name}` : null;
}

function inferLinkedLabelKind(name: string): LabelKind {
  return name.trim().startsWith("@") ? "context" : "label";
}

export function orphanLinkedLabel(name: string): Label | null {
  if (name.length === 0) return null;
  return {
    kind: inferLinkedLabelKind(name),
    name,
    color: null,
    orderNum: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

export function contextNamesFromLabels(
  labels: readonly Label[] | null | undefined,
): string[] {
  return filterLabelsByKind(labels, "context")
    .map((label) => normalizeContextName(label.name))
    .filter((name): name is string => name !== null);
}
