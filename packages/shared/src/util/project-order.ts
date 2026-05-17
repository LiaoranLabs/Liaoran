import type { Project } from "../schemas/index";

/**
 * Comparator that respects the user-chosen `orderNum` first, with
 * `createdAt` and finally `name` as tiebreakers. Used by every list
 * surface that renders projects so server, web sidebar, web /projects,
 * mobile pager, and mobile Manage projects all agree on order.
 *
 * The name fallback matters only when both projects have null
 * orderNum *and* identical createdAt — typically legacy data on a
 * client that hasn't seen the migration's alpha-rank backfill yet.
 */
export function compareProjectsByOrder(a: Project, b: Project): number {
  const ao = a.orderNum ?? Number.POSITIVE_INFINITY;
  const bo = b.orderNum ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao - bo;
  const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
  const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
  if (aCreated !== bCreated) return aCreated - bCreated;
  return a.name.localeCompare(b.name);
}

export function sortProjectsByOrder<T extends Project>(projects: T[]): T[] {
  return [...projects].sort(compareProjectsByOrder);
}
