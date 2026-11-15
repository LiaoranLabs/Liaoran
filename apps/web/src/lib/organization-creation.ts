import { nextPlanEntry, type SpacesResponse } from "@liaoran/shared";

export function organizationCreationState(response?: SpacesResponse) {
  const creation = response?.organizationCreation ?? null;
  const blocked = creation?.allowed === false;
  const canUpgrade = blocked && !!nextPlanEntry(creation.plan);
  return { blocked, canUpgrade, creation };
}
