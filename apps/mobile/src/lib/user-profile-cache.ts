import { UpdateUserProfileInputSchema } from "@liaoran/shared";
import type { HttpClient } from "@liaoran/shared/http";
import type { QueryClient } from "@tanstack/react-query";

export interface UserPublicProfile {
  id: string;
  email: string;
  name: string;
  [key: string]: unknown;
}

export const PROFILE_QUERY_FAMILIES = [
  "me",
  "profile",
  "users",
  "agents",
  "comments",
  "spaces",
  "organization",
  "organization-people",
] as const;

const PROFILE_CANCELLATION_FAMILIES = [
  ...PROFILE_QUERY_FAMILIES,
  "access-token-identity",
] as const;

type CachedRow = Record<string, unknown>;

function object(value: unknown): CachedRow | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as CachedRow)
    : null;
}

function renameIdentity(
  value: unknown,
  profile: UserPublicProfile,
  field = "id",
): unknown {
  const row = object(value);
  return row?.[field] === profile.id && !row.botConfig
    ? { ...row, name: profile.name }
    : value;
}

function renameRows(
  value: unknown,
  profile: UserPublicProfile,
  field = "id",
): unknown {
  return Array.isArray(value)
    ? value.map((row) => renameIdentity(row, profile, field))
    : value;
}

export function applyUserProfileToCaches(
  client: QueryClient,
  profile: UserPublicProfile,
  actorUserId: string,
  currentActorId: string | null,
): boolean {
  if (actorUserId !== currentActorId || profile.id !== actorUserId)
    return false;
  for (const queryKey of [["me"], ["users", "me"]]) {
    client.setQueryData(queryKey, (previous: unknown) => ({
      ...(object(previous)?.id === profile.id ? object(previous) : {}),
      ...profile,
    }));
  }
  client.setQueryData(["access-token-identity"], (previous: unknown) => ({
    ...(object(previous)?.id === profile.id ? object(previous) : {}),
    id: profile.id,
    name: profile.name,
    email: profile.email,
  }));
  for (const family of ["users", "agents", "organization-people"]) {
    client.setQueriesData({ queryKey: [family] }, (previous: unknown) =>
      Array.isArray(previous)
        ? renameRows(previous, profile)
        : renameIdentity(previous, profile),
    );
  }
  client.setQueriesData({ queryKey: ["organization"] }, (previous: unknown) => {
    const detail = object(previous);
    return detail && Array.isArray(detail.members)
      ? { ...detail, members: renameRows(detail.members, profile, "userId") }
      : previous;
  });
  client.setQueriesData({ queryKey: ["spaces"] }, (previous: unknown) => {
    const result = object(previous);
    if (!result || !Array.isArray(result.spaces)) return previous;
    return {
      ...result,
      spaces: result.spaces.map((entry: unknown) => {
        const space = object(entry);
        return space?.kind === "personal"
          ? renameIdentity(space, profile)
          : entry;
      }),
    };
  });
  client.setQueriesData({ queryKey: ["comments"] }, (previous: unknown) =>
    Array.isArray(previous)
      ? previous.map((entry: unknown) => {
          const comment = object(entry);
          return comment?.userId === profile.id
            ? { ...comment, author: renameIdentity(comment.author, profile) }
            : entry;
        })
      : previous,
  );
  return true;
}

export function invalidateUserProfileQueries(client: QueryClient): void {
  for (const family of PROFILE_QUERY_FAMILIES)
    void client.invalidateQueries({ queryKey: [family] });
}

export async function refreshUserProfileQueries(
  client: QueryClient,
  isCurrent: () => boolean,
  ownIdentity = false,
): Promise<boolean> {
  const families = ownIdentity
    ? PROFILE_CANCELLATION_FAMILIES
    : PROFILE_QUERY_FAMILIES;
  await Promise.all(
    families.map((family) => client.cancelQueries({ queryKey: [family] })),
  );
  if (!isCurrent()) return false;
  invalidateUserProfileQueries(client);
  return true;
}

export async function saveUserProfileForActor(input: {
  api: Pick<HttpClient, "patch">;
  client: QueryClient;
  actorUserId: string;
  currentActorId: () => string | null;
  name: string;
}): Promise<UserPublicProfile> {
  const assertActor = () => {
    if (!input.actorUserId || input.currentActorId() !== input.actorUserId)
      throw new Error("The signed-in account has changed");
  };
  assertActor();
  const payload = UpdateUserProfileInputSchema.parse({ name: input.name });
  const profile = await input.api.patch<UserPublicProfile>(
    "/users/me",
    payload,
  );
  assertActor();
  if (profile.id !== input.actorUserId)
    throw new Error("The profile does not match the signed-in account");
  await Promise.all(
    PROFILE_CANCELLATION_FAMILIES.map((family) =>
      input.client.cancelQueries({ queryKey: [family] }),
    ),
  );
  assertActor();
  applyUserProfileToCaches(
    input.client,
    profile,
    input.actorUserId,
    input.currentActorId(),
  );
  return profile;
}
