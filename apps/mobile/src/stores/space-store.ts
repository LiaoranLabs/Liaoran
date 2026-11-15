import type { SpaceSummary } from "@liaoran/shared";
import {
  canManageSpace,
  spaceRequestHeaders,
  withSpaceQuery,
} from "@liaoran/shared";
import { useSyncExternalStore } from "react";
import * as storage from "../lib/secure-storage";

export interface MobileSpaceSnapshot {
  userId: string | null;
  space: SpaceSummary | null;
  epoch: number;
  switching: boolean;
}

let current: MobileSpaceSnapshot = {
  userId: null,
  space: null,
  epoch: 0,
  switching: false,
};
const listeners = new Set<() => void>();
let accountBinding = 0;

function emit(next: MobileSpaceSnapshot): void {
  current = next;
  for (const listener of listeners) listener();
}

function selectionKey(userId: string): string {
  return `liaoran-space-${userId.replace(/[^a-zA-Z0-9_.-]/g, "_")}`;
}

export function getSpaceSnapshot(): MobileSpaceSnapshot {
  return current;
}

export function subscribeSpace(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSpaceSnapshot(): MobileSpaceSnapshot {
  return useSyncExternalStore(
    subscribeSpace,
    getSpaceSnapshot,
    getSpaceSnapshot,
  );
}

export function useSpaceEpoch(): number {
  const epoch = () => getSpaceSnapshot().epoch;
  return useSyncExternalStore(subscribeSpace, epoch, epoch);
}

export function organizationSpaceId(
  snapshot: MobileSpaceSnapshot = current,
): string | undefined {
  return snapshot.space?.kind === "organization"
    ? snapshot.space.id
    : undefined;
}

export function getSpaceHeaders(
  snapshot: MobileSpaceSnapshot = current,
): Record<string, string> {
  return spaceRequestHeaders(organizationSpaceId(snapshot));
}

export function scopedUrl(url: string): string {
  return withSpaceQuery(url, organizationSpaceId());
}

export function isCurrentSpace(snapshot: MobileSpaceSnapshot): boolean {
  return current.epoch === snapshot.epoch && !current.switching;
}

export function assertCurrentSpace(snapshot: MobileSpaceSnapshot): void {
  if (!isCurrentSpace(snapshot))
    throw new Error("The selected account or team has changed");
}

export function canWriteSpace(): boolean {
  return !current.switching && current.space?.role !== "viewer";
}

export function canManageSpaceBilling(): boolean {
  return (
    current.space?.kind !== "organization" || canManageSpace(current.space.role)
  );
}

export async function bindSpaceAccount(userId: string): Promise<void> {
  if (current.userId === userId) return;
  const binding = ++accountBinding;
  let space: SpaceSummary = {
    id: userId,
    kind: "personal",
    name: "",
    role: "owner",
  };
  try {
    const saved = JSON.parse(
      (await storage.getItemAsync(selectionKey(userId))) ?? "null",
    );
    const candidate = saved?.space;
    if (
      saved?.userId === userId &&
      candidate?.kind === "organization" &&
      typeof candidate.id === "string" &&
      candidate.id.startsWith("org_") &&
      typeof candidate.name === "string" &&
      ["owner", "editor", "viewer"].includes(candidate.role)
    )
      space = candidate;
  } catch {}
  if (binding !== accountBinding) return;
  emit({ userId, space, epoch: current.epoch + 1, switching: false });
}

export async function setSelectedSpace(space: SpaceSummary): Promise<void> {
  if (!current.userId)
    throw new Error("Sign in before switching accounts or teams");
  const userId = current.userId;
  await storage.setItemAsync(
    selectionKey(userId),
    JSON.stringify({ userId, space }),
  );
  if (current.userId !== userId)
    throw new Error("The signed-in account has changed");
  emit({ ...current, space, epoch: current.epoch + 1 });
}

export function updateSelectedSpace(space: SpaceSummary): void {
  if (current.space?.id !== space.id) return;
  if (current.space.name === space.name && current.space.role === space.role)
    return;
  emit({ ...current, space });
}

export function setSpaceSwitching(switching: boolean): void {
  emit({ ...current, switching });
}

export function clearSpaceAccount(): void {
  accountBinding++;
  emit({
    userId: null,
    space: null,
    epoch: current.epoch + 1,
    switching: false,
  });
}
