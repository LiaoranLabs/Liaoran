import { useMemo } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";

export interface CaptureContext {
  projectId: string | null;
  sectionId: string | null;
  dueDate: Date | null;
}

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * Default field values for the new-task surfaces, inferred from the
 * current route. When the user invokes capture from a project / section
 * / today page, those scopes should land on the captured task without
 * forcing a manual pick.
 *
 * Mapping:
 *   /projects/:projectId            → projectId
 *   /projects/:projectId?section=…  → projectId + sectionId
 *      ("unsorted" intentionally maps to null — the "no section" bucket
 *      is the default and explicit-null is the same as omit.)
 *   /today                          → dueDate = end of today
 *
 * Returns null for any field the route doesn't constrain — callers
 * apply their own fallbacks (user pickers / parser tokens).
 */
export function useCaptureContext(): CaptureContext {
  const { pathname } = useLocation();
  const params = useParams<{ projectId?: string }>();
  const [searchParams] = useSearchParams();

  return useMemo(() => {
    const projectId = params.projectId ?? null;
    const sectionRaw = searchParams.get("section");
    const sectionId =
      sectionRaw && sectionRaw !== "unsorted" ? sectionRaw : null;
    const dueDate = pathname === "/today" ? endOfToday() : null;
    return { projectId, sectionId, dueDate };
  }, [pathname, params.projectId, searchParams]);
}
