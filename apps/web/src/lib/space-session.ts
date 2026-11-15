import {
  ApiError,
  canWriteSpace,
  type SpaceSummary,
  type SpacesResponse,
} from "@liaoran/shared";
import { translate } from "@/locales";
import { useUiStore } from "@/stores/ui";
import { readCachedSession } from "./session-cache";
import { resolveSpaceCapabilities } from "./space-capabilities";

const cachedSession = readCachedSession();
const selectionKey = (userId: string) => `liaoran:active-space:${userId}`;

function readSelection(userId: string | undefined): string | null {
  if (!userId) return null;
  try {
    const value = sessionStorage.getItem(selectionKey(userId));
    return value && value !== userId ? value : null;
  } catch {
    return null;
  }
}

export const pageSpaceId = readSelection(cachedSession?.userId);
export const pageActorId = cachedSession?.userId ?? null;
let boundActorId = pageActorId;

export function pinSpaceActor(userId: string): boolean {
  if (boundActorId && boundActorId !== userId) return false;
  boundActorId = userId;
  return true;
}

export function getBoundActorId(): string | null {
  return boundActorId;
}

export function getRequestSpaceId(): string | null {
  return pageSpaceId ?? boundActorId;
}

let spaces: SpacesResponse | null = null;
let transitioning = false;
const transitionListeners = new Set<() => void>();

export function getCurrentSpace(): SpaceSummary | null {
  const actor = boundActorId
    ? {
        id: boundActorId,
        ...(cachedSession?.userId === boundActorId ? cachedSession : {}),
      }
    : null;
  return resolveSpaceCapabilities(actor, pageSpaceId, spaces?.spaces).space;
}

export function getInitialSpaces(): SpacesResponse | undefined {
  return spaces ?? undefined;
}

export function setCurrentSpaces(
  userId: string,
  response: SpacesResponse,
): void {
  if (boundActorId !== userId) return;
  spaces = response;
}

export function canResumeSpaceSync(
  actorId: string,
  requestedSpaceId: string | null,
  response: SpacesResponse,
): boolean {
  if (
    boundActorId !== actorId ||
    requestedSpaceId !== getRequestSpaceId() ||
    transitioning
  )
    return false;
  const kind = pageSpaceId ? "organization" : "personal";
  const selected = response.spaces.find(
    (entry) => entry.id === requestedSpaceId && entry.kind === kind,
  );
  return canWriteSpace(selected?.role);
}

export function persistSelectedSpace(userId: string, spaceId: string): void {
  if (spaceId === userId) sessionStorage.removeItem(selectionKey(userId));
  else sessionStorage.setItem(selectionKey(userId), spaceId);
}

export function isSpaceRoleReadOnly(): boolean {
  return !canWriteSpace(getCurrentSpace()?.role);
}

export function isSpaceReadOnly(): boolean {
  return transitioning || isSpaceRoleReadOnly();
}

export function assertSpaceWritable(): void {
  if (!isSpaceReadOnly()) return;
  throw new ApiError(
    translate(useUiStore.getState().locale, "spaces.readOnly"),
    403,
    { code: "space_read_only" },
  );
}

export function isSpaceTransitioning(): boolean {
  return transitioning;
}

export function setSpaceTransitioning(value: boolean): void {
  transitioning = value;
  for (const listener of transitionListeners) listener();
}

export function subscribeSpaceTransition(listener: () => void): () => void {
  transitionListeners.add(listener);
  return () => {
    transitionListeners.delete(listener);
  };
}
