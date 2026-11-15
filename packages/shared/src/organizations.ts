import type { BillingPlan } from "./billing/usage.ts";
import { ApiError } from "./http/errors.ts";

export const SPACE_HEADER = "X-Liaoran-Space";
export const ORGANIZATION_LIMITS = {
  free: 1,
  pro: 5,
  max: 100,
} as const satisfies Record<BillingPlan, number>;
export const SPACE_PERMISSION_DENIED_ERROR_CODE = "space_permission_denied";
export const ORGANIZATION_LIMIT_ERROR_CODE = "organization_limit_reached";

export type SpaceRole = "owner" | "editor" | "viewer";
export type SpaceKind = "personal" | "organization";

export interface SpaceSummary {
  id: string;
  kind: SpaceKind;
  name: string;
  role: SpaceRole;
}

export interface OrganizationInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: Exclude<SpaceRole, "owner">;
  expiresAt: string;
}

export interface OrganizationMember {
  userId: string;
  name: string;
  email: string;
  image?: string | null;
  role: SpaceRole;
}

export interface OrganizationDetail {
  organization: SpaceSummary;
  members: OrganizationMember[];
  invitations: OrganizationInvitation[];
}

export interface OrganizationCreationAvailability {
  allowed: boolean;
  plan: BillingPlan;
  ownedCount: number;
  limit: number;
}

export interface SpacesResponse {
  spaces: SpaceSummary[];
  invitations: OrganizationInvitation[];
  organizationCreation?: OrganizationCreationAvailability;
}

export function isOrganizationLimitError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.body !== null &&
    typeof error.body === "object" &&
    "code" in error.body &&
    error.body.code === ORGANIZATION_LIMIT_ERROR_CODE
  );
}

export function canWriteSpace(role?: SpaceRole | null): boolean {
  return role === "owner" || role === "editor";
}

export function canManageSpace(role?: SpaceRole | null): boolean {
  return role === "owner";
}

export function spaceRequestHeaders(
  spaceId?: string | null,
): Record<string, string> {
  return spaceId ? { [SPACE_HEADER]: spaceId } : {};
}

export function withSpaceQuery(path: string, spaceId?: string | null): string {
  if (!spaceId) return path;
  const hashAt = path.indexOf("#");
  const hash = hashAt < 0 ? "" : path.slice(hashAt);
  const base = hashAt < 0 ? path : path.slice(0, hashAt);
  const queryAt = base.indexOf("?");
  const pathname = queryAt < 0 ? base : base.slice(0, queryAt);
  const query = new URLSearchParams(queryAt < 0 ? "" : base.slice(queryAt + 1));
  query.set("spaceId", spaceId);
  return `${pathname}?${query}${hash}`;
}
