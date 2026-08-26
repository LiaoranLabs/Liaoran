import type { Label, LabelKind } from "../schemas/index";


export function labelKindOf(label: { kind?: LabelKind | null }): LabelKind {
  return label.kind ?? "label";
}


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
