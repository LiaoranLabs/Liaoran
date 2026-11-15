import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { readCachedSession, writeCachedSession } from "./session-cache";
import type { ProtectedSession } from "./session-context";

export const PROFILE_QUERY_PREFIXES = [
  "access-session",
  "users",
  "agents",
  "comments",
  "spaces",
  "organization",
];

type ProfileRecord = Record<string, unknown>;

function record(value: unknown): ProfileRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as ProfileRecord)
    : null;
}

function renamePerson(
  value: unknown,
  userId: string,
  name: string,
  idKey = "id",
): unknown {
  const entry = record(value);
  return entry?.[idKey] === userId && entry.botConfig == null
    ? { ...entry, name }
    : value;
}

export function profileDataAfterRename(
  data: unknown,
  queryKey: QueryKey,
  userId: string,
  name: string,
): unknown {
  const key = queryKey[0];
  const entry = record(data);
  if (key === "access-session") {
    const session = record(entry?.session);
    const user = record(session?.user);
    return user?.id === userId
      ? { ...entry, session: { ...session, user: { ...user, name } } }
      : data;
  }
  if (key === "users" || key === "agents") {
    return Array.isArray(data)
      ? data.map((person) => renamePerson(person, userId, name))
      : renamePerson(data, userId, name);
  }
  if (key === "organization" && Array.isArray(entry?.members)) {
    return {
      ...entry,
      members: entry.members.map((member) =>
        renamePerson(member, userId, name, "userId"),
      ),
    };
  }
  if (key === "spaces" && Array.isArray(entry?.spaces)) {
    return {
      ...entry,
      spaces: entry.spaces.map((space) =>
        record(space)?.kind === "personal"
          ? renamePerson(space, userId, name)
          : space,
      ),
    };
  }
  return data;
}

export async function applyProfileName(
  queryClient: QueryClient,
  profile: { id: string; name: string },
  isCurrentActor: () => boolean,
): Promise<boolean> {
  const predicate = (query: { queryKey: QueryKey }) =>
    PROFILE_QUERY_PREFIXES.includes(String(query.queryKey[0]));
  await queryClient.cancelQueries({ predicate });
  if (!isCurrentActor()) return false;
  for (const query of queryClient.getQueryCache().findAll({ predicate })) {
    queryClient.setQueryData(query.queryKey, (data: unknown) =>
      profileDataAfterRename(data, query.queryKey, profile.id, profile.name),
    );
  }
  const session = queryClient.getQueryData<{
    session: ProtectedSession | null;
  }>(["access-session"])?.session;
  const cached = readCachedSession();
  if (session?.user.id === profile.id) {
    writeCachedSession({
      userId: profile.id,
      ...session.user,
      name: profile.name,
    });
  } else if (cached?.userId === profile.id) {
    writeCachedSession({ ...cached, name: profile.name });
  }
  void queryClient.invalidateQueries({
    predicate: (query) =>
      predicate(query) && query.queryKey[0] !== "access-session",
  });
  return true;
}
