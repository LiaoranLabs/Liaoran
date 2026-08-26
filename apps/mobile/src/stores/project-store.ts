import { useEffect, useState } from "react";
import type { ProjectFilterSelection } from "../lib/task-filters";




let current: ProjectFilterSelection = [];
const listeners = new Set<() => void>();

function sameProjects(
  a: ProjectFilterSelection,
  b: ProjectFilterSelection,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((id) => b.includes(id));
}

export function getGlobalProjectIds(): ProjectFilterSelection {
  return current;
}

export function setGlobalProjectIds(value: ProjectFilterSelection): void {
  if (sameProjects(value, current)) return;
  current = value;
  listeners.forEach((fn) => fn());
}


export function subscribeGlobalProject(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useGlobalProjectIds(): ProjectFilterSelection {
  const [v, setV] = useState(current);
  useEffect(() => {
    return subscribeGlobalProject(() => setV(current));
  }, []);
  return v;
}
