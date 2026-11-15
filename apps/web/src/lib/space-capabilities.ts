import {
  canManageSpace,
  canWriteSpace,
  type SpaceSummary,
} from "@liaoran/shared";

interface SpaceActor {
  id: string;
  name?: string | null;
  email?: string | null;
}

export function resolveSpaceCapabilities(
  actor: SpaceActor | null,
  organizationId: string | null,
  availableSpaces?: readonly SpaceSummary[],
) {
  const kind = organizationId ? "organization" : "personal";
  const known = actor
    ? availableSpaces?.find(
        (entry) =>
          entry.id === (organizationId ?? actor.id) && entry.kind === kind,
      )
    : undefined;
  const space: SpaceSummary | null =
    known ??
    (actor && !organizationId
      ? {
          id: actor.id,
          kind: "personal",
          name: actor.name?.trim() || actor.email || "Personal",
          role: "owner",
        }
      : null);
  return {
    space,
    canWrite: canWriteSpace(space?.role),
    canManage: canManageSpace(space?.role),
    isOrganization: space?.kind === "organization",
  };
}
