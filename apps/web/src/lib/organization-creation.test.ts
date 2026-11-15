import { ORGANIZATION_LIMITS, type SpacesResponse } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { organizationCreationState } from "./organization-creation";

const spaces: SpacesResponse["spaces"] = [
  { id: "person-a", kind: "personal", name: "Alice", role: "owner" },
  { id: "joined", kind: "organization", name: "Joined team", role: "editor" },
  { id: "paid", kind: "organization", name: "Paid team", role: "owner" },
  { id: "free", kind: "organization", name: "Free team", role: "owner" },
];

describe("team creation state", () => {
  it.each(["free", "pro", "max"] as const)(
    "blocks creation at the personal %s cap and offers upgrades only below Max",
    (plan) => {
      const limit = ORGANIZATION_LIMITS[plan];
      const creation = { allowed: false, plan, ownedCount: limit, limit };
      expect(
        organizationCreationState({
          spaces,
          invitations: [],
          organizationCreation: creation,
        }),
      ).toEqual({ blocked: true, canUpgrade: plan !== "max", creation });
    },
  );

  it("preserves authoritative counts for owners already above a downgraded cap", () => {
    const creation = {
      allowed: false,
      plan: "free" as const,
      ownedCount: 6,
      limit: ORGANIZATION_LIMITS.free,
    };
    expect(
      organizationCreationState({
        spaces,
        invitations: [],
        organizationCreation: creation,
      }),
    ).toEqual({ blocked: true, canUpgrade: true, creation });
  });

  it("uses personal metadata independently of team plans and joined teams", () => {
    const creation = {
      allowed: true,
      plan: "pro" as const,
      ownedCount: 2,
      limit: ORGANIZATION_LIMITS.pro,
    };
    const response: SpacesResponse = {
      spaces,
      invitations: [
        {
          id: "invitation",
          organizationId: "invited",
          organizationName: "Another team",
          email: "alice@example.com",
          role: "viewer",
          expiresAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      organizationCreation: creation,
    };
    expect(organizationCreationState(response)).toEqual({
      blocked: false,
      canUpgrade: false,
      creation,
    });
    expect(response.invitations).toHaveLength(1);
  });

  it("lets the server enforce creation when limit metadata is unavailable", () => {
    expect(organizationCreationState()).toEqual({
      blocked: false,
      canUpgrade: false,
      creation: null,
    });
    expect(organizationCreationState({ spaces, invitations: [] })).toEqual({
      blocked: false,
      canUpgrade: false,
      creation: null,
    });
  });
});
