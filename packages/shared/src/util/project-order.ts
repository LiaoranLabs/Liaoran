import type { Project } from "../schemas/index";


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
